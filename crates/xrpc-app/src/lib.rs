//! xrpc without a window. The Tauri shell only passes calls and events on.

#![cfg_attr(test, allow(clippy::unwrap_used))]

mod app;
mod config;
mod engine;
mod install;
mod plugins;
mod saved;
mod secrets;
mod share;
#[cfg(test)]
mod tests;
mod view;

pub use app::{App, AppError, AppEvent, AppOptions};
pub use config::{Config, PluginSource, Presence, Settings};
pub use install::{InstallPreview, InstallRequest};
pub use secrets::{KeychainStore, MemoryStore, SecretStore};
pub use share::{Backup, ImportedPresence, SharedPresence};
pub use view::{
    LiveView, LogEntry, MarketplaceView, PluginView, ShownPresence, Snapshot, SourceState,
    SourceView, UpdateView,
};

/// Application registered for xrpc in the Discord developer portal. Public by nature.
pub const DEFAULT_CLIENT_ID: &str = "1585309214061109382";
