use std::time::Duration;

use windows::{
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as SessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    },
    Win32::{
        Foundation::{CloseHandle, HWND},
        System::{
            Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            SystemInformation::GetTickCount,
            Threading::{
                OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
                QueryFullProcessImageNameW,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
            WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId},
        },
    },
    core::PWSTR,
};
use xrpc_core::engine::process_key;

use super::{ActiveWindow, Battery, MediaSession, PlaybackState};

pub const MEDIA_LIFETIME: Duration = Duration::from_millis(800);
/// 100 ns steps between 1601 and 1970, the start of Unix time.
const UNIX_EPOCH: i64 = 116_444_736_000_000_000;
const STEPS_PER_MS: i64 = 10_000;

async fn blocking<T: Send + 'static>(
    read: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(read)
        .await
        .map_err(|error| error.to_string())
}

/// Store apps are named like `AppleInc.AppleMusicWin_nzyj5cx40ttqa!App`, others
/// like `Spotify.exe`.
fn app_name(id: &str) -> String {
    let package = id.split(['!', '_']).next().unwrap_or(id);
    let name = package.strip_suffix(".exe").unwrap_or(package);
    let name = name.rsplit(['.', '\\']).next().unwrap_or(name);
    match name {
        "AppleMusicWin" => "Apple Music".into(),
        "ZuneMusic" => "Media Player".into(),
        "msedge" | "MSEdge" => "Microsoft Edge".into(),
        "chrome" | "Chrome" => "Google Chrome".into(),
        "firefox" | "308046B0AF4A39CB" => "Firefox".into(),
        "SpotifyMusic" => "Spotify".into(),
        "vlc" => "VLC".into(),
        other => other.into(),
    }
}

fn state_of(status: Status) -> PlaybackState {
    match status {
        Status::Playing | Status::Changing => PlaybackState::Playing,
        Status::Paused => PlaybackState::Paused,
        _ => PlaybackState::Stopped,
    }
}

fn read_session(session: &Session, current: Option<&str>) -> windows::core::Result<MediaSession> {
    let app = session.SourceAppUserModelId()?.to_string();
    let media = session.TryGetMediaPropertiesAsync()?.join()?;
    let playback = session.GetPlaybackInfo()?;
    let timeline = session.GetTimelineProperties()?;
    let state = state_of(playback.PlaybackStatus()?);
    let start = timeline.StartTime()?.Duration;
    let duration = (timeline.EndTime()?.Duration - start) / STEPS_PER_MS;
    let updated = (timeline.LastUpdatedTime()?.UniversalTime - UNIX_EPOCH) / STEPS_PER_MS;
    let timed = duration > 0 && updated > 0;
    Ok(MediaSession {
        app_name: app_name(&app),
        current: current == Some(app.as_str()),
        app,
        title: media.Title()?.to_string(),
        artist: media.Artist()?.to_string(),
        album: media.AlbumTitle()?.to_string(),
        album_artist: media.AlbumArtist()?.to_string(),
        state,
        position_ms: timed
            .then(|| {
                timeline
                    .Position()
                    .map(|position| (position.Duration - start) / STEPS_PER_MS)
            })
            .transpose()?,
        duration_ms: timed.then_some(duration),
        measured_at: updated,
        rate: playback
            .PlaybackRate()
            .and_then(|rate| rate.Value())
            .unwrap_or(1.0),
        artwork_url: None,
        url: None,
    })
}

pub async fn media() -> Result<Vec<MediaSession>, String> {
    blocking(|| {
        let manager = SessionManager::RequestAsync()?.join()?;
        let current = manager
            .GetCurrentSession()
            .and_then(|session| session.SourceAppUserModelId())
            .map(|id| id.to_string())
            .ok();
        // A player that closes while it is read is left out.
        let sessions = manager.GetSessions()?;
        Ok(sessions
            .into_iter()
            .filter_map(|session| read_session(&session, current.as_deref()).ok())
            .collect())
    })
    .await?
    .map_err(|error: windows::core::Error| error.message())
}

/// Whether a program that hides what it plays plays at all. Such a session has
/// no title that could be read, so [`media`] leaves it out. `None` without one.
pub async fn is_playing(name: &'static str) -> Option<bool> {
    let found: windows::core::Result<_> = blocking(move || {
        let sessions = SessionManager::RequestAsync()?.join()?.GetSessions()?;
        Ok(sessions
            .into_iter()
            .filter_map(|session| {
                let id = session.SourceAppUserModelId().ok()?.to_string();
                let status = session.GetPlaybackInfo().ok()?.PlaybackStatus().ok()?;
                (app_name(&id) == name).then(|| state_of(status) == PlaybackState::Playing)
            })
            .reduce(|one, other| one || other))
    })
    .await
    .ok()?;
    found.ok()?
}

pub fn process_name(window: HWND) -> Option<String> {
    let mut pid = 0;
    let mut buffer = [0u16; 1024];
    let mut length = buffer.len() as u32;
    // SAFETY: every pointer refers to a local variable of the size passed along,
    // and the handle is closed on all paths.
    unsafe {
        GetWindowThreadProcessId(window, Some(&mut pid));
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let result = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut length,
        );
        let _ = CloseHandle(process);
        result.ok()?;
    }
    Some(process_key(&String::from_utf16_lossy(
        &buffer[..length as usize],
    )))
}

pub async fn active_window() -> Result<Option<ActiveWindow>, String> {
    blocking(|| {
        let mut buffer = [0u16; 1024];
        // SAFETY: reads the title of a window handle into a local buffer.
        let (window, length) = unsafe {
            let window = GetForegroundWindow();
            (window, GetWindowTextW(window, &mut buffer))
        };
        if window.is_invalid() {
            return None;
        }
        Some(ActiveWindow {
            title: String::from_utf16_lossy(&buffer[..length as usize]),
            process: process_name(window)?,
        })
    })
    .await
}

pub async fn battery() -> Option<Battery> {
    let mut status = SYSTEM_POWER_STATUS::default();
    // SAFETY: writes to a local variable.
    unsafe { GetSystemPowerStatus(&mut status) }.ok()?;
    // 128 means that there is no battery, 255 that the state is unknown.
    let present = status.BatteryFlag < 128 && status.BatteryLifePercent <= 100;
    present.then(|| Battery {
        percent: f64::from(status.BatteryLifePercent),
        charging: status.ACLineStatus == 1,
    })
}

pub async fn idle() -> Option<Duration> {
    let mut info = LASTINPUTINFO {
        cbSize: size_of::<LASTINPUTINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: `cbSize` is set as the function requires, the rest is a local variable.
    let now = unsafe {
        GetLastInputInfo(&mut info).ok().ok()?;
        GetTickCount()
    };
    Some(Duration::from_millis(u64::from(
        now.wrapping_sub(info.dwTime),
    )))
}

#[cfg(test)]
mod tests {
    use super::{app_name, is_playing};

    #[tokio::test]
    async fn does_not_know_about_programs_without_a_session() {
        assert_eq!(is_playing("no such program").await, None);
    }

    #[test]
    fn names_apps() {
        assert_eq!(
            app_name("AppleInc.AppleMusicWin_nzyj5cx40ttqa!App"),
            "Apple Music"
        );
        assert_eq!(app_name("Spotify.exe"), "Spotify");
        assert_eq!(
            app_name("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"),
            "Spotify"
        );
        assert_eq!(app_name("59BEBC1A.djay_e3tqh12mt5rj6!App"), "djay");
    }
}
