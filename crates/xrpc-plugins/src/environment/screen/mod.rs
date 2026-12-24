//! What a program shows in its window, read through the interface that the
//! system offers to screen readers. Nothing here can press, type or change
//! anything, and only programs in [`READABLE_APPS`] can be read.

mod common;
#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(not(any(target_os = "macos", windows)), path = "other.rs")]
mod platform;

use std::{
    collections::HashMap,
    sync::{
        Mutex, PoisonError,
        mpsc::{Receiver, RecvTimeoutError, SyncSender, TrySendError, sync_channel},
    },
    time::{Duration, Instant},
};

use serde::Serialize;
use tokio::sync::oneshot;

/// A program that plugins may ask to read. The list is closed on purpose: a
/// plugin that could name any program would sooner or later name a browser or a
/// password manager. `packages/schema/src/apps.ts` has the same list in words,
/// checked by testdata/apps.json.
#[derive(Debug, PartialEq, Eq)]
pub struct ReadableApp {
    /// What a manifest calls it.
    pub id: &'static str,
    /// As in [`xrpc_core::engine::process_key`].
    pub program: &'static str,
    /// Title of the windows that count. Dialogs and other windows are left alone.
    pub window: &'static str,
}

pub const READABLE_APPS: &[ReadableApp] = &[ReadableApp {
    id: "rekordbox",
    program: "rekordbox",
    window: "rekordbox",
}];

