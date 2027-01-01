//! macOS has no public interface to the current media session, so the two large
//! players are asked through their scripting support. The scripts are fixed;
//! nothing from a plugin gets into them.

use std::time::Duration;

use tokio::{process::Command, time::timeout};
use xrpc_core::engine::process_key;

use super::{ActiveWindow, Battery, MediaSession, PlaybackState};

pub const MEDIA_LIFETIME: Duration = Duration::from_millis(1500);
const SCRIPT_TIMEOUT: Duration = Duration::from_secs(5);

/// Separates fields, because titles can contain any printable character.
const FIELDS: &str = "character id 31";

async fn run(program: &str, arguments: &[&str]) -> Result<String, String> {
    let output = Command::new(program)
        .args(arguments)
        .kill_on_drop(true)
        .output();
    let output = timeout(SCRIPT_TIMEOUT, output)
        .await
        .map_err(|_| format!("{program} did not answer"))?
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout)
            .trim_end_matches('\n')
            .to_owned())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_owned())
    }
}

fn player_script(app: &str, duration: &str, artwork: &str, link: &str) -> String {
    format!(
        r#"if application "{app}" is running then
  tell application "{app}"
    if player state is stopped then return ""
    set t to current track
    set text item delimiters to {FIELDS}
    set p to (player position * 1000) as integer
    set d to {duration}
    return {{name of t, artist of t, album of t, album artist of t, player state as string, p as string, d as string, {artwork}, {link}}} as string
  end tell
end if
return """#
    )
}

fn parse_player(app: &str, name: &str, output: &str, measured_at: i64) -> Option<MediaSession> {
    let fields: Vec<_> = output.split('\u{1f}').collect();
    let [
        title,
        artist,
        album,
        album_artist,
        state,
        position,
        duration,
        artwork,
        link,
    ] = fields.as_slice()
    else {
        return None;
    };
    let text = |value: &str| Some(value.to_owned()).filter(|value| !value.is_empty());
    Some(MediaSession {
        app: app.into(),
        app_name: name.into(),
        title: (*title).into(),
        artist: (*artist).into(),
        album: (*album).into(),
        album_artist: (*album_artist).into(),
        state: match *state {
            "playing" => PlaybackState::Playing,
            "paused" => PlaybackState::Paused,
            _ => PlaybackState::Stopped,
        },
        position_ms: position.parse().ok(),
        duration_ms: duration.parse().ok(),
        measured_at,
        rate: 1.0,
        artwork_url: text(artwork).filter(|url| url.starts_with("https://")),
        url: text(link),
        current: false,
    })
}

pub async fn media() -> Result<Vec<MediaSession>, String> {
    let music = player_script(
        "Music",
        "((duration of t) * 1000) as integer",
        r#""""#,
        r#""""#,
    );
    let spotify = player_script(
        "Spotify",
        "duration of t",
        "artwork url of t",
        r#"("https://open.spotify.com/track/" & text 15 thru -1 of (id of t as string))"#,
    );
    let (music_arguments, spotify_arguments) = (["-e", &music], ["-e", &spotify]);
    let (music, spotify) = tokio::join!(
        run("osascript", &music_arguments),
        run("osascript", &spotify_arguments)
    );
    if let (Err(error), Err(_)) = (&music, &spotify) {
        return Err(error.clone());
    }
    let now = chrono::Utc::now().timestamp_millis();
    let mut sessions: Vec<_> = [
        ("com.apple.Music", "Apple Music", music),
        ("com.spotify.client", "Spotify", spotify),
    ]
    .into_iter()
    .filter_map(|(app, name, output)| parse_player(app, name, &output.ok()?, now))
    .collect();
    let playing = sessions
        .iter()
        .position(|session| session.state == PlaybackState::Playing);
    if let Some(session) = sessions.get_mut(playing.unwrap_or(0)) {
        session.current = true;
    }
    Ok(sessions)
}

pub async fn active_window() -> Result<Option<ActiveWindow>, String> {
    let script = format!(
        r#"tell application "System Events"
  set p to first application process whose frontmost is true
  set t to ""
  try
    set t to name of front window of p
  end try
  set text item delimiters to {FIELDS}
  return {{name of p, t}} as string
end tell"#
    );
    let output = run("osascript", &["-e", &script]).await?;
    Ok(output
        .split_once('\u{1f}')
        .map(|(process, title)| ActiveWindow {
            title: title.into(),
            process: process_key(process),
        }))
}

fn parse_battery(output: &str) -> Option<Battery> {
    let percent = output
        .split('%')
        .next()?
        .rsplit(['\t', ' '])
        .next()?
        .parse()
        .ok()?;
    Some(Battery {
        percent,
        charging: output.contains("'AC Power'"),
    })
}

/// Whether a program that hides what it plays plays at all. Not known here.
pub async fn is_playing(_: &'static str) -> Option<bool> {
    None
}

pub async fn battery() -> Option<Battery> {
    parse_battery(&run("pmset", &["-g", "batt"]).await.ok()?)
}

fn parse_idle(output: &str) -> Option<Duration> {
    let (_, rest) = output.split_once("\"HIDIdleTime\" = ")?;
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    digits.parse().ok().map(Duration::from_nanos)
}

pub async fn idle() -> Option<Duration> {
    parse_idle(&run("ioreg", &["-c", "IOHIDSystem", "-d", "4"]).await.ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tool_output() {
        let fields = [
            "Nights",
            "Frank Ocean",
            "Blonde",
            "",
            "playing",
            "1500",
            "307000",
            "",
            "",
        ];
        let session = parse_player("a", "A", &fields.join("\u{1f}"), 9).unwrap();
        assert_eq!(
            (session.position_ms, session.duration_ms),
            (Some(1500), Some(307_000))
        );
        assert_eq!(session.state, PlaybackState::Playing);
        assert!(parse_player("a", "A", "", 9).is_none());

        let output = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t87%; charging;";
        assert_eq!(
            parse_battery(output),
            Some(Battery {
                percent: 87.0,
                charging: true
            })
        );
        assert_eq!(parse_battery("Now drawing from 'AC Power'\n"), None);
        assert_eq!(
            parse_idle("  |   \"HIDIdleTime\" = 2000000000\n"),
            Some(Duration::from_secs(2))
        );
    }
}
