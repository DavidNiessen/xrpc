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

use crate::saved::{Reader, keep_copy, set_aside};

pub const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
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
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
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

/// `saved` reads it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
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
    /// Nothing that cannot be read is ever deleted: the original stays next to the
    /// new file. Fails only if there is a file that can neither be read nor moved.
    pub fn load(path: &Path) -> io::Result<Self> {
        let start_over = |error: &dyn std::fmt::Display| {
            tracing::error!(%error, "could not read the settings, starting with new ones");
            set_aside(path).map(|()| Self::default())
        };
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(error) => return start_over(&error),
        };
        let saved = match serde_json::from_slice(&bytes) {
            Ok(saved) => saved,
            Err(error) => return start_over(&error),
        };
        let mut reader = Reader::default();
        let mut config = reader.config(saved);
        if !reader.finish() {
            keep_copy(path, &bytes)?;
        }
        config.tidy();
        Ok(config)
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
    use serde_json::json;

    use super::*;

    fn read(saved: Value) -> (Config, bool) {
        let mut reader = Reader::default();
        let config = reader.config(serde_json::from_value(saved).unwrap());
        (config, reader.finish())
    }

    #[test]
    fn missing_fields_get_defaults_and_damaged_files_are_kept() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("config.json");
        assert_eq!(Config::load(&path).unwrap(), Config::default());
        std::fs::write(&path, r#"{"settings":{"promote":false}}"#).unwrap();
        let config = Config::load(&path).unwrap();
        assert!(!config.settings.promote && config.settings.close_to_tray);
        config.save(&path).unwrap();
        assert_eq!(Config::load(&path).unwrap(), config);
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
        for damaged in ["{", "[]"] {
            std::fs::write(&path, damaged).unwrap();
            assert_eq!(Config::load(&path).unwrap(), Config::default());
        }
        let kept = |name: &str| std::fs::read_to_string(folder.path().join(name)).unwrap();
        assert_eq!(kept("config.json.broken"), "{");
        assert_eq!(kept("config.json.broken-2"), "[]");
    }

    #[test]
    fn everything_that_is_saved_is_read_again() {
        let full = json!({
            "version": 1,
            "settings": {
                "clientId": "1", "promote": false, "selection": { "mode": "rotate", "seconds": 9 },
                "idleMinutes": 5, "hiddenWhile": ["game"], "closeToTray": false,
                "startMinimized": false, "nativeFrame": true, "checkUpdates": false,
                "updatePlugins": false, "showOfficial": false, "developer": true, "onboarded": true,
            },
            "theme": { "mode": "dark", "later": 1 },
            "presences": [{
                "id": "a", "name": "A", "enabled": true,
                "template": {
                    "type": "watching", "details": "x", "timestamps": { "mode": "session" },
                    "buttons": [{ "label": "l", "url": "https://a.example" }],
                },
                "conditions": {
                    "processes": ["code"],
                    "schedule": { "days": [1], "from": "09:00", "to": "17:00" },
                },
            }],
            "plugins": {
                "com.example.demo": {
                    "name": "Demo", "source": { "kind": "marketplace", "source": "" },
                    "enabled": true,
                    "granted": {
                        "network": ["a.example"], "media": true, "processes": "*",
                        "accessibility": ["rekordbox"], "history": ["djay"],
                    },
                    "settings": { "word": "x" }, "secrets": ["token"],
                    "template": { "state": "y" }, "conditions": { "processes": [], "schedule": null },
                },
            },
            "order": ["plugin:com.example.demo", "presence:a"],
            "pinned": "presence:a", "paused": false, "marketplaces": ["a/b"],
        });
        let (config, complete) = read(full.clone());
        assert!(complete);
        assert_eq!(serde_json::to_value(config).unwrap(), full);
    }

    #[test]
    fn what_a_later_version_wrote_costs_only_itself() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("config.json");
        let plugin = |granted: Value| {
            json!({
                "name": "Demo", "source": { "kind": "file" }, "enabled": true, "granted": granted,
                "settings": { "word": "x" },
            })
        };
        let later = json!({
            "version": 1,
            "settings": { "promote": false, "later": 1, "selection": { "mode": "dance" } },
            "presences": [
                { "id": "a", "name": "A", "enabled": true, "template": { "details": "x", "later": 1 } },
                "later",
            ],
            "plugins": {
                "a.one": plugin(json!({ "media": true, "microphone": ["studio"] })),
                "a.two": plugin(json!({ "network": ["a.example"], "processes": "in front", "system": 7 })),
                "a.three": { "name": "Three", "source": { "kind": "later" } },
            },
            "order": ["presence:a", 7, "plugin:a.one"],
            "pinned": { "later": 1 },
            "later": [],
        });
        std::fs::write(&path, later.to_string()).unwrap();
        let config = Config::load(&path).unwrap();
        assert!(!config.settings.promote);
        assert_eq!(config.settings.selection, Selection::Priority);
        assert_eq!(config.presences.len(), 1);
        assert!(config.presences[0].enabled);
        assert_eq!(config.presences[0].template.details.as_deref(), Some("x"));
        assert_eq!(config.plugins.len(), 2);
        let granted = |id: &str| serde_json::to_value(&config.plugins[id].granted).unwrap();
        assert_eq!(granted("a.one"), json!({ "media": true }));
        assert_eq!(granted("a.two"), json!({ "network": ["a.example"] }));
        assert_eq!(config.plugins["a.one"].settings["word"], json!("x"));
        assert!(config.plugins["a.one"].enabled);
        assert_eq!(config.order, ["presence:a", "plugin:a.one", "plugin:a.two"]);
        assert!(!config.paused);

        // Nothing is written yet, so the later version finds everything again. After
        // that, one copy stays, however often this version starts.
        let kept = folder.path().join("config.json.broken");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), later.to_string());
        assert_eq!(std::fs::read_to_string(&kept).unwrap(), later.to_string());
        assert_eq!(Config::load(&path).unwrap(), config);
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 2);
    }

    #[test]
    fn nothing_shows_more_because_a_rule_is_unknown() {
        for conditions in [
            json!({ "processes": [], "schedule": null, "whileSharing": false }),
            json!({ "schedule": { "days": [], "from": "09:00", "to": "17:00", "weeks": "odd" } }),
            json!({ "processes": [{ "name": "code" }] }),
            json!("never"),
        ] {
            let source = json!({ "kind": "file" });
            let (config, complete) = read(json!({
                "presences": [{ "id": "a", "enabled": true, "conditions": conditions }],
                "plugins": {
                    "a.b": { "source": source, "enabled": true, "conditions": conditions },
                },
            }));
            assert!(!complete);
            assert!(!config.presences[0].enabled, "{conditions}");
            assert!(!config.plugins["a.b"].enabled, "{conditions}");
            assert!(!config.paused);
        }
        for (key, value) in [
            ("hiddenWhile", json!([{ "name": "game" }])),
            ("idleMinutes", json!("ten")),
        ] {
            let (config, _) = read(json!({ "settings": { key: value } }));
            assert!(config.paused, "{key}");
        }
        assert!(read(json!({ "paused": "until noon" })).0.paused);
    }

    #[test]
    fn presences_have_ids_of_their_own() {
        let (config, _) = read(json!({ "presences": [{ "id": "a" }, { "id": "a" }, {}] }));
        let ids: BTreeSet<_> = config.presences.iter().map(|it| it.id.as_str()).collect();
        assert_eq!(ids.len(), 3);
        assert!(!ids.contains(""));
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
