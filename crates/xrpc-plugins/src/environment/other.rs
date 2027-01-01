//! Systems without an implementation, for example phones.

use std::time::Duration;

use super::{ActiveWindow, Battery, MediaSession};

pub const MEDIA_LIFETIME: Duration = Duration::from_secs(1);
const UNSUPPORTED: &str = "not available on this system";

pub async fn media() -> Result<Vec<MediaSession>, String> {
    Err(UNSUPPORTED.into())
}

pub async fn active_window() -> Result<Option<ActiveWindow>, String> {
    Err(UNSUPPORTED.into())
}

/// Whether a program that hides what it plays plays at all. Not known here.
pub async fn is_playing(_: &'static str) -> Option<bool> {
    None
}

pub async fn battery() -> Option<Battery> {
    None
}

pub async fn idle() -> Option<Duration> {
    None
}
