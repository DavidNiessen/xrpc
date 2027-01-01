//! Media over MPRIS, windows over X11 or the compositor's own tools.

use std::{collections::HashMap, path::Path, sync::LazyLock, time::Duration};

use serde_json::Value as Json;
use tokio::{process::Command, sync::OnceCell, time::timeout};
use x11rb::{
    connection::Connection as _,
    protocol::{
        screensaver::ConnectionExt as _,
        xproto::{AtomEnum, ConnectionExt as _, Window},
    },
    rust_connection::RustConnection,
};
use xrpc_core::engine::process_key;
use zbus::{Connection, OwnedVariant, Proxy, Variant, fdo::DBusProxy};

use super::{ActiveWindow, Battery, MediaSession, PlaybackState};

pub const MEDIA_LIFETIME: Duration = Duration::from_millis(800);
const PLAYER_PREFIX: &str = "org.mpris.MediaPlayer2.";
const CALL_TIMEOUT: Duration = Duration::from_secs(2);

async fn bus() -> Result<&'static Connection, String> {
    static BUS: OnceCell<Connection> = OnceCell::const_new();
    BUS.get_or_try_init(Connection::session)
        .await
        .map_err(|error| error.to_string())
}

type Metadata = HashMap<String, OwnedVariant>;

fn text(metadata: &Metadata, key: &str) -> String {
    fn read(value: &Variant<'_>) -> String {
        match value {
            Variant::Str(text) => text.to_string(),
            Variant::ObjectPath(path) => path.to_string(),
            Variant::Variant(inner) => read(inner),
            Variant::Array(items) => items.iter().map(read).collect::<Vec<_>>().join(", "),
            _ => String::new(),
        }
    }
    metadata
        .get(key)
        .map(|value| read(value))
        .unwrap_or_default()
}

/// Players disagree about the integer type of the length.
fn microseconds(value: &Variant<'_>) -> Option<i64> {
    match value {
        Variant::I64(n) => Some(*n),
        Variant::U64(n) => i64::try_from(*n).ok(),
        Variant::I32(n) => Some(i64::from(*n)),
        Variant::U32(n) => Some(i64::from(*n)),
        Variant::F64(n) => Some(*n as i64),
        Variant::Variant(inner) => microseconds(inner),
        _ => None,
    }
}

async fn read_player(connection: &Connection, name: &str) -> zbus::Result<MediaSession> {
    let path = "/org/mpris/MediaPlayer2";
    let player = Proxy::new(connection, name, path, "org.mpris.MediaPlayer2.Player").await?;
    let root = Proxy::new(connection, name, path, "org.mpris.MediaPlayer2").await?;
    let metadata: Metadata = player.get_property("Metadata").await?;
    let status: String = player.get_property("PlaybackStatus").await?;
    let position: Option<i64> = player.get_property("Position").await.ok();
    let id = name.strip_prefix(PLAYER_PREFIX).unwrap_or(name);
    let web = |key: &str| Some(text(&metadata, key)).filter(|url| url.starts_with("https://"));
    Ok(MediaSession {
        // Browsers and VLC append an instance number.
        app: id.split(".instance").next().unwrap_or(id).to_owned(),
        app_name: root
            .get_property("Identity")
            .await
            .unwrap_or_else(|_| id.to_owned()),
        title: text(&metadata, "xesam:title"),
        artist: text(&metadata, "xesam:artist"),
        album: text(&metadata, "xesam:album"),
        album_artist: text(&metadata, "xesam:albumArtist"),
        state: match status.as_str() {
            "Playing" => PlaybackState::Playing,
            "Paused" => PlaybackState::Paused,
            _ => PlaybackState::Stopped,
        },
        position_ms: position.map(|position| position / 1000),
        duration_ms: metadata
            .get("mpris:length")
            .and_then(|value| microseconds(value))
            .filter(|&length| length > 0)
            .map(|length| length / 1000),
        measured_at: chrono::Utc::now().timestamp_millis(),
        rate: player.get_property("Rate").await.unwrap_or(1.0),
        artwork_url: web("mpris:artUrl"),
        url: web("xesam:url"),
        current: false,
    })
}

