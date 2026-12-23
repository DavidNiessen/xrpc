//! Files that users give to each other or keep for themselves.

use serde::{Deserialize, Serialize};
use xrpc_core::{PresenceTemplate, engine::Conditions};

use crate::config::{Config, VERSION};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename = "xrpc-presence", rename_all = "camelCase")]
pub struct SharedPresence {
    pub version: u32,
    pub name: String,
    pub template: PresenceTemplate,
    #[serde(default)]
    pub conditions: Conditions,
}

/// All settings. Secrets are not part of the configuration and so not of this.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename = "xrpc-backup", rename_all = "camelCase")]
pub struct Backup {
    pub version: u32,
    pub config: Config,
}

impl Backup {
    pub fn new(config: &Config) -> Self {
        let mut config = config.clone();
        // A folder of this computer means nothing on another one.
        config.plugins.retain(|_, plugin| {
            !matches!(plugin.source, crate::config::PluginSource::Folder { .. })
        });
        for plugin in config.plugins.values_mut() {
            plugin.secrets.clear();
        }
        config.tidy();
        Self {
            version: VERSION,
            config,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_say_what_they_are() {
        let shared = SharedPresence {
            version: 1,
            name: "Reading".into(),
            template: PresenceTemplate {
                details: Some("x".into()),
                ..Default::default()
            },
            conditions: Conditions::default(),
        };
        let text = serde_json::to_string(&shared).unwrap();
        assert!(text.starts_with(r#"{"kind":"xrpc-presence""#), "{text}");
        assert_eq!(
            serde_json::from_str::<SharedPresence>(&text).unwrap(),
            shared
        );
        assert!(serde_json::from_str::<Backup>(&text).is_err());
    }
}
