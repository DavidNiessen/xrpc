//! Everything the user decided, in one JSON file.

use std::{
    collections::{BTreeMap, BTreeSet},
    io,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;
use xrpc_core::{
    PresenceTemplate,
    engine::{Conditions, Selection},
};
use xrpc_plugins::{Permissions, storage::write_atomic};

pub const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Settings {
    /// Empty for the application of xrpc.
    pub client_id: String,
    /// Offers "Get xrpc" on presences without buttons.
    pub promote: bool,
    pub selection: Selection,
    /// Minutes without input after which nothing is shown. `null` turns it off.
    pub idle_minutes: Option<u32>,
    /// Nothing is shown while one of these programs runs.
    pub hidden_while: Vec<String>,
    pub close_to_tray: bool,
    /// Only when the system starts the app, not when the user does.
    pub start_minimized: bool,
    /// Title bar of the system in place of the one that wears the theme.
    pub native_frame: bool,
    pub check_updates: bool,
    pub update_plugins: bool,
    pub show_official: bool,
    pub developer: bool,
    pub onboarded: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            client_id: String::new(),
            promote: true,
            selection: Selection::Priority,
            idle_minutes: None,
            hidden_while: Vec::new(),
            close_to_tray: true,
            start_minimized: true,
            native_frame: false,
            check_updates: true,
            update_plugins: true,
            show_official: true,
            developer: false,
            onboarded: false,
        }
    }
}

/// A presence written by hand.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Presence {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub template: PresenceTemplate,
    pub conditions: Conditions,
}

/// Where a plugin came from, which is also where updates come from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum PluginSource {
    /// `source` is empty for the official marketplace.
    Marketplace {
        source: String,
    },
    /// `owner/repo` or the address of a package.
    Direct {
        source: String,
    },
    File,
    /// Loaded in place and reloaded on every change.
    Folder {
        path: PathBuf,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginEntry {
    /// Kept for entries of a backup, whose files are not here.
    pub name: String,
    pub source: PluginSource,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub granted: Permissions,
    #[serde(default)]
    pub settings: BTreeMap<String, Value>,
    /// Settings whose value is in the keychain, also those that an older
    /// version of the plugin had.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub secrets: BTreeSet<String>,
    /// Only the fields that the user changed.
    #[serde(default)]
    pub template: PresenceTemplate,
    #[serde(default)]
    pub conditions: Conditions,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub version: u32,
    pub settings: Settings,
    /// Belongs to the interface, which also checks it.
    pub theme: Value,
    pub presences: Vec<Presence>,
    pub plugins: BTreeMap<String, PluginEntry>,
    /// Ids of all sources, the most important first.
    pub order: Vec<String>,
    pub pinned: Option<String>,
    pub paused: bool,
    /// What the user typed to add them, without the official one.
    pub marketplaces: Vec<String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            version: VERSION,
            settings: Settings::default(),
            theme: Value::Null,
            presences: Vec::new(),
            plugins: BTreeMap::new(),
            order: Vec::new(),
            pinned: None,
            paused: false,
            marketplaces: Vec::new(),
        }
    }
}

pub fn presence_source(id: &str) -> String {
    format!("presence:{id}")
}

pub fn plugin_source(id: &str) -> String {
    format!("plugin:{id}")
}

impl Config {
    /// A file that cannot be read is kept next to the new one, never deleted.
    pub fn load(path: &Path) -> Self {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) => {
                if error.kind() != io::ErrorKind::NotFound {
                    tracing::error!(%error, "could not read the settings");
                }
                return Self::default();
            }
        };
        match serde_json::from_slice::<Self>(&bytes) {
            Ok(mut config) => {
                config.tidy();
                config
            }
            Err(error) => {
                tracing::error!(%error, "the settings are damaged, starting with new ones");
                let _ = std::fs::rename(path, path.with_extension("broken.json"));
                Self::default()
            }
        }
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        write_atomic(path, &serde_json::to_vec_pretty(self)?)
    }

    /// Brings the order in line with the sources that exist.
    pub fn tidy(&mut self) {
        let existing: Vec<_> = self
            .presences
            .iter()
            .map(|presence| presence_source(&presence.id))
            .chain(self.plugins.keys().map(|id| plugin_source(id)))
            .collect();
        self.order.retain(|id| existing.contains(id));
        let mut seen = std::collections::BTreeSet::new();
        self.order.retain(|id| seen.insert(id.clone()));
        for id in existing {
            if !seen.contains(&id) {
                self.order.push(id);
            }
        }
        if self
            .pinned
            .as_ref()
            .is_some_and(|id| !self.order.contains(id))
        {
            self.pinned = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_fields_get_defaults_and_damaged_files_are_kept() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("config.json");
        assert_eq!(Config::load(&path), Config::default());
        std::fs::write(&path, r#"{"settings":{"promote":false}}"#).unwrap();
        let config = Config::load(&path);
        assert!(!config.settings.promote && config.settings.close_to_tray);
        config.save(&path).unwrap();
        assert_eq!(Config::load(&path), config);
        std::fs::write(&path, "{").unwrap();
        assert_eq!(Config::load(&path), Config::default());
        assert!(folder.path().join("config.broken.json").exists());
    }

    #[test]
    fn tidy_repairs_the_order() {
        let presence = |id: &str| Presence {
            id: id.into(),
            ..Default::default()
        };
        let mut config = Config {
            presences: vec![presence("a"), presence("b")],
            order: ["presence:b", "plugin:gone", "presence:b"]
                .map(String::from)
                .into(),
            pinned: Some("plugin:gone".into()),
            ..Default::default()
        };
        config.tidy();
        assert_eq!(config.order, ["presence:b", "presence:a"]);
        assert_eq!(config.pinned, None);
    }
}