pub async fn media() -> Result<Vec<MediaSession>, String> {
    let connection = bus().await?;
    let names = async {
        DBusProxy::new(connection)
            .await?
            .list_names()
            .await
            .map_err(Into::into)
    }
    .await
    .map_err(|error: zbus::Error| error.to_string())?;
    // playerctld repeats the player that was used last.
    let players = names
        .iter()
        .map(|name| name.as_str())
        .filter(|name| name.starts_with(PLAYER_PREFIX) && !name.ends_with(".playerctld"));
    let readings = futures::future::join_all(
        players.map(|name| timeout(CALL_TIMEOUT, read_player(connection, name))),
    )
    .await;
    let mut sessions: Vec<_> = readings.into_iter().flatten().flatten().collect();
    let playing = sessions
        .iter()
        .position(|session| session.state == PlaybackState::Playing);
    if let Some(session) = sessions.get_mut(playing.unwrap_or(0)) {
        session.current = true;
    }
    Ok(sessions)
}

fn process_of(pid: u32) -> Option<String> {
    let path = std::fs::read_link(format!("/proc/{pid}/exe")).ok()?;
    Some(process_key(&path.file_name()?.to_string_lossy()))
}

async fn json(program: &str, arguments: &[&str]) -> Result<Json, String> {
    let output = Command::new(program)
        .args(arguments)
        .kill_on_drop(true)
        .output();
    let output = timeout(CALL_TIMEOUT, output)
        .await
        .map_err(|_| format!("{program} did not answer"))?
        .map_err(|error| error.to_string())?;
    serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())
}

fn window_from_json(title: &Json, pid: &Json, class: &Json) -> ActiveWindow {
    let process = pid.as_u64().and_then(|pid| process_of(pid as u32));
    ActiveWindow {
        title: title.as_str().unwrap_or_default().into(),
        process: process.unwrap_or_else(|| process_key(class.as_str().unwrap_or_default())),
    }
}

fn focused_node(node: &Json) -> Option<&Json> {
    if node["focused"] == true {
        return Some(node);
    }
    ["nodes", "floating_nodes"]
        .iter()
        .filter_map(|key| node[*key].as_array())
        .flatten()
        .find_map(focused_node)
}

struct X11 {
    connection: RustConnection,
    root: Window,
    active_window: u32,
    window_pid: u32,
    window_name: u32,
    utf8: u32,
}

impl X11 {
    fn open() -> Option<Self> {
        let (connection, screen) = x11rb::connect(None).ok()?;
        let root = connection.setup().roots.get(screen)?.root;
        let atom = |name: &str| {
            Some(
                connection
                    .intern_atom(false, name.as_bytes())
                    .ok()?
                    .reply()
                    .ok()?
                    .atom,
            )
        };
        Some(Self {
            root,
            active_window: atom("_NET_ACTIVE_WINDOW")?,
            window_pid: atom("_NET_WM_PID")?,
            window_name: atom("_NET_WM_NAME")?,
            utf8: atom("UTF8_STRING")?,
            connection,
        })
    }

    fn number(&self, window: Window, property: u32, kind: AtomEnum) -> Option<u32> {
        let reply = self
            .connection
            .get_property(false, window, property, kind, 0, 1)
            .ok()?
            .reply()
            .ok()?;
        reply.value32()?.next()
    }

    fn active(&self) -> Option<ActiveWindow> {
        let window = self
            .number(self.root, self.active_window, AtomEnum::WINDOW)
            .filter(|&id| id != 0)?;
        let title = self
            .connection
            .get_property(false, window, self.window_name, self.utf8, 0, 1024)
            .ok()?
            .reply()
            .ok()?;
        let pid = self.number(window, self.window_pid, AtomEnum::CARDINAL)?;
        Some(ActiveWindow {
            title: String::from_utf8_lossy(&title.value).into_owned(),
            process: process_of(pid)?,
        })
    }
}

static X11: LazyLock<Option<X11>> = LazyLock::new(X11::open);

