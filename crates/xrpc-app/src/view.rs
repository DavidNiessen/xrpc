//! What the interface gets to see.

use std::collections::BTreeMap;

use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;
use xrpc_core::{
    PresenceTemplate, RenderedPresence, Variables, discord::DiscordState, engine::Conditions,
};
use xrpc_plugins::{Manifest, Permissions, runtime::LogLevel};

use crate::config::{PluginSource, Presence, Settings};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateView {
    #[ts(type = "string")]
    pub version: Version,
    /// Permissions that the installed version did not ask for. The update waits for the user.
    #[ts(type = "import('@xrpc/schema').PluginPermissions | null")]
    pub asks_for: Option<Permissions>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PluginView {
    pub id: String,
    pub name: String,
    /// `null` for a plugin from a backup that is not installed here.
    #[ts(type = "import('@xrpc/schema').PluginManifest | null")]
    pub manifest: Option<Manifest>,
    /// Data URL
    pub icon: Option<String>,
    pub readme: Option<String>,
    pub source: PluginSource,
    pub enabled: bool,
    #[ts(type = "import('@xrpc/schema').PluginPermissions")]
    pub granted: Permissions,
    /// Complete, but without secrets.
    #[ts(type = "Record<string, unknown>")]
    pub settings: BTreeMap<String, Value>,
    /// Keys of the secrets that have a value.
    pub secrets: Vec<String>,
    pub template: PresenceTemplate,
    pub conditions: Conditions,
    pub update: Option<UpdateView>,
}

/// Changes only when the user or an update changes something.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Snapshot {
    #[ts(type = "string")]
    pub version: Version,
    pub settings: Settings,
    #[ts(type = "unknown")]
    pub theme: Value,
    pub presences: Vec<Presence>,
    pub plugins: Vec<PluginView>,
    pub order: Vec<String>,
    pub pinned: Option<String>,
    pub paused: bool,
    pub marketplaces: Vec<String>,
    /// Whether secrets are in the keychain of the system.
    pub secrets_protected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "camelCase")]
#[ts(export)]
pub enum SourceState {
    Off,
    /// A backup brought the settings but not the plugin itself.
    NotInstalled,
    Starting,
    NeedsSettings {
        keys: Vec<String>,
    },
    /// A condition is not met.
    Waiting,
    /// The plugin has nothing to show.
    Inactive,
    /// Could be shown, but another source comes first.
    Ready,
    Shown,
    /// Failed and will be tried again.
    Failed {
        message: String,
    },
    Stopped {
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SourceView {
    pub id: String,
    pub state: SourceState,
    /// What it shows or would show.
    pub presence: Option<RenderedPresence>,
    /// What a plugin suggests right now, without the changes of the user.
    pub template: Option<PresenceTemplate>,
    /// Current values of a plugin, for previews in the editor.
    pub variables: Option<Variables>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ShownPresence {
    pub source: String,
    pub presence: RenderedPresence,
}

/// Changes while the app runs.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LiveView {
    pub discord: DiscordState,
    pub shown: Option<ShownPresence>,
    /// In the order of the user.
    pub sources: Vec<SourceView>,
    /// Hidden because the user is away or a program from the list runs.
    pub hidden: bool,
    /// Values that every template can use.
    pub builtins: Variables,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LogEntry {
    /// Unix milliseconds
    #[ts(type = "number")]
    pub at: i64,
    #[ts(type = "'debug' | 'info' | 'warn' | 'error'")]
    pub level: LogLevel,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MarketplaceView {
    /// Empty for the official one.
    pub source: String,
    pub official: bool,
    /// Why it could not be loaded.
    pub error: Option<String>,
    #[ts(
        type = "{ id: string, name: string, description: string, homepage: string | null, plugins: Array<import('@xrpc/schema').MarketplaceEntry>, newer: Array<string>, skipped: number } | null"
    )]
    pub content: Option<xrpc_plugins::Marketplace>,
}
