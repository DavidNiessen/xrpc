//! `plugin.json`. The Zod schema in `packages/schema/src/manifest.ts` is what
//! authors validate against; this is the check that installs depend on.

use std::collections::{BTreeMap, BTreeSet};

use semver::{Version, VersionReq};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use xrpc_core::PresenceTemplate;

use crate::environment::{history_app, readable_app};

#[derive(Debug, thiserror::Error)]
pub enum ManifestError {
    #[error("plugin.json is not valid: {0}")]
    Json(#[from] serde_json::Error),
    #[error("plugin.json is not valid: {0}")]
    Invalid(String),
    #[error("this plugin needs xrpc {needed}, this is {current}")]
    AppTooOld { needed: String, current: Version },
    #[error("this plugin does not support this operating system")]
    Platform,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Author {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Engines {
    pub xrpc: String,
}

/// Exactly `"*"`, so that no other word is ever taken for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Everything {
    #[serde(rename = "*")]
    Star,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged, expecting = "permissions.processes must be a list or \"*\"")]
pub enum ProcessAccess {
    All(Everything),
    Listed(BTreeSet<String>),
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Permissions {
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub network: BTreeSet<String>,
    /// Hosts of pictures in the presence, in addition to those in `network`.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub images: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub media: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub processes: Option<ProcessAccess>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub active_window: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub system: bool,
    /// Programs from [`READABLE_APPS`](crate::environment::READABLE_APPS) whose window may be read.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub accessibility: BTreeSet<String>,
    /// Programs from [`HISTORY_APPS`](crate::environment::HISTORY_APPS) whose play history may be read.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub history: BTreeSet<String>,
}

impl Permissions {
    /// Whether everything here is already part of `granted`.
    pub fn within(&self, granted: &Self) -> bool {
        let processes = match (&self.processes, &granted.processes) {
            (None, _) | (_, Some(ProcessAccess::All(_))) => true,
            (Some(ProcessAccess::Listed(wanted)), Some(ProcessAccess::Listed(granted))) => {
                wanted.is_subset(granted)
            }
            _ => false,
        };
        processes
            && self.network.is_subset(&granted.network)
            && self.images.is_subset(&granted.images)
            && self.media <= granted.media
            && self.active_window <= granted.active_window
            && self.system <= granted.system
            && self.accessibility.is_subset(&granted.accessibility)
            && self.history.is_subset(&granted.history)
    }

    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// What is in here but not in `other`.
    pub fn without(&self, other: &Self) -> Self {
        let processes = match (&self.processes, &other.processes) {
            (_, Some(ProcessAccess::All(_))) => None,
            (Some(ProcessAccess::Listed(a)), Some(ProcessAccess::Listed(b))) => Some(a - b)
                .filter(|rest| !rest.is_empty())
                .map(ProcessAccess::Listed),
            (own, _) => own.clone(),
        };
        Self {
            network: &self.network - &other.network,
            images: &self.images - &other.images,
            media: self.media && !other.media,
            processes,
            active_window: self.active_window && !other.active_window,
            system: self.system && !other.system,
            accessibility: &self.accessibility - &other.accessibility,
            history: &self.history - &other.history,
        }
    }

