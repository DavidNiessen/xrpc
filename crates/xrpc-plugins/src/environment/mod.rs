//! What plugins can learn about the computer, given the permission.

mod cached;
mod desktop;
mod history;
#[cfg_attr(target_os = "linux", path = "linux.rs")]
#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(
    not(any(target_os = "linux", target_os = "macos", windows)),
    path = "other.rs"
)]
mod platform;
mod screen;
#[cfg(any(test, feature = "testing"))]
mod testing;

use std::{collections::BTreeSet, time::Duration};

use futures::future::BoxFuture;
use serde::{Deserialize, Serialize};

pub use desktop::DesktopEnvironment;
pub use history::{HISTORY_APPS, History, HistoryApp, HistoryState, Play, history_app};
pub use screen::{
    Element, ElementValue, READABLE_APPS, ReadableApp, Role, Screen, ScreenState, readable_app,
    screen_access,
};
#[cfg(any(test, feature = "testing"))]
pub use testing::FakeEnvironment;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlaybackState {
    Playing,
    Paused,
    #[default]
    Stopped,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MediaSession {
    /// Identifier of the player as the system reports it.
    pub app: String,
    pub app_name: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub state: PlaybackState,
    pub position_ms: Option<i64>,
    pub duration_ms: Option<i64>,
    /// When `position_ms` was true, in Unix milliseconds.
    pub measured_at: i64,
    pub rate: f64,
    /// Only addresses that Discord can load.
    pub artwork_url: Option<String>,
    pub url: Option<String>,
    /// The session that media keys control.
    pub current: bool,
}

impl MediaSession {
    /// What has to change before a plugin should look again.
    pub fn fingerprint(&self) -> (String, String, String, PlaybackState, Option<i64>) {
        // A jump in the start time means that the user moved within the track.
        let start = self
            .position_ms
            .map(|position| (self.measured_at - position + 2500) / 5000);
        (
            self.app.clone(),
            self.title.clone(),
            self.artist.clone(),
            self.state,
            start,
        )
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveWindow {
    pub title: String,
    /// Executable name in lowercase without extension.
    pub process: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Battery {
    pub percent: f64,
    pub charging: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub os: String,
    pub os_version: String,
    pub cpu_name: String,
    pub cpu_percent: f64,
    pub memory_used: u64,
    pub memory_total: u64,
    pub uptime_seconds: u64,
    pub battery: Option<Battery>,
}

pub type Reading<'a, T> = BoxFuture<'a, Result<T, String>>;

pub trait Environment: Send + Sync + 'static {
    /// The current session comes first.
    fn media(&self) -> Reading<'_, Vec<MediaSession>>;
    /// Names as returned by [`xrpc_core::engine::process_key`].
    fn processes(&self) -> Reading<'_, BTreeSet<String>>;
    fn active_window(&self) -> Reading<'_, Option<ActiveWindow>>;
    fn system(&self) -> Reading<'_, SystemInfo>;
    /// The texts and controls in the main window of the program.
    fn screen(&self, app: &'static ReadableApp) -> Reading<'_, Screen>;
    /// The same elements again, by the ids from an earlier `screen`.
    fn screen_elements(&self, app: &'static ReadableApp, ids: Vec<u64>) -> Reading<'_, Screen>;
    /// What the program has played lately, the latest first.
    fn history(&self, app: &'static HistoryApp) -> Reading<'_, History>;
    /// Time since the last key press or mouse movement, if the system tells.
    fn idle(&self) -> BoxFuture<'_, Option<Duration>>;
}
