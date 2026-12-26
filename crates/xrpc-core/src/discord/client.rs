use std::{collections::VecDeque, io, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::{
    sync::watch,
    time::{Instant, sleep, sleep_until, timeout},
};
use ts_rs::TS;

use super::{
    activity::activity_payload,
    transport::{Endpoints, Opcode, Stream, read_frame, write_frame},
};
use crate::render::RenderedPresence;

/// Discord accepts five updates in twenty seconds and silently drops the rest.
const BURST: usize = 5;
const WINDOW: Duration = Duration::from_secs(20);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const FIRST_RETRY: Duration = Duration::from_secs(1);
const LAST_RETRY: Duration = Duration::from_secs(15);
/// A connection that lasted this long resets the retry delay.
const STABLE: Duration = Duration::from_secs(30);
const INVALID_CLIENT_ID: i64 = 4000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DiscordUser {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "status", rename_all = "camelCase")]
#[ts(export)]
pub enum DiscordState {
    /// No application ID is set.
    #[default]
    Idle,
    /// Discord is not running or does not answer yet.
    Searching,
    Connected {
        user: DiscordUser,
        /// Discord's answer when it refused the last presence.
        problem: Option<String>,
    },
    /// Discord does not know the application ID.
    InvalidId,
}

#[derive(Debug, Clone, Default, PartialEq)]
struct Desired {
    client_id: String,
    presence: Option<RenderedPresence>,
}

/// Keeps one connection to Discord alive and shows the latest presence on it.
#[derive(Debug)]
pub struct DiscordClient {
    desired: watch::Sender<Desired>,
    state: watch::Receiver<DiscordState>,
}

enum End {
    /// The handle was dropped.
    Shutdown,
    /// Another application ID is wanted.
    Reconnect,
    InvalidId,
}

impl DiscordClient {
    /// Must be called inside a Tokio runtime.
    pub fn spawn(endpoints: Endpoints) -> Self {
        let (desired, desired_rx) = watch::channel(Desired::default());
        let (state_tx, state) = watch::channel(DiscordState::default());
        tokio::spawn(run(endpoints, desired_rx, state_tx));
        Self { desired, state }
    }

    pub fn set_client_id(&self, client_id: &str) {
        self.desired.send_if_modified(|desired| {
            let changed = desired.client_id != client_id;
            client_id.clone_into(&mut desired.client_id);
            changed
        });
    }

    /// Replaces the shown presence. `None` clears it.
    pub fn set_presence(&self, presence: Option<RenderedPresence>) {
        self.desired.send_if_modified(|desired| {
            let changed = desired.presence != presence;
            desired.presence = presence;
            changed
        });
    }

    pub fn state(&self) -> watch::Receiver<DiscordState> {
        self.state.clone()
    }
}

async fn run(
    endpoints: Endpoints,
    mut desired: watch::Receiver<Desired>,
    state: watch::Sender<DiscordState>,
) {
    let set = |next: DiscordState| {
        state.send_if_modified(|current| {
            let changed = *current != next;
            if changed {
                // Without the name of the user, since logs are passed on.
                match &next {
                    DiscordState::Idle => {}
                    DiscordState::Searching => tracing::info!("looking for Discord"),
                    DiscordState::InvalidId => tracing::warn!("Discord refused the application ID"),
                    DiscordState::Connected { problem: None, .. } => {
                        tracing::info!("connected to Discord");
                    }
                    DiscordState::Connected {
                        problem: Some(problem),
                        ..
                    } => tracing::warn!(problem, "Discord refused the presence"),
                }
            }
            *current = next;
            changed
        });
    };
    let mut retry = FIRST_RETRY;
    loop {
        let client_id = desired.borrow_and_update().client_id.clone();
        if client_id.is_empty() {
            set(DiscordState::Idle);
            if desired.changed().await.is_err() {
                return;
            }
            continue;
        }
        let started = Instant::now();
        let end = match endpoints.connect().await {
            Ok(stream) => session(stream, &client_id, &mut desired, &set).await,
            Err(error) => Err(error),
        };
        match end {
            Ok(End::Shutdown) => return,
            Ok(End::Reconnect) => {
                retry = FIRST_RETRY;
                continue;
            }
            Ok(End::InvalidId) => {
                set(DiscordState::InvalidId);
                let changed = desired
                    .wait_for(|desired| desired.client_id != client_id)
                    .await;
                if changed.is_err() {
                    return;
                }
                continue;
            }
            Err(error) => {
                tracing::debug!(%error, "no connection to Discord");
                set(DiscordState::Searching);
            }
        }
        if started.elapsed() > STABLE {
            retry = FIRST_RETRY;
        }
        tokio::select! {
            () = sleep(retry) => retry = (retry * 2).min(LAST_RETRY),
            changed = desired.wait_for(|desired| desired.client_id != client_id) => {
                if changed.is_err() {
                    return;
                }
            }
        }
    }
}

