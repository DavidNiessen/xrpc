//! Files that users give to each other or keep for themselves.

use serde::Serialize;
use serde_json::{Map, Value};
use ts_rs::TS;
use xrpc_core::{PresenceTemplate, engine::Conditions};

use crate::{
    AppError,
    config::{Config, VERSION},
    saved::Reader,
};

/// What came of a file with a presence.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ImportedPresence {
    pub id: String,
    /// Whether everything in the file could be read.
    pub complete: bool,
}

/// Every file says what it is and which version of the format it has.
fn open(text: &str, kind: &str, name: &str) -> Result<Map<String, Value>, AppError> {
    let content: Map<String, Value> = serde_json::from_str(text).unwrap_or_default();
    let version = content.get("version").and_then(Value::as_u64);
    match version {
        Some(version) if content.get("kind").is_some_and(|it| it == kind) => {
            if version > VERSION.into() {
                return Err(AppError::Invalid(
                    "This file comes from a newer version of xrpc".into(),
                ));
            }
            Ok(content)
        }
        _ => Err(AppError::Invalid(format!(
            "This file is not a {name} of xrpc"
        ))),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename = "xrpc-presence", rename_all = "camelCase")]
pub struct SharedPresence {
    pub version: u32,
    pub name: String,
    pub template: PresenceTemplate,
    pub conditions: Conditions,
}

impl SharedPresence {
    /// Also tells whether everything in the file could be read.
    pub fn read(text: &str) -> Result<(Self, bool), AppError> {
        let mut content = open(text, "xrpc-presence", "presence")?;
        let mut reader = Reader::default();
        let name = content.remove("name").unwrap_or_default();
        let shared = Self {
            version: VERSION,
            name: name.as_str().unwrap_or_default().to_owned(),
            template: reader.template("template", content.remove("template")),
            conditions: reader
                .conditions("conditions", content.remove("conditions"))
                .0,
        };
        Ok((shared, reader.finish()))
    }
}

/// All settings. Secrets are not part of the configuration and so not of this.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename = "xrpc-backup", rename_all = "camelCase")]
pub struct Backup {
    pub version: u32,
    pub config: Config,
}

impl Backup {
    /// Also tells whether everything in the file could be read.
    pub fn read(text: &str) -> Result<(Self, bool), AppError> {
        let mut content = open(text, "xrpc-backup", "backup")?;
        let Some(Value::Object(config)) = content.remove("config") else {
            return Err(AppError::Invalid("This backup is empty".into()));
        };
        let mut reader = Reader::default();
        let backup = Self {
            version: VERSION,
            config: reader.config(config),
        };
        Ok((backup, reader.finish()))
    }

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
        assert_eq!(SharedPresence::read(&text).unwrap(), (shared, true));
        assert!(Backup::read(&text).is_err());
        for other in ["", "[]", "{}", r#"{"kind":"xrpc-presence"}"#] {
            assert!(SharedPresence::read(other).is_err(), "{other}");
        }
        assert!(SharedPresence::read(&text.replace(r#""version":1"#, r#""version":2"#)).is_err());
    }

    #[test]
    fn files_of_a_later_version_say_that_something_is_missing() {
        let (backup, complete) = Backup::read(
            r#"{"kind":"xrpc-backup","version":1,"config":{"settings":{"promote":false,"later":1}}}"#,
        )
        .unwrap();
        assert!(!backup.config.settings.promote && !complete);
        let (shared, complete) = SharedPresence::read(
            r#"{"kind":"xrpc-presence","version":1,"name":"A","template":{"details":"x"},
               "conditions":{"later":1}}"#,
        )
        .unwrap();
        assert_eq!(shared.template.details.as_deref(), Some("x"));
        assert!(!complete);
    }
}
