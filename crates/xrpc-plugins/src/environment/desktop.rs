use std::{
    collections::BTreeSet,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use futures::{FutureExt, future::BoxFuture};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System, UpdateKind};
use xrpc_core::engine::process_key;

use super::{
    ActiveWindow, Environment, MediaSession, PlaybackState, Reading, SystemInfo,
    cached::Cached,
    history::{self, HISTORY_APPS, History, HistoryApp, HistoryState},
    platform,
    screen::{ReadableApp, Screen, ScreenReader},
};

/// The real computer.
#[derive(Debug)]
pub struct DesktopEnvironment {
    system: Arc<Mutex<Option<System>>>,
    media: Cached<Vec<MediaSession>>,
    processes: Cached<BTreeSet<String>>,
    window: Cached<Option<ActiveWindow>>,
    info: Cached<SystemInfo>,
    screens: ScreenReader,
    /// One for each of `HISTORY_APPS`.
    histories: Vec<Cached<History>>,
}

impl Default for DesktopEnvironment {
    fn default() -> Self {
        Self {
            system: Arc::default(),
            media: Cached::new(platform::MEDIA_LIFETIME),
            processes: Cached::new(Duration::from_secs(4)),
            window: Cached::new(Duration::from_secs(1)),
            info: Cached::new(Duration::from_secs(1)),
            screens: ScreenReader::default(),
            histories: HISTORY_APPS
                .iter()
                .map(|_| Cached::new(Duration::from_secs(2)))
                .collect(),
        }
    }
}

/// Runs a blocking reading outside the async threads.
async fn blocking<T: Send + 'static>(
    read: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(read)
        .await
        .map_err(|error| error.to_string())?
}

impl DesktopEnvironment {
    async fn with_system<T: Send + 'static>(
        &self,
        read: impl FnOnce(&mut System) -> T + Send + 'static,
    ) -> Result<T, String> {
        let slot = Arc::clone(&self.system);
        blocking(move || {
            let mut slot = slot.lock().unwrap_or_else(PoisonError::into_inner);
            let system = match &mut *slot {
                Some(system) => system,
                empty => empty.insert(
                    System::new_with_specifics(RefreshKind::nothing())
                        .map_err(|error| error.to_string())?,
                ),
            };
            Ok(read(system))
        })
        .await
    }
}

impl Environment for DesktopEnvironment {
    fn media(&self) -> Reading<'_, Vec<MediaSession>> {
        self.media
            .get(async || {
                let mut sessions = platform::media().await?;
                sessions.retain(|session| !session.title.is_empty());
                sessions.sort_by_key(|session| {
                    (!session.current, session.state != PlaybackState::Playing)
                });
                Ok(sessions)
            })
            .boxed()
    }

    fn processes(&self) -> Reading<'_, BTreeSet<String>> {
        self.processes
            .get(async || {
                self.with_system(|system| {
                    let kind = ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet);
                    system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
                    system
                        .processes()
                        .values()
                        .map(|process| {
                            // Linux cuts process names to 15 characters, the path is complete.
                            let name = process.exe().and_then(|path| path.file_name());
                            process_key(&name.unwrap_or(process.name()).to_string_lossy())
                        })
                        .filter(|name| !name.is_empty())
                        .collect()
                })
                .await
            })
            .boxed()
    }

    fn active_window(&self) -> Reading<'_, Option<ActiveWindow>> {
        self.window
            .get(async || platform::active_window().await)
            .boxed()
    }

    fn system(&self) -> Reading<'_, SystemInfo> {
        self.info
            .get(async || {
                let mut info = self
                    .with_system(|system| {
                        if system.cpus().is_empty() {
                            // Load is a difference between two readings.
                            system.refresh_cpu_all();
                            std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
                        }
                        system.refresh_cpu_usage();
                        system.refresh_memory();
                        SystemInfo {
                            os: System::name().unwrap_or_default(),
                            os_version: System::os_version().unwrap_or_default(),
                            cpu_name: system
                                .cpus()
                                .first()
                                .map(|cpu| cpu.brand().trim().to_owned())
                                .unwrap_or_default(),
                            cpu_percent: f64::from(system.global_cpu_usage()),
                            memory_used: system.used_memory(),
                            memory_total: system.total_memory(),
                            uptime_seconds: System::uptime().unwrap_or_default(),
                            battery: None,
                        }
                    })
                    .await?;
                info.battery = platform::battery().await;
                Ok(info)
            })
            .boxed()
    }

    fn screen(&self, app: &'static ReadableApp) -> Reading<'_, Screen> {
        self.screens.read(app).boxed()
    }

    fn screen_elements(&self, app: &'static ReadableApp, ids: Vec<u64>) -> Reading<'_, Screen> {
        self.screens.refresh(app, ids).boxed()
    }

    fn history(&self, app: &'static HistoryApp) -> Reading<'_, History> {
        async move {
            // A library that nothing writes to has nothing new, and is left alone.
            if !self
                .processes()
                .await?
                .iter()
                .any(|name| app.is_program(name))
            {
                return Ok(History::without_plays(HistoryState::Closed));
            }
            let index = HISTORY_APPS
                .iter()
                .position(|listed| listed == app)
                .ok_or("not a program with a history")?;
            self.histories[index]
                .get(async || {
                    let mut history = blocking(move || history::read(app)).await?;
                    history.playing = platform::is_playing(app.session).await;
                    Ok(history)
                })
                .await
        }
        .boxed()
    }

    fn idle(&self) -> BoxFuture<'_, Option<Duration>> {
        platform::idle().boxed()
    }
}

#[cfg(test)]
mod tests {
    use super::{super::READABLE_APPS, *};

    #[tokio::test]
    async fn reads_this_computer() {
        let environment = DesktopEnvironment::default();
        let info = environment.system().await.unwrap();
        assert!(info.memory_total > 0 && info.memory_used > 0);
        assert!((0.0..=100.0).contains(&info.cpu_percent));
        assert!(!environment.processes().await.unwrap().is_empty());
        // These depend on a desktop session. They must answer or fail, not hang or panic.
        let _ = environment.media().await;
        let _ = environment.active_window().await;
        let _ = environment.idle().await;
        let _ = environment.screen(&READABLE_APPS[0]).await;
        let _ = environment.history(&HISTORY_APPS[0]).await;
    }
}