    /// The part of these permissions that the user has granted.
    pub fn intersect(&self, granted: &Self) -> Self {
        let processes = match (&self.processes, &granted.processes) {
            (Some(wanted), Some(ProcessAccess::All(_))) => Some(wanted.clone()),
            (Some(ProcessAccess::All(_)), Some(listed)) => Some(listed.clone()),
            (Some(ProcessAccess::Listed(a)), Some(ProcessAccess::Listed(b))) => {
                Some(ProcessAccess::Listed(a & b))
            }
            _ => None,
        };
        Self {
            network: &self.network & &granted.network,
            images: &self.images & &granted.images,
            media: self.media && granted.media,
            processes,
            active_window: self.active_window && granted.active_window,
            system: self.system && granted.system,
            accessibility: &self.accessibility & &granted.accessibility,
            history: &self.history & &granted.history,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Variable {
    pub key: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub example: String,
}

/// A button in the app that runs code of the plugin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Action {
    pub key: String,
    pub label: String,
}

/// The app only needs these parts; the rest is passed on to the interface.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Setting {
    pub key: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub required: bool,
    #[serde(
        rename = "visibleWhen",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub visible_when: Option<VisibleWhen>,
    #[serde(flatten)]
    pub rest: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VisibleWhen {
    pub key: String,
    pub equals: Value,
}

impl Setting {
    pub fn is_secret(&self) -> bool {
        self.kind == "secret"
    }

    fn empty(&self) -> Value {
        match self.kind.as_str() {
            "toggle" => Value::Bool(false),
            "number" => Value::Null,
            "slider" => self.rest.get("min").cloned().unwrap_or(Value::Null),
            "multiselect" | "list" => Value::Array(Vec::new()),
            _ => Value::String(String::new()),
        }
    }

    fn accepts(&self, value: &Value) -> bool {
        match self.kind.as_str() {
            "toggle" => value.is_boolean(),
            "number" => value.is_number() || value.is_null(),
            "slider" => value.is_number(),
            "multiselect" | "list" => value
                .as_array()
                .is_some_and(|items| items.iter().all(Value::is_string)),
            _ => value.is_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    #[serde(rename = "$schema", default, skip_serializing_if = "Option::is_none")]
    pub schema: Option<String>,
    pub manifest_version: u32,
    pub id: String,
    pub name: String,
    pub version: Version,
    pub description: String,
    pub author: Author,
    pub license: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub homepage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    pub main: String,
    pub icon: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    pub engines: Engines,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platforms: Option<BTreeSet<String>>,
    pub categories: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keywords: Vec<String>,
    pub interval: u32,
    #[serde(default)]
    pub permissions: Permissions,
    #[serde(default)]
    pub variables: Vec<Variable>,
    #[serde(default)]
    pub settings: Vec<Setting>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<Action>,
    pub presence: PresenceTemplate,
}

pub fn is_plugin_id(id: &str) -> bool {
    let segments: Vec<_> = id.split('.').collect();
    id.len() <= 80
        && segments.len() >= 2
        && id.starts_with(|c: char| c.is_ascii_lowercase())
        && segments.iter().all(|segment| {
            segment.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
                && segment
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

/// A file directly in the package: no folders, no hidden files.
fn is_plain_file(name: &str, extensions: &[&str]) -> bool {
    name.rsplit_once('.').is_some_and(|(stem, extension)| {
        !stem.is_empty()
            && extensions.contains(&extension)
            && stem
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
}

/// The key in `{settings.key}`, which stands for the address in that setting.
pub fn address_setting(host: &str) -> Option<&str> {
    host.strip_prefix("{settings.")
        .and_then(|rest| rest.strip_suffix('}'))
}

fn is_host(host: &str) -> bool {
    let labels: Vec<_> = host.strip_prefix("*.").unwrap_or(host).split('.').collect();
    labels.len() >= 2
        && labels
            .last()
            .is_some_and(|tld| tld.starts_with(|c: char| c.is_ascii_lowercase()))
        && labels.iter().all(|label| {
            !label.is_empty()
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

fn is_key(key: &str) -> bool {
    key.len() <= 40
        && key.starts_with(|c: char| c.is_ascii_alphabetic())
        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn this_version() -> Version {
    Version::parse(env!("CARGO_PKG_VERSION")).expect("Cargo checks it")
}

fn needs_newer(range: &str) -> bool {
    let Version {
        major,
        minor,
        patch,
        ..
    } = this_version();
    VersionReq::parse(range).is_ok_and(|range| !range.matches(&Version::new(major, minor, patch)))
}

impl Manifest {
    pub fn parse(bytes: &[u8]) -> Result<Self, ManifestError> {
        Self::read(serde_json::from_slice(bytes)?)
    }

    /// A manifest for a later version may have parts that this one does not know.
    /// Then the reason is the version and not the part.
    pub fn read(value: Value) -> Result<Self, ManifestError> {
        let needed = value["engines"]["xrpc"].as_str().map(str::to_owned);
        let read = || {
            let manifest: Self = serde_json::from_value(value)?;
            manifest.validate()?;
            Ok(manifest)
        };
        read().map_err(|error| match needed {
            Some(needed) if needs_newer(&needed) => ManifestError::AppTooOld {
                needed,
                current: this_version(),
            },
            _ => error,
        })
    }

    pub fn validate(&self) -> Result<(), ManifestError> {
        let check = |ok: bool, message: &str| {
            if ok {
                Ok(())
            } else {
                Err(ManifestError::Invalid(message.into()))
            }
        };
        let short = |text: &str, limit: usize| !text.is_empty() && text.chars().count() <= limit;
        check(self.manifest_version == 1, "unknown manifestVersion")?;
        check(
            is_plugin_id(&self.id),
            "id must be a reverse domain name in lowercase",
        )?;
        check(short(&self.name, 40), "name must have 1 to 40 characters")?;
        check(
            short(&self.description, 160),
            "description must have 1 to 160 characters",
        )?;
        check(
            short(&self.author.name, 60),
            "author.name must have 1 to 60 characters",
        )?;
        check(
            is_plain_file(&self.main, &["js"]),
            "main must be a .js file in the root folder",
        )?;
        check(
            is_plain_file(&self.icon, &["svg", "png"]),
            "icon must be a .svg or .png file in the root folder",
        )?;
        check(
            (1..=3600).contains(&self.interval),
            "interval must be 1 to 3600 seconds",
        )?;
        check(
            VersionReq::parse(&self.engines.xrpc).is_ok(),
            "engines.xrpc is not a range",
        )?;
        check(!self.categories.is_empty(), "categories must not be empty")?;
        let keys: BTreeSet<_> = self.settings.iter().map(|setting| &setting.key).collect();
        check(
            keys.len() == self.settings.len(),
            "settings have duplicate keys",
        )?;
        check(
            keys.iter().all(|key| is_key(key)),
            "a setting has an invalid key",
        )?;
        let fits = |host: &str, kinds: &[&str]| match address_setting(host) {
            Some(key) => self
                .settings
                .iter()
                .any(|setting| setting.key == key && kinds.contains(&setting.kind.as_str())),
            None => is_host(host),
        };
        for host in &self.permissions.network {
            check(
                fits(host, &["text"]),
                &format!("permissions.network: \"{host}\" is neither a host nor a text setting"),
            )?;
        }
        for host in &self.permissions.images {
            check(
                host == "*" || fits(host, &["text", "list"]),
                &format!("permissions.images: \"{host}\" is neither a host nor a text setting"),
            )?;
        }
        for app in &self.permissions.accessibility {
            check(
                readable_app(app).is_some(),
                &format!("permissions.accessibility has the unknown program \"{app}\""),
            )?;
        }
        for app in &self.permissions.history {
            check(
                history_app(app).is_some(),
                &format!("permissions.history has the unknown program \"{app}\""),
            )?;
        }
        Ok(())
    }

    pub fn check_compatible(&self, app: &Version) -> Result<(), ManifestError> {
        let needed = VersionReq::parse(&self.engines.xrpc)
            .map_err(|error| ManifestError::Invalid(error.to_string()))?;
        // A pre-release counts as the version it leads to.
        let mut versions = vec![Version::new(app.major, app.minor, app.patch)];
        // A build between two releases may have what the next one brings.
        if !app.build.is_empty() {
            versions.push(Version::new(app.major, app.minor + 1, 0));
            versions.push(Version::new(app.major + 1, 0, 0));
        }
        if !versions.iter().any(|version| needed.matches(version)) {
            return Err(ManifestError::AppTooOld {
                needed: self.engines.xrpc.clone(),
                current: app.clone(),
            });
        }
        let supported = self
            .platforms
            .as_ref()
            .is_none_or(|list| list.contains(std::env::consts::OS));
        if supported {
            Ok(())
        } else {
            Err(ManifestError::Platform)
        }
    }

    /// Settings with an address that the plugin may then use.
    pub fn address_settings(&self) -> impl Iterator<Item = &Setting> {
        let Permissions {
            network, images, ..
        } = &self.permissions;
        let keys: BTreeSet<_> = network
            .iter()
            .chain(images)
            .filter_map(|host| address_setting(host))
            .collect();
        self.settings
            .iter()
            .filter(move |setting| keys.contains(setting.key.as_str()))
    }

    /// Stored values with defaults for whatever is missing or of the wrong type.
    /// An address has no default here: it opens a door, so it only counts once
    /// the user has seen it, which is when a plugin is installed.
    pub fn complete_settings(&self, stored: &BTreeMap<String, Value>) -> BTreeMap<String, Value> {
        let addresses: BTreeSet<_> = self
            .address_settings()
            .map(|setting| &setting.key)
            .collect();
        self.settings
            .iter()
            .map(|setting| {
                let default = setting
                    .default
                    .as_ref()
                    .filter(|_| !addresses.contains(&setting.key));
                let value = stored
                    .get(&setting.key)
                    .filter(|value| setting.accepts(value))
                    .or(default);
                (
                    setting.key.clone(),
                    value.cloned().unwrap_or_else(|| setting.empty()),
                )
            })
            .collect()
    }

    /// Puts the suggested addresses where the user has none. Only for a manifest
    /// that the user has just agreed to.
    pub fn accept_addresses(&self, stored: &mut BTreeMap<String, Value>) {
        for setting in self.address_settings() {
            let missing = stored
                .get(&setting.key)
                .is_none_or(|value| !setting.accepts(value) || *value == setting.empty());
            if let Some(default) = setting.default.as_ref().filter(|_| missing) {
                stored.insert(setting.key.clone(), default.clone());
            }
        }
    }

    /// Keys of required settings that are visible and still empty.
    pub fn missing_settings(&self, settings: &BTreeMap<String, Value>) -> Vec<String> {
        let visible = |setting: &&Setting| {
            setting
                .visible_when
                .as_ref()
                .is_none_or(|when| settings.get(&when.key) == Some(&when.equals))
        };
        let empty = |value: Option<&Value>| match value {
            None | Some(Value::Null) => true,
            Some(Value::String(text)) => text.trim().is_empty(),
            Some(Value::Array(items)) => items.is_empty(),
            Some(_) => false,
        };
        self.settings
            .iter()
            .filter(|setting| setting.required)
            .filter(visible)
            .filter(|setting| empty(settings.get(&setting.key)))
            .map(|setting| setting.key.clone())
            .collect()
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use serde_json::json;

    use super::*;

    pub fn sample() -> Value {
        json!({
            "manifestVersion": 1,
            "id": "com.example.demo",
            "name": "Demo",
            "version": "1.2.3",
            "description": "A demo.",
            "author": { "name": "Someone" },
            "license": "MIT",
            "main": "main.js",
            "icon": "icon.svg",
            "engines": { "xrpc": ">=0.1.0" },
            "categories": ["other"],
            "interval": 5,
            "permissions": { "network": ["api.example.com", "{settings.server}"] },
            "settings": [
                { "key": "server", "type": "text", "label": "Server", "required": true },
                { "key": "loud", "type": "toggle", "label": "Loud" },
                { "key": "token", "type": "secret", "label": "Token", "required": true,
                  "visibleWhen": { "key": "loud", "equals": true } }
            ],
            "presence": { "type": "playing", "details": "{title}" },
        })
    }

    fn parse(change: impl FnOnce(&mut Value)) -> Result<Manifest, ManifestError> {
        let mut manifest = sample();
        change(&mut manifest);
        Manifest::parse(manifest.to_string().as_bytes())
    }

    #[test]
    fn accepts_the_sample_and_keeps_every_field() {
        let manifest = parse(|_| {}).unwrap();
        assert_eq!(
            serde_json::to_value(&manifest).unwrap()["settings"],
            sample()["settings"]
        );
    }

    #[test]
    fn rejects_bad_values() {
        assert!(parse(|m| m["id"] = json!("../evil")).is_err());
        assert!(parse(|m| m["id"] = json!("demo")).is_err());
        assert!(parse(|m| m["main"] = json!("../main.js")).is_err());
        assert!(parse(|m| m["main"] = json!(".js")).is_err());
        assert!(parse(|m| m["interval"] = json!(0)).is_err());
        assert!(parse(|m| m["extra"] = json!(1)).is_err());
        assert!(parse(|m| m["permissions"]["files"] = json!(true)).is_err());
        let error = parse(|m| m["permissions"]["processes"] = json!("all")).unwrap_err();
        assert!(error.to_string().contains("a list or \"*\""), "{error}");
        assert!(parse(|m| m["permissions"]["accessibility"] = json!(["rekordbox"])).is_ok());
        assert!(parse(|m| m["permissions"]["accessibility"] = json!(["chrome"])).is_err());
        assert!(parse(|m| m["permissions"]["history"] = json!(["djay"])).is_ok());
        assert!(parse(|m| m["permissions"]["history"] = json!(["chrome"])).is_err());
        for host in [
            "*",
            "localhost",
            "127.0.0.1",
            "https://a.example",
            "a.example/x",
            "*.*.a.b",
        ] {
            assert!(
                parse(|m| m["permissions"]["network"] = json!([host])).is_err(),
                "{host}"
            );
        }
    }

    #[test]
    fn compatibility_depends_on_version_and_platform() {
        let manifest = parse(|_| {}).unwrap();
        assert!(manifest.check_compatible(&Version::new(0, 1, 0)).is_ok());
        assert!(
            manifest
                .check_compatible(&"0.1.0-beta.1".parse().unwrap())
                .is_ok()
        );
        assert!(manifest.check_compatible(&Version::new(0, 0, 9)).is_err());
        assert!(
            manifest
                .check_compatible(&"0.0.9+3cda051".parse().unwrap())
                .is_ok()
        );
        let foreign = parse(|m| m["platforms"] = json!(["beos"])).unwrap();
        assert!(matches!(
            foreign.check_compatible(&Version::new(1, 0, 0)),
            Err(ManifestError::Platform)
        ));
    }

    #[test]
    fn settings_fall_back_when_missing_or_mistyped() {
        let manifest = parse(|_| {}).unwrap();
        let stored = [
            ("loud".to_owned(), json!("yes")),
            ("gone".to_owned(), json!(1)),
        ]
        .into();
        let settings = manifest.complete_settings(&stored);
        assert_eq!(settings["loud"], json!(false));
        assert_eq!(settings.len(), 3);
        assert_eq!(manifest.missing_settings(&settings), ["server"]);
        let stored = [
            ("loud".to_owned(), json!(true)),
            ("server".to_owned(), json!("x")),
        ]
        .into();
        assert_eq!(
            manifest.missing_settings(&manifest.complete_settings(&stored)),
            ["token"]
        );
    }

    #[test]
    fn addresses_only_come_from_text_that_the_user_has_seen() {
        let with = |kind: &str, default: Value| {
            parse(|m| {
                m["settings"][0]["type"] = json!(kind);
                m["settings"][0]["default"] = default;
            })
        };
        assert!(with("select", json!("http://127.0.0.1")).is_err());
        assert!(parse(|m| m["permissions"]["network"] = json!(["{settings.gone}"])).is_err());
        let manifest = with("text", json!("http://127.0.0.1")).unwrap();
        let settings = manifest.complete_settings(&BTreeMap::new());
        assert_eq!(settings["server"], json!(""));
        assert_eq!(manifest.missing_settings(&settings), ["server"]);
        let mut accepted = settings.clone();
        manifest.accept_addresses(&mut accepted);
        assert_eq!(accepted["server"], json!("http://127.0.0.1"));
        accepted.insert("server".into(), json!("nas.local"));
        manifest.accept_addresses(&mut accepted);
        assert_eq!(
            manifest.complete_settings(&accepted)["server"],
            json!("nas.local")
        );
    }

    #[test]
    fn pictures_have_their_own_hosts() {
        let with = |hosts: Value| parse(|m| m["permissions"]["images"] = hosts);
        assert!(with(json!(["*", "*.cdn.example", "{settings.server}"])).is_ok());
        assert!(with(json!(["{settings.token}"])).is_err());
        assert!(with(json!(["127.0.0.1"])).is_err());
    }

    #[test]
    fn permission_comparison() {
        let parse = |value: Value| serde_json::from_value::<Permissions>(value).unwrap();
        let small = parse(json!({ "network": ["a.example"], "processes": ["code"] }));
        let large = parse(
            json!({ "network": ["a.example", "b.example"], "processes": "*", "media": true }),
        );
        assert!(small.within(&large));
        assert!(!large.within(&small));
        assert_eq!(large.intersect(&small), small);
        assert_eq!(
            small.intersect(&Permissions::default()),
            Permissions::default()
        );
    }
}