pub async fn active_window() -> Result<Option<ActiveWindow>, String> {
    let set = |key: &str| std::env::var_os(key).is_some();
    if set("HYPRLAND_INSTANCE_SIGNATURE") {
        let window = json("hyprctl", &["activewindow", "-j"]).await?;
        return Ok((!window["title"].is_null())
            .then(|| window_from_json(&window["title"], &window["pid"], &window["class"])));
    }
    if set("SWAYSOCK") {
        let tree = json("swaymsg", &["-t", "get_tree", "-r"]).await?;
        return Ok(focused_node(&tree)
            .filter(|node| !node["pid"].is_null())
            .map(|node| window_from_json(&node["name"], &node["pid"], &node["app_id"])));
    }
    tokio::task::spawn_blocking(|| match &*X11 {
        Some(x11) => Ok(x11.active()),
        None => Err("the desktop does not tell which window is active".to_owned()),
    })
    .await
    .map_err(|error| error.to_string())?
}

fn read_battery(root: &Path) -> Option<Battery> {
    std::fs::read_dir(root).ok()?.flatten().find_map(|entry| {
        let read = |name: &str| std::fs::read_to_string(entry.path().join(name)).ok();
        // Mice and headsets report a battery too, but with the scope "Device".
        let own = read("type")?.trim() == "Battery"
            && read("scope").is_none_or(|scope| scope.trim() != "Device");
        let percent = read("capacity")?.trim().parse().ok()?;
        let status = read("status").unwrap_or_default();
        own.then(|| Battery {
            percent,
            charging: status.trim() != "Discharging",
        })
    })
}

/// Whether a program that hides what it plays plays at all. Not known here.
pub async fn is_playing(_: &'static str) -> Option<bool> {
    None
}

pub async fn battery() -> Option<Battery> {
    read_battery(Path::new("/sys/class/power_supply"))
}

async fn idle_over_bus() -> Option<Duration> {
    let connection = bus().await.ok()?;
    let gnome = connection
        .call_method(
            Some("org.gnome.Mutter.IdleMonitor"),
            "/org/gnome/Mutter/IdleMonitor/Core",
            Some("org.gnome.Mutter.IdleMonitor"),
            "GetIdletime",
            &(),
        )
        .await;
    if let Ok(reply) = gnome {
        return reply
            .body()
            .deserialize::<u64>()
            .ok()
            .map(Duration::from_millis);
    }
    let kde = connection
        .call_method(
            Some("org.freedesktop.ScreenSaver"),
            "/ScreenSaver",
            Some("org.freedesktop.ScreenSaver"),
            "GetSessionIdleTime",
            &(),
        )
        .await
        .ok()?;
    kde.body()
        .deserialize::<u32>()
        .ok()
        .map(|ms| Duration::from_millis(u64::from(ms)))
}

pub async fn idle() -> Option<Duration> {
    if let Ok(Some(idle)) = timeout(CALL_TIMEOUT, idle_over_bus()).await {
        return Some(idle);
    }
    tokio::task::spawn_blocking(|| {
        let x11 = X11.as_ref()?;
        let info = x11
            .connection
            .screensaver_query_info(x11.root)
            .ok()?
            .reply()
            .ok()?;
        Some(Duration::from_millis(u64::from(info.ms_since_user_input)))
    })
    .await
    .ok()?
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn finds_the_focused_window_in_a_sway_tree() {
        let tree = json!({ "nodes": [
            { "focused": false, "floating_nodes": [{ "focused": true, "name": "x" }] },
        ] });
        assert_eq!(focused_node(&tree).unwrap()["name"], "x");
    }

    #[test]
    fn ignores_batteries_of_devices() {
        let root = tempfile::tempdir().unwrap();
        let add = |name: &str, files: &[(&str, &str)]| {
            let folder = root.path().join(name);
            std::fs::create_dir(&folder).unwrap();
            for (file, content) in files {
                std::fs::write(folder.join(file), content).unwrap();
            }
        };
        add(
            "mouse",
            &[
                ("type", "Battery\n"),
                ("scope", "Device\n"),
                ("capacity", "10\n"),
            ],
        );
        assert_eq!(read_battery(root.path()), None);
        add(
            "BAT0",
            &[
                ("type", "Battery\n"),
                ("capacity", "80\n"),
                ("status", "Discharging\n"),
            ],
        );
        assert_eq!(
            read_battery(root.path()),
            Some(Battery {
                percent: 80.0,
                charging: false
            })
        );
    }
}