fn parse_user(ready: &Value) -> DiscordUser {
    let user = &ready["data"]["user"];
    let text = |key: &str| user[key].as_str().unwrap_or_default().to_owned();
    let (id, username) = (text("id"), text("username"));
    let avatar_url = user["avatar"]
        .as_str()
        .map(|hash| format!("https://cdn.discordapp.com/avatars/{id}/{hash}.png?size=128"));
    let display_name = user["global_name"]
        .as_str()
        .filter(|name| !name.is_empty())
        .unwrap_or(&username)
        .into();
    DiscordUser {
        id,
        username,
        display_name,
        avatar_url,
    }
}

async fn handshake(
    stream: &mut Box<dyn Stream>,
    client_id: &str,
) -> io::Result<Result<DiscordUser, End>> {
    write_frame(
        stream,
        Opcode::Handshake,
        &json!({ "v": 1, "client_id": client_id }),
    )
    .await?;
    loop {
        let (opcode, body) = read_frame(stream).await?;
        match opcode {
            Opcode::Close if body["code"].as_i64() == Some(INVALID_CLIENT_ID) => {
                return Ok(Err(End::InvalidId));
            }
            Opcode::Close => return Err(io::ErrorKind::ConnectionRefused.into()),
            Opcode::Frame if body["evt"] == "READY" => return Ok(Ok(parse_user(&body))),
            Opcode::Ping => write_frame(stream, Opcode::Pong, &body).await?,
            _ => {}
        }
    }
}

