//! Installed plugins and what they are doing.

use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    path::{Path, PathBuf},
    sync::Arc,
};

use base64::{Engine as _, prelude::BASE64_STANDARD};
use chrono::Utc;
use serde_json::Value;
use xrpc_core::{PresenceTemplate, Variables};
use xrpc_plugins::{
    Manifest, Package, Plugin,
    runtime::{LogLevel, PluginEvent},
    storage::Storage,
};

use crate::{
    config::{PluginEntry, PluginSource},
    secrets::SecretStore,
    view::{LogEntry, PluginView, SourceState, UpdateView},
};

const LOG_SIZE: usize = 300;
const MAX_ICON: usize = 512 * 1024;

/// An installed plugin with its files in memory.
pub struct Installed {
    pub manifest: Manifest,
    pub code: Vec<u8>,
    icon: Option<String>,
    readme: Option<String>,
    pub storage: Arc<Storage>,
    pub running: Option<Plugin>,
    pub activity: Activity,
    pub log: VecDeque<LogEntry>,
    pub update: Option<UpdateView>,
    /// Hosts of pictures that were left out, so that each is only reported once.
    pub refused: BTreeSet<String>,
    /// Tells events of an earlier run from those of the current one.
    pub run: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Activity {
    Idle(SourceState),
    Active {
        variables: Variables,
        presence: Box<PresenceTemplate>,
        since: i64,
    },
}

pub fn data_url(name: &str, bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() || bytes.len() > MAX_ICON {
        return None;
    }
    let mime = if name.ends_with(".svg") {
        "image/svg+xml"
    } else {
        "image/png"
    };
    Some(format!(
        "data:{mime};base64,{}",
        BASE64_STANDARD.encode(bytes)
    ))
}

pub fn data_file(data: &Path, id: &str) -> PathBuf {
    data.join(format!("{id}.json"))
}

impl Installed {
    pub fn new(package: &Package, data: &Path) -> Self {
        let file = data_file(data, &package.manifest.id);
        Self {
            icon: data_url(&package.manifest.icon, package.icon()),
            readme: package.readme(),
            code: package.code().to_vec(),
            manifest: package.manifest.clone(),
            storage: Arc::new(Storage::open(file)),
            running: None,
            activity: Activity::Idle(SourceState::Off),
            log: VecDeque::new(),
            update: None,
            refused: BTreeSet::new(),
            run: 0,
        }
    }

    pub fn add_log(&mut self, level: LogLevel, message: String) -> LogEntry {
        let entry = LogEntry {
            at: Utc::now().timestamp_millis(),
            level,
            message,
        };
        if self.log.len() == LOG_SIZE {
            self.log.pop_front();
        }
        self.log.push_back(entry.clone());
        entry
    }