pub fn readable_app(id: &str) -> Option<&'static ReadableApp> {
    READABLE_APPS.iter().find(|app| app.id == id)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Text,
    Button,
    Slider,
    Image,
    Input,
    Choice,
    Other,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum ElementValue {
    Number(f64),
    Text(String),
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Element {
    /// Stands for this element until the program closes or replaces it.
    pub id: u64,
    pub role: Role,
    /// The text on it.
    pub name: String,
    pub value: Option<ElementValue>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    /// Only for buttons that stay pressed.
    pub checked: Option<bool>,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ScreenState {
    Ready,
    /// The program is not running or has no window.
    #[default]
    Closed,
    /// The user has not allowed it in the settings of the system.
    Denied,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Screen {
    pub state: ScreenState,
    /// In the order in which a screen reader would go through them.
    pub elements: Vec<Element>,
}

impl Screen {
    fn without_elements(state: ScreenState) -> Self {
        Self {
            state,
            elements: Vec::new(),
        }
    }
}

/// Elements in one refresh.
pub const MAX_REFRESH: usize = 100;
/// Going through a whole window keeps the program busy for a moment, so it is
/// not done more often than this. Refreshing known elements costs next to nothing.
const READ_INTERVAL: Duration = Duration::from_secs(10);
const REFRESH_INTERVAL: Duration = Duration::from_millis(200);
/// How long a program may take to answer.
const DEADLINE: Duration = Duration::from_secs(8);
/// Without questions for this long, the thread ends and lets go of everything.
const IDLE: Duration = Duration::from_secs(90);

/// One program as the system shows it. Lives on a thread of its own, because the
/// calls block and what they return is bound to that thread.
trait Source: Sized {
    fn open(app: &'static ReadableApp) -> Result<Self, String>;
    /// Everything in its windows. Gives out new ids.
    fn read(&mut self) -> Result<Screen, String>;
    /// Only these elements. Those that are gone are left out.
    fn refresh(&mut self, ids: &[u64]) -> Result<Screen, String>;
}

enum Question {
    Read,
    Refresh(Vec<u64>),
}

type Answer = Result<Screen, String>;
type Asked = (Question, oneshot::Sender<Answer>);

fn work<S: Source>(app: &'static ReadableApp, questions: &Receiver<Asked>) {
    let mut source = S::open(app);
    let mut known: Option<(Instant, Answer)> = None;
    let mut refreshed: Option<Instant> = None;
    loop {
        let (question, answer) = match questions.recv_timeout(IDLE) {
            Ok(asked) => asked,
            Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => return,
        };
        if answer.is_closed() {
            continue;
        }
        let result = match (&mut source, question) {
            (Err(error), _) => Err(error.clone()),
            (Ok(source), Question::Read) => match &known {
                Some((at, screen)) if at.elapsed() < READ_INTERVAL => screen.clone(),
                _ => {
                    let screen = source.read();
                    known = Some((Instant::now(), screen.clone()));
                    screen
                }
            },
            (Ok(source), Question::Refresh(ids)) => {
                if let Some(rest) =
                    refreshed.and_then(|at| REFRESH_INTERVAL.checked_sub(at.elapsed()))
                {
                    std::thread::sleep(rest);
                }
                let screen = source.refresh(&ids);
                refreshed = Some(Instant::now());
                screen
            }
        };
        let _ = answer.send(result);
    }
}

/// Asks the threads, one for each program.
#[derive(Debug, Default)]
pub struct ScreenReader {
    workers: Mutex<HashMap<&'static str, SyncSender<Asked>>>,
}

impl ScreenReader {
    pub async fn read(&self, app: &'static ReadableApp) -> Answer {
        self.ask::<platform::Window>(app, Question::Read).await
    }

    pub async fn refresh(&self, app: &'static ReadableApp, mut ids: Vec<u64>) -> Answer {
        ids.truncate(MAX_REFRESH);
        self.ask::<platform::Window>(app, Question::Refresh(ids))
            .await
    }

    async fn ask<S: Source + 'static>(
        &self,
        app: &'static ReadableApp,
        question: Question,
    ) -> Answer {
        let (sender, receiver) = oneshot::channel();
        self.send::<S>(app, (question, sender))?;
        match tokio::time::timeout(DEADLINE, receiver).await {
            Ok(Ok(answer)) => answer,
            Ok(Err(_)) => Err(format!("{} could not be read", app.id)),
            Err(_) => Err(format!("{} does not answer", app.id)),
        }
    }

    fn send<S: Source + 'static>(
        &self,
        app: &'static ReadableApp,
        asked: Asked,
    ) -> Result<(), String> {
        let mut workers = self.workers.lock().unwrap_or_else(PoisonError::into_inner);
        let asked = match workers.get(app.id) {
            Some(worker) => match worker.try_send(asked) {
                Ok(()) => return Ok(()),
                // A program that hangs must not pile up questions.
                Err(TrySendError::Full(_)) => return Err(format!("{} does not answer", app.id)),
                Err(TrySendError::Disconnected(asked)) => asked,
            },
            None => asked,
        };
        let (sender, questions) = sync_channel(4);
        std::thread::Builder::new()
            .name(format!("read {}", app.id))
            .spawn(move || work::<S>(app, &questions))
            .map_err(|error| error.to_string())?;
        let _ = sender.try_send(asked);
        workers.insert(app.id, sender);
        Ok(())
    }
}

/// Whether the system lets xrpc read other programs. With `ask`, the system shows
/// the user where to allow it, so that is only for a click.
pub fn screen_access(ask: bool) -> bool {
    platform::access(ask)
}

#[cfg(test)]
pub mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;

    #[test]
    fn matches_the_list_for_authors() {
        let shared: Vec<String> = serde_json::from_str(include_str!(
            "../../../../../packages/schema/testdata/apps.json"
        ))
        .unwrap();
        let own: Vec<_> = READABLE_APPS.iter().map(|app| app.id).collect();
        assert_eq!(own, shared);
    }

    pub fn element(id: u64, name: &str) -> Element {
        Element {
            id,
            role: Role::Text,
            name: name.into(),
            value: None,
            min: None,
            max: None,
            checked: None,
            x: 0,
            y: 0,
            width: 10,
            height: 10,
        }
    }

    static READS: AtomicU32 = AtomicU32::new(0);

    struct Counter;

    impl Source for Counter {
        fn open(_: &'static ReadableApp) -> Result<Self, String> {
            Ok(Self)
        }
        fn read(&mut self) -> Answer {
            let count = READS.fetch_add(1, Ordering::SeqCst) + 1;
            Ok(Screen {
                state: ScreenState::Ready,
                elements: vec![element(count.into(), "read")],
            })
        }
        fn refresh(&mut self, ids: &[u64]) -> Answer {
            Ok(Screen {
                state: ScreenState::Ready,
                elements: ids.iter().map(|id| element(*id, "refresh")).collect(),
            })
        }
    }

    #[tokio::test]
    async fn spares_the_program() {
        let reader = ScreenReader::default();
        let app = &READABLE_APPS[0];
        let first = reader.ask::<Counter>(app, Question::Read).await.unwrap();
        let second = reader.ask::<Counter>(app, Question::Read).await.unwrap();
        assert_eq!(first, second);
        assert_eq!(READS.load(Ordering::SeqCst), 1);

        let started = Instant::now();
        for _ in 0..3 {
            let refresh = Question::Refresh(vec![7]);
            let screen = reader.ask::<Counter>(app, refresh).await.unwrap();
            assert_eq!(screen.elements[0].id, 7);
        }
        assert!(started.elapsed() >= REFRESH_INTERVAL * 2);
    }

    struct Hanging;

    impl Source for Hanging {
        fn open(_: &'static ReadableApp) -> Result<Self, String> {
            Ok(Self)
        }
        fn read(&mut self) -> Answer {
            std::thread::sleep(Duration::from_secs(3600));
            unreachable!()
        }
        fn refresh(&mut self, _: &[u64]) -> Answer {
            unreachable!()
        }
    }

    #[tokio::test]
    async fn gives_up_on_a_program_that_hangs() {
        let reader = ScreenReader::default();
        let app = &READABLE_APPS[0];
        let asks = (0..8).map(|_| reader.ask::<Hanging>(app, Question::Read));
        let answers = futures::future::join_all(asks).await;
        assert!(
            answers
                .iter()
                .all(|answer| *answer == Err("rekordbox does not answer".into()))
        );
    }
}