async fn session(
    mut stream: Box<dyn Stream>,
    client_id: &str,
    desired: &mut watch::Receiver<Desired>,
    set: &impl Fn(DiscordState),
) -> io::Result<End> {
    let user = match timeout(HANDSHAKE_TIMEOUT, handshake(&mut stream, client_id))
        .await
        .map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??
    {
        Ok(user) => user,
        Err(end) => return Ok(end),
    };
    set(DiscordState::Connected {
        user: user.clone(),
        problem: None,
    });

    // Reads run in their own task because a cancelled read would lose half a frame.
    let (mut reader, mut writer) = tokio::io::split(stream);
    let (frames_tx, mut frames) = tokio::sync::mpsc::channel(8);
    let reading = tokio::spawn(async move {
        loop {
            let frame = read_frame(&mut reader).await;
            let failed = frame.is_err();
            if frames_tx.send(frame).await.is_err() || failed {
                return;
            }
        }
    });
    let _stop_reading = AbortOnDrop(reading);

    let mut sent: Option<RenderedPresence> = None;
    let mut sends: VecDeque<Instant> = VecDeque::with_capacity(BURST);
    let mut nonce = 0u64;
    loop {
        let wanted = desired.borrow_and_update().clone();
        if wanted.client_id != client_id {
            return Ok(End::Reconnect);
        }
        let dirty = wanted.presence != sent;
        while sends.front().is_some_and(|at| at.elapsed() >= WINDOW) {
            sends.pop_front();
        }
        let blocked_until = (sends.len() >= BURST).then(|| sends[0] + WINDOW);
        if dirty && blocked_until.is_none() {
            nonce += 1;
            let command = json!({
                "cmd": "SET_ACTIVITY",
                "args": {
                    "pid": std::process::id(),
                    "activity": wanted.presence.as_ref().map(activity_payload),
                },
                "nonce": nonce.to_string(),
            });
            write_frame(&mut writer, Opcode::Frame, &command).await?;
            sends.push_back(Instant::now());
            sent = wanted.presence;
        }
        let wake = blocked_until.filter(|_| dirty);
        tokio::select! {
            changed = desired.changed() => {
                if changed.is_err() {
                    // Discord removes the presence when the connection closes.
                    return Ok(End::Shutdown);
                }
            }
            () = async { sleep_until(wake.unwrap_or_else(Instant::now)).await }, if wake.is_some() => {}
            frame = frames.recv() => {
                let (opcode, body) =
                    frame.unwrap_or_else(|| Err(io::ErrorKind::UnexpectedEof.into()))?;
                match opcode {
                    Opcode::Ping => write_frame(&mut writer, Opcode::Pong, &body).await?,
                    Opcode::Close => return Err(io::ErrorKind::ConnectionReset.into()),
                    Opcode::Frame if body["cmd"] == "SET_ACTIVITY" => {
                        let problem = (body["evt"] == "ERROR").then(|| {
                            body["data"]["message"].as_str().unwrap_or("Unknown error").to_owned()
                        });
                        set(DiscordState::Connected { user: user.clone(), problem });
                    }
                    _ => {}
                }
            }
        }
    }
}