    /// Takes over what a plugin reported. Returns a log line, if there is one.
    pub fn apply(&mut self, event: PluginEvent) -> Option<LogEntry> {
        let idle = |state| Activity::Idle(state);
        match event {
            PluginEvent::Log { level, message } => return Some(self.add_log(level, message)),
            PluginEvent::Active {
                variables,
                presence,
            } => {
                let since = match &self.activity {
                    Activity::Active { since, .. } => *since,
                    Activity::Idle(_) => Utc::now().timestamp_millis(),
                };
                self.activity = Activity::Active {
                    variables,
                    presence,
                    since,
                };
            }
            PluginEvent::Inactive => self.activity = idle(SourceState::Inactive),
            PluginEvent::NeedsSettings(keys) => {
                self.activity = idle(SourceState::NeedsSettings { keys });
            }
            PluginEvent::Failed(message) => {
                let entry = self.add_log(LogLevel::Error, message.clone());
                self.activity = idle(SourceState::Failed { message });
                return Some(entry);
            }
            PluginEvent::Stopped(message) => {
                let entry = self.add_log(
                    LogLevel::Error,
                    format!("Stopped after too many errors: {message}"),
                );
                self.activity = idle(SourceState::Stopped { message });
                return Some(entry);
            }
        }
        None
    }
}

fn secret_key(plugin: &str, setting: &str) -> String {
    format!("{plugin}/{setting}")
}

/// Settings as the plugin gets them: complete and with secrets.
pub fn full_settings(
    manifest: &Manifest,
    entry: &PluginEntry,
    secrets: &dyn SecretStore,
) -> BTreeMap<String, Value> {
    let mut settings = manifest.complete_settings(&entry.settings);
    for setting in manifest
        .settings
        .iter()
        .filter(|setting| setting.is_secret())
    {
        let value = secrets
            .get(&secret_key(&manifest.id, &setting.key))
            .unwrap_or_default();
        settings.insert(setting.key.clone(), Value::String(value));
    }
    settings
}

/// Splits what the interface sent into the settings file and the keychain.
/// Secrets that are missing in `values` keep their value.
pub fn store_settings(
    manifest: &Manifest,
    entry: &mut PluginEntry,
    mut values: BTreeMap<String, Value>,
    secrets: &dyn SecretStore,
) -> Result<(), String> {
    for setting in manifest
        .settings
        .iter()
        .filter(|setting| setting.is_secret())
    {
        if let Some(Value::String(value)) = values.remove(&setting.key) {
            put_secret(&manifest.id, entry, &setting.key, &value, secrets)?;
        }
    }
    values.retain(|key, _| manifest.settings.iter().any(|setting| setting.key == *key));
    entry.settings = values;
    Ok(())
}

fn put_secret(
    id: &str,
    entry: &mut PluginEntry,
    key: &str,
    value: &str,
    secrets: &dyn SecretStore,
) -> Result<(), String> {
    let value = value.trim();
    secrets.set(&secret_key(id, key), value)?;
    if value.is_empty() {
        entry.secrets.remove(key);
    } else {
        entry.secrets.insert(key.to_owned());
    }
    Ok(())
}

/// A new version can turn a text into a secret. What the user typed then moves
/// from the settings file into the keychain.
pub fn move_secrets(manifest: &Manifest, entry: &mut PluginEntry, secrets: &dyn SecretStore) {
    let keys = manifest
        .settings
        .iter()
        .filter(|setting| setting.is_secret());
    for setting in keys {
        let Some(Value::String(value)) = entry.settings.remove(&setting.key) else {
            continue;
        };
        if value.trim().is_empty() || entry.secrets.contains(&setting.key) {
            continue;
        }
        if let Err(error) = put_secret(&manifest.id, entry, &setting.key, &value, secrets) {
            tracing::warn!(%error, plugin = manifest.id, "could not move a secret");
        }
    }
}

pub fn forget_secrets(id: &str, entry: &PluginEntry, secrets: &dyn SecretStore) {
    for key in &entry.secrets {
        if let Err(error) = secrets.set(&secret_key(id, key), "") {
            tracing::warn!(%error, plugin = id, "could not remove a secret");
        }
    }
}

pub fn view(
    id: &str,
    entry: &PluginEntry,
    installed: Option<&Installed>,
    secrets: &dyn SecretStore,
) -> PluginView {
    let manifest = installed.map(|installed| installed.manifest.clone());
    let secret_keys = manifest.iter().flat_map(|manifest| &manifest.settings);
    let secret_keys: Vec<_> = secret_keys
        .filter(|setting| setting.is_secret())
        .map(|setting| &setting.key)
        .collect();
    let mut settings = manifest.as_ref().map_or_else(
        || entry.settings.clone(),
        |manifest| manifest.complete_settings(&entry.settings),
    );
    settings.retain(|key, _| !secret_keys.contains(&key));
    PluginView {
        id: id.into(),
        name: manifest
            .as_ref()
            .map_or(&entry.name, |manifest| &manifest.name)
            .clone(),
        icon: installed.and_then(|installed| installed.icon.clone()),
        readme: installed.and_then(|installed| installed.readme.clone()),
        source: entry.source.clone(),
        enabled: entry.enabled,
        granted: entry.granted.clone(),
        secrets: secret_keys
            .into_iter()
            .filter(|key| secrets.get(&secret_key(id, key)).is_some())
            .cloned()
            .collect(),
        settings,
        template: entry.template.clone(),
        conditions: entry.conditions.clone(),
        update: installed.and_then(|installed| installed.update.clone()),
        manifest,
    }
}

/// Folder that holds the files of a plugin.
pub fn plugin_folder(root: &Path, id: &str, source: &PluginSource) -> PathBuf {
    match source {
        PluginSource::Folder { path } => path.clone(),
        _ => root.join(id),
    }
}
