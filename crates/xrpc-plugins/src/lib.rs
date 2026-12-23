//! Everything between a `.xrpcplugin` file and the variables it produces.

#![cfg_attr(test, allow(clippy::unwrap_used))]

pub mod environment;
pub mod http;
pub mod manifest;
pub mod marketplace;
pub mod package;
pub mod runtime;
pub mod storage;

pub use environment::{ActiveWindow, Environment, MediaSession, PlaybackState, SystemInfo};
pub use http::HttpClient;
pub use manifest::{Manifest, Permissions};
pub use marketplace::{Marketplace, MarketplaceEntry, SourceSpec};
pub use package::Package;
pub use runtime::{Plugin, PluginEvent, PluginHost};