struct AbortOnDrop(tokio::task::JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

#[cfg(all(test, unix))]
mod tests {
    use tokio::net::{UnixListener, UnixStream};

    use super::*;
    use crate::discord::transport::{read_frame, write_frame};

    struct FakeDiscord {
        _folder: tempfile::TempDir,
        listener: UnixListener,
        client: DiscordClient,
    }

    impl FakeDiscord {
        fn start() -> Self {
            let folder = tempfile::tempdir().unwrap();
            let path = folder.path().join("discord-ipc-3");
            let listener = UnixListener::bind(&path).unwrap();
            let missing = folder.path().join("discord-ipc-0");
            let client = DiscordClient::spawn(Endpoints(vec![missing, path]));
            Self {
                _folder: folder,
                listener,
                client,
            }
        }

        async fn accept(&self, expected_id: &str) -> UnixStream {
            let (mut stream, _) = self.listener.accept().await.unwrap();
            let (opcode, body) = read_frame(&mut stream).await.unwrap();
            assert_eq!(opcode, Opcode::Handshake);
            assert_eq!(body, json!({ "v": 1, "client_id": expected_id }));
            let ready = json!({
                "cmd": "DISPATCH", "evt": "READY",
                "data": { "user": { "id": "7", "username": "dev", "global_name": "Dev", "avatar": "abc" } },
            });
            write_frame(&mut stream, Opcode::Frame, &ready)
                .await
                .unwrap();
            stream
        }
    }

    fn presence(details: &str) -> RenderedPresence {
        RenderedPresence {
            details: Some(details.into()),
            ..Default::default()
        }
    }

    async fn next_details(stream: &mut UnixStream) -> Value {
        let (_, body) = read_frame(stream).await.unwrap();
        assert_eq!(body["cmd"], "SET_ACTIVITY");
        assert_eq!(body["args"]["pid"], std::process::id());
        body["args"]["activity"]["details"].clone()
    }

    #[tokio::test]
    async fn shows_the_presence_and_reports_the_user() {
        let discord = FakeDiscord::start();
        discord.client.set_presence(Some(presence("one")));
        discord.client.set_client_id("42");
        let mut stream = discord.accept("42").await;
        assert_eq!(next_details(&mut stream).await, "one");

        let mut state = discord.client.state();
        let connected = state
            .wait_for(|state| matches!(state, DiscordState::Connected { .. }))
            .await
            .unwrap()
            .clone();
        let DiscordState::Connected { user, problem } = connected else {
            unreachable!()
        };
        assert_eq!(user.display_name, "Dev");
        assert_eq!(problem, None);

        discord.client.set_presence(None);
        assert_eq!(next_details(&mut stream).await, Value::Null);
    }

    #[tokio::test]
    async fn reconnects_and_repeats_the_presence() {
        let discord = FakeDiscord::start();
        discord.client.set_client_id("42");
        discord.client.set_presence(Some(presence("one")));
        let mut stream = discord.accept("42").await;
        assert_eq!(next_details(&mut stream).await, "one");
        drop(stream);
        let mut stream = discord.accept("42").await;
        assert_eq!(next_details(&mut stream).await, "one");
    }

    /// Discord sometimes leaves a handshake without an answer, seen after a refused one.
    #[tokio::test(start_paused = true)]
    async fn tries_again_after_a_handshake_without_an_answer() {
        let discord = FakeDiscord::start();
        discord.client.set_client_id("42");
        discord.client.set_presence(Some(presence("one")));
        let (_silent, _) = discord.listener.accept().await.unwrap();
        let mut stream = discord.accept("42").await;
        assert_eq!(next_details(&mut stream).await, "one");
    }

    #[tokio::test]
    async fn switches_the_application() {
        let discord = FakeDiscord::start();
        discord.client.set_client_id("1");
        let _first = discord.accept("1").await;
        discord.client.set_client_id("2");
        discord.accept("2").await;
    }

    #[tokio::test]
    async fn stops_on_an_invalid_id_until_it_changes() {
        let discord = FakeDiscord::start();
        discord.client.set_client_id("1");
        let (mut stream, _) = discord.listener.accept().await.unwrap();
        read_frame(&mut stream).await.unwrap();
        let close = json!({ "code": 4000, "message": "Invalid Client ID" });
        write_frame(&mut stream, Opcode::Close, &close)
            .await
            .unwrap();
        let mut state = discord.client.state();
        state
            .wait_for(|state| *state == DiscordState::InvalidId)
            .await
            .unwrap();
        discord.client.set_client_id("2");
        discord.accept("2").await;
    }

    #[tokio::test]
    async fn answers_pings_and_reports_refusals() {
        let discord = FakeDiscord::start();
        discord.client.set_client_id("1");
        let mut stream = discord.accept("1").await;
        write_frame(&mut stream, Opcode::Ping, &json!({ "a": 1 }))
            .await
            .unwrap();
        assert_eq!(
            read_frame(&mut stream).await.unwrap(),
            (Opcode::Pong, json!({ "a": 1 }))
        );
        let error = json!({
            "cmd": "SET_ACTIVITY", "evt": "ERROR", "data": { "code": 4000, "message": "bad" },
        });
        write_frame(&mut stream, Opcode::Frame, &error)
            .await
            .unwrap();
        let mut state = discord.client.state();
        state
            .wait_for(|state| {
                matches!(state, DiscordState::Connected { problem: Some(text), .. } if text == "bad")
            })
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn coalesces_updates_beyond_the_rate_limit() {
        let discord = FakeDiscord::start();
        discord.client.set_client_id("1");
        let mut stream = discord.accept("1").await;
        for index in 0..BURST {
            discord
                .client
                .set_presence(Some(presence(&format!("n{index}"))));
            assert_eq!(next_details(&mut stream).await, format!("n{index}"));
        }
        discord.client.set_presence(Some(presence("skipped")));
        let early = timeout(Duration::from_millis(200), read_frame(&mut stream)).await;
        assert!(early.is_err(), "sent more than the limit");
        discord.client.set_presence(Some(presence("last")));
        tokio::time::pause();
        assert_eq!(next_details(&mut stream).await, "last");
    }
}
