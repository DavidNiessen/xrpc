use std::{
    collections::{BTreeMap, HashMap},
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard, PoisonError, Weak},
    time::Duration,
};

use notify::RecommendedWatcher;
use semver::Version;
use serde_json::Value;
use tokio::{
    runtime::Handle,
    sync::{Notify, broadcast, mpsc},
};
use xrpc_core::{
    PresenceTemplate,
    discord::{DiscordClient, Endpoints},
    engine::{Arbiter, Conditions},
};
use xrpc_plugins::{
    Environment, HttpClient, Package, Permissions, Plugin, PluginHost,
    marketplace::{MarketplaceError, SourceSpec},
    package::PackageError,
    runtime::{LogLevel, PluginEvent},
    storage::Storage,
};

use crate::{
    DEFAULT_CLIENT_ID,
    config::{Config, PluginSource, Presence, Settings, VERSION, presence_source},
    install::{Pending, Web},
    plugins::{self, Activity, Installed, full_settings, plugin_folder, store_settings},
    secrets::SecretStore,
    share::{Backup, SharedPresence},
    view::{LiveView, LogEntry, MarketplaceView, Snapshot, SourceState},
};

const PLUGIN_CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const FIRST_PLUGIN_CHECK: Duration = Duration::from_secs(30);

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0} no longer exists")]
    NotFound(String),
    #[error("{0}")]
    Invalid(String),
    #[error("could not save: {0}")]
    Save(#[from] std::io::Error),
    #[error(transparent)]
    Package(#[from] PackageError),
    #[error(transparent)]
    Marketplace(#[from] MarketplaceError),
}

#[derive(Debug, Clone)]
pub enum AppEvent {
    Snapshot(Box<Snapshot>),
    Live(Box<LiveView>),
    Log { plugin: String, entry: LogEntry },
}

pub struct AppOptions {
    /// Folder for settings and plugins.
    pub folder: PathBuf,
    /// With the id of the build, if this is not a release.
    pub version: Version,
    pub environment: Arc<dyn Environment>,
    pub secrets: Arc<dyn SecretStore>,
    pub endpoints: Endpoints,
}

impl AppOptions {
    /// What others see.
    pub(crate) fn release(&self) -> Version {
        Version {
            build: semver::BuildMetadata::EMPTY,
            ..self.version.clone()
        }
    }
}

pub(crate) struct State {
    pub config: Config,
    pub installed: BTreeMap<String, Installed>,
    pub live: LiveView,
    pub arbiter: Arbiter,
    /// Since when each presence of the user is active.
    pub active_since: BTreeMap<String, i64>,
    watchers: HashMap<String, RecommendedWatcher>,
    runs: u64,
}

pub(crate) struct Inner {
    /// Kept because the interface calls from threads that have none.
    runtime: Handle,
    pub options: AppOptions,
    pub state: Mutex<State>,
    pub discord: DiscordClient,
    pub web: Web,
    http: HttpClient,
    /// Wakes the engine.
    pub wake: Notify,
    pub events: broadcast::Sender<AppEvent>,
    pub pending: Mutex<HashMap<String, Pending>>,
    pub markets: tokio::sync::Mutex<Option<Vec<MarketplaceView>>>,
    changed_folders: mpsc::UnboundedSender<String>,
}

/// The running application. Cheap to clone.
#[derive(Clone)]
pub struct App {
    pub(crate) inner: Arc<Inner>,
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl App {
    /// Loads everything and starts the enabled plugins. Must be called inside a
    /// Tokio runtime. Everything else works from any thread.
    pub fn start(options: AppOptions) -> Result<Self, AppError> {
        Self::start_with(options, Web::Http)
    }

    pub(crate) fn start_with(
        options: AppOptions,
        web: impl FnOnce(HttpClient) -> Web,
    ) -> Result<Self, AppError> {
        let http = HttpClient::new(&format!("xrpc/{}", options.release()))
            .map_err(|error| AppError::Invalid(error.to_string()))?;
        let config_file = options.folder.join("config.json");
        let mut config = Config::load(&config_file);
        let loaded = config.clone();
        let mut installed = BTreeMap::new();
        for (id, entry) in &mut config.plugins {
            let folder = plugin_folder(&options.folder.join("plugins"), id, &entry.source);
            match Package::from_dir(&folder) {
                Ok(package) if package.manifest.id == *id => {
                    plugins::move_secrets(&package.manifest, entry, &*options.secrets);
                    let plugin = Installed::new(&package, &options.folder.join("data"));
                    installed.insert(id.clone(), plugin);
                }
                Ok(_) => tracing::warn!(id, "the folder holds another plugin"),
                Err(error) => tracing::warn!(id, %error, "could not load a plugin"),
            }
        }
        if config != loaded {
            config.save(&config_file)?;
        }
        let discord = DiscordClient::spawn(options.endpoints.clone());
        let (changed_folders, folders) = mpsc::unbounded_channel();
        let inner = Arc::new(Inner {
            runtime: Handle::current(),
            state: Mutex::new(State {
                config,
                installed,
                live: LiveView::default(),
                arbiter: Arbiter::default(),
                active_since: BTreeMap::new(),
                watchers: HashMap::new(),
                runs: 0,
            }),
            discord,
            web: web(http.clone()),
            http,
            wake: Notify::new(),
            events: broadcast::channel(256).0,
            pending: Mutex::default(),
            markets: tokio::sync::Mutex::new(None),
            changed_folders,
            options,
        });
        let app = Self { inner };
        {
            let mut state = lock(&app.inner.state);
            app.sync(&mut state);
        }
        tokio::spawn(crate::engine::run(Arc::downgrade(&app.inner)));
        tokio::spawn(reload_folders(Arc::downgrade(&app.inner), folders));
        tokio::spawn(check_plugins(Arc::downgrade(&app.inner)));
        Ok(app)
    }

    pub fn subscribe(&self) -> broadcast::Receiver<AppEvent> {
        self.inner.events.subscribe()
    }

    /// Changes the configuration, saves it and brings the plugins in line. If
    /// anything fails, nothing has changed.
    pub(crate) fn change<T>(
        &self,
        change: impl FnOnce(&mut State) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let mut state = lock(&self.inner.state);
        let before = state.config.clone();
        let result = change(&mut state).and_then(|value| {
            state.config.tidy();
            if state.config != before {
                state
                    .config
                    .save(&self.inner.options.folder.join("config.json"))?;
            }
            Ok(value)
        });
        if result.is_err() {
            state.config = before;
        }
        self.sync(&mut state);
        let snapshot = self.snapshot_of(&state);
        drop(state);
        let _ = self
            .inner
            .events
            .send(AppEvent::Snapshot(Box::new(snapshot)));
        self.inner.wake.notify_one();
        result
    }

    /// Starts, stops and configures plugins to match the configuration.
    fn sync(&self, state: &mut State) {
        let options = &self.inner.options;
        let id = state.config.settings.client_id.trim();
        self.inner
            .discord
            .set_client_id(if id.is_empty() { DEFAULT_CLIENT_ID } else { id });

        state
            .installed
            .retain(|id, _| state.config.plugins.contains_key(id));
        state
            .watchers
            .retain(|id, _| state.config.plugins.contains_key(id));
        for (id, entry) in &state.config.plugins {
            let Some(plugin) = state.installed.get_mut(id) else {
                continue;
            };
            if let PluginSource::Folder { path } = &entry.source
                && !state.watchers.contains_key(id)
                && let Some(watcher) = watch(path, id, self.inner.changed_folders.clone())
            {
                state.watchers.insert(id.clone(), watcher);
            }
            if !entry.enabled {
                plugin.running = None;
                plugin.activity = Activity::Idle(SourceState::Off);
                continue;
            }
            let settings = full_settings(&plugin.manifest, entry, &*options.secrets);
            if let Some(running) = &plugin.running {
                running.configure(&entry.granted, settings);
                continue;
            }
            state.runs += 1;
            plugin.run = state.runs;
            plugin.activity = Activity::Idle(SourceState::Starting);
            let host = PluginHost {
                runtime: self.inner.runtime.clone(),
                http: self.inner.http.clone(),
                environment: Arc::clone(&options.environment),
                storage: Arc::clone(&plugin.storage),
                app_version: options.release().to_string(),
            };
            let (app, run, id) = (Arc::downgrade(&self.inner), state.runs, id.clone());
            plugin.running = Some(Plugin::start(
                plugin.manifest.clone(),
                plugin.code.clone(),
                host,
                &entry.granted,
                settings,
                move |event| forward(&app, &id, run, event),
            ));
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        self.snapshot_of(&lock(&self.inner.state))
    }

    fn snapshot_of(&self, state: &State) -> Snapshot {
        let config = &state.config;
        let secrets = &*self.inner.options.secrets;
        Snapshot {
            version: self.inner.options.version.clone(),
            settings: config.settings.clone(),
            theme: config.theme.clone(),
            presences: config.presences.clone(),
            plugins: config
                .plugins
                .iter()
                .map(|(id, entry)| plugins::view(id, entry, state.installed.get(id), secrets))
                .collect(),
            order: config.order.clone(),
            pinned: config.pinned.clone(),
            paused: config.paused,
            marketplaces: config.marketplaces.clone(),
            secrets_protected: secrets.protected(),
        }
    }

    pub fn live(&self) -> LiveView {
        lock(&self.inner.state).live.clone()
    }

    pub fn log(&self, plugin: &str) -> Vec<LogEntry> {
        let state = lock(&self.inner.state);
        state
            .installed
            .get(plugin)
            .map(|plugin| plugin.log.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn set_settings(&self, settings: Settings) -> Result<(), AppError> {
        let id = settings.client_id.trim();
        if !id.is_empty() && !(id.len() <= 22 && id.bytes().all(|b| b.is_ascii_digit())) {
            return Err(AppError::Invalid(
                "An application ID consists of digits only".into(),
            ));
        }
        self.change(|state| {
            state.config.settings = settings;
            Ok(())
        })
    }

    pub fn set_theme(&self, theme: Value) -> Result<(), AppError> {
        self.change(|state| {
            state.config.theme = theme;
            Ok(())
        })
    }

    pub fn set_paused(&self, paused: bool) -> Result<(), AppError> {
        self.change(|state| {
            state.config.paused = paused;
            Ok(())
        })
    }

    pub fn set_pinned(&self, source: Option<String>) -> Result<(), AppError> {
        self.change(|state| {
            state.config.pinned = source;
            Ok(())
        })
    }

    pub fn set_order(&self, order: Vec<String>) -> Result<(), AppError> {
        self.change(|state| {
            state.config.order = order;
            Ok(())
        })
    }

    pub fn set_enabled(&self, source: &str, enabled: bool) -> Result<(), AppError> {
        self.change(|state| {
            let not_found = || AppError::NotFound(source.into());
            if let Some(id) = source.strip_prefix("presence:") {
                let presence = state
                    .config
                    .presences
                    .iter_mut()
                    .find(|presence| presence.id == id);
                presence.ok_or_else(not_found)?.enabled = enabled;
            } else {
                let id = source.strip_prefix("plugin:").unwrap_or_default();
                state
                    .config
                    .plugins
                    .get_mut(id)
                    .ok_or_else(not_found)?
                    .enabled = enabled;
            }
            Ok(())
        })
    }

    /// Adds the presence, or replaces the one with the same id. Returns the id.
    pub fn save_presence(&self, mut presence: Presence) -> Result<String, AppError> {
        presence.name = presence.name.trim().chars().take(60).collect();
        if presence.name.is_empty() {
            presence.name = "Untitled".into();
        }
        self.change(|state| {
            let presences = &mut state.config.presences;
            if let Some(existing) = presences
                .iter_mut()
                .find(|existing| existing.id == presence.id)
            {
                *existing = presence.clone();
            } else {
                presence.id = uuid::Uuid::new_v4().to_string();
                state.config.order.insert(0, presence_source(&presence.id));
                presences.push(presence.clone());
            }
            Ok(presence.id)
        })
    }

    pub fn delete_presence(&self, id: &str) -> Result<(), AppError> {
        self.change(|state| {
            state.config.presences.retain(|presence| presence.id != id);
            Ok(())
        })
    }

    fn change_plugin(
        &self,
        id: &str,
        change: impl FnOnce(&mut crate::config::PluginEntry, &Installed) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        self.change(|state| {
            let not_found = || AppError::NotFound(id.into());
            let entry = state.config.plugins.get_mut(id).ok_or_else(not_found)?;
            change(entry, state.installed.get(id).ok_or_else(not_found)?)
        })
    }

    /// Secrets that are left out keep their value, empty ones are removed.
    pub fn set_plugin_settings(
        &self,
        id: &str,
        values: BTreeMap<String, Value>,
    ) -> Result<(), AppError> {
        self.change_plugin(id, |entry, plugin| {
            store_settings(
                &plugin.manifest,
                entry,
                values,
                &*self.inner.options.secrets,
            )
            .map_err(AppError::Invalid)
        })
    }

    /// Fields that are missing in the template follow the plugin.
    pub fn set_plugin_template(
        &self,
        id: &str,
        template: PresenceTemplate,
    ) -> Result<(), AppError> {
        self.change_plugin(id, |entry, _| {
            entry.template = template;
            Ok(())
        })
    }

    pub fn set_plugin_conditions(&self, id: &str, conditions: Conditions) -> Result<(), AppError> {
        self.change_plugin(id, |entry, _| {
            entry.conditions = conditions;
            Ok(())
        })
    }

    pub fn set_plugin_permissions(&self, id: &str, granted: Permissions) -> Result<(), AppError> {
        self.change_plugin(id, |entry, plugin| {
            entry.granted = plugin.manifest.permissions.intersect(&granted);
            Ok(())
        })
    }

    pub fn refresh_plugin(&self, id: &str) {
        if let Some(plugin) = lock(&self.inner.state).installed.get(id)
            && let Some(running) = &plugin.running
        {
            running.refresh();
        }
    }

    pub fn plugin_action(&self, id: &str, key: &str) {
        if let Some(plugin) = lock(&self.inner.state).installed.get(id)
            && let Some(running) = &plugin.running
        {
            running.action(key);
        }
    }

    pub fn uninstall_plugin(&self, id: &str) -> Result<(), AppError> {
        let removed = self.change(|state| {
            let entry = state
                .config
                .plugins
                .remove(id)
                .ok_or_else(|| AppError::NotFound(id.into()))?;
            plugins::forget_secrets(id, &entry, &*self.inner.options.secrets);
            match state.installed.remove(id) {
                Some(plugin) => plugin.storage.erase()?,
                None => {
                    let data = self.inner.options.folder.join("data");
                    Storage::open(plugins::data_file(&data, id)).erase()?;
                }
            }
            Ok(entry)
        })?;
        let folder = &self.inner.options.folder;
        // A development folder belongs to the user.
        if !matches!(removed.source, PluginSource::Folder { .. }) {
            let files = folder.join("plugins").join(id);
            if files.exists() {
                std::fs::remove_dir_all(files)?;
            }
        }
        Ok(())
    }

    pub fn export_backup(&self) -> String {
        let backup = Backup::new(&lock(&self.inner.state).config);
        serde_json::to_string_pretty(&backup).unwrap_or_default()
    }

    /// Replaces all settings. Plugins that are not installed here keep their
    /// settings and wait for the user to install them.
    pub fn import_backup(&self, text: &str) -> Result<(), AppError> {
        let backup: Backup = serde_json::from_str(text)
            .map_err(|_| AppError::Invalid("This file is not a backup of xrpc".into()))?;
        check_version(backup.version)?;
        if let Some(id) = backup
            .config
            .plugins
            .keys()
            .find(|id| !xrpc_plugins::manifest::is_plugin_id(id))
        {
            return Err(AppError::Invalid(format!(
                "The backup is damaged at \"{id}\""
            )));
        }
        self.change(|state| {
            let mut config = backup.config;
            config.settings.onboarded = true;
            // Only the user points to a folder, never a file.
            config
                .plugins
                .retain(|_, entry| !matches!(entry.source, PluginSource::Folder { .. }));
            for (id, entry) in &mut config.plugins {
                // What was approved elsewhere does not count here.
                let Some(here) = state.config.plugins.get(id) else {
                    entry.granted = Permissions::default();
                    entry.secrets.clear();
                    continue;
                };
                entry.source = here.source.clone();
                entry.granted = here.granted.clone();
                entry.secrets = here.secrets.clone();
                let Some(plugin) = state.installed.get(id) else {
                    // Without its manifest, nobody knows what each setting does.
                    entry.settings = here.settings.clone();
                    continue;
                };
                // The file must not send the keys that are saved here to another server.
                for setting in plugin.manifest.address_settings() {
                    match here.settings.get(&setting.key) {
                        Some(value) => entry.settings.insert(setting.key.clone(), value.clone()),
                        None => entry.settings.remove(&setting.key),
                    };
                }
                for setting in &plugin.manifest.settings {
                    if setting.is_secret() {
                        entry.settings.remove(&setting.key);
                    }
                }
            }
            for (id, here) in &state.config.plugins {
                config
                    .plugins
                    .entry(id.clone())
                    .or_insert_with(|| here.clone());
            }
            state.config = config;
            Ok(())
        })
    }

    pub fn export_presence(&self, id: &str) -> Result<SharedPresence, AppError> {
        let state = lock(&self.inner.state);
        let presence = state
            .config
            .presences
            .iter()
            .find(|presence| presence.id == id);
        let presence = presence.ok_or_else(|| AppError::NotFound(id.into()))?;
        Ok(SharedPresence {
            version: VERSION,
            name: presence.name.clone(),
            template: presence.template.clone(),
            conditions: presence.conditions.clone(),
        })
    }

    /// Adds the presence turned off, so that nothing appears by surprise.
    pub fn import_presence(&self, text: &str) -> Result<String, AppError> {
        let shared: SharedPresence = serde_json::from_str(text)
            .map_err(|_| AppError::Invalid("This file is not a presence of xrpc".into()))?;
        check_version(shared.version)?;
        self.save_presence(Presence {
            id: String::new(),
            name: shared.name,
            enabled: false,
            template: shared.template,
            conditions: shared.conditions,
        })
    }

    /// Names for the list of programs in conditions.
    pub async fn running_programs(&self) -> Vec<String> {
        let programs = self.inner.options.environment.processes().await;
        programs.unwrap_or_default().into_iter().collect()
    }

    pub fn add_marketplace_source(&self, source: &SourceSpec) -> Result<(), AppError> {
        let source = source.to_string();
        self.change(|state| {
            if !state.config.marketplaces.contains(&source) {
                state.config.marketplaces.push(source);
            }
            Ok(())
        })
    }

    pub async fn remove_marketplace(&self, source: &str) -> Result<(), AppError> {
        self.change(|state| {
            state
                .config
                .marketplaces
                .retain(|existing| existing != source);
            Ok(())
        })?;
        if let Some(markets) = &mut *self.inner.markets.lock().await {
            markets.retain(|market| market.official || market.source != source);
        }
        Ok(())
    }

    /// Reads a development folder again.
    fn reload_folder(&self, id: &str) {
        let state = lock(&self.inner.state);
        let Some(PluginSource::Folder { path }) = state
            .config
            .plugins
            .get(id)
            .map(|entry| entry.source.clone())
        else {
            return;
        };
        drop(state);
        let package = Package::from_dir(&path).and_then(|package| {
            if package.manifest.id == id {
                return Ok(package);
            }
            Err(PackageError::Missing(id.to_owned()))
        });
        let result = self.change(|state| {
            let Some(plugin) = state.installed.get_mut(id) else {
                return Ok(None);
            };
            Ok(Some(match package {
                Ok(package) => {
                    let mut fresh =
                        Installed::new(&package, &self.inner.options.folder.join("data"));
                    fresh.log = std::mem::take(&mut plugin.log);
                    fresh.storage = Arc::clone(&plugin.storage);
                    if let Some(entry) = state.config.plugins.get_mut(id) {
                        let secrets = &*self.inner.options.secrets;
                        plugins::move_secrets(&fresh.manifest, entry, secrets);
                    }
                    *plugin = fresh;
                    plugin.add_log(LogLevel::Info, "Reloaded".into())
                }
                Err(error) => plugin.add_log(LogLevel::Error, format!("Could not reload: {error}")),
            }))
        });
        match result {
            Ok(Some(entry)) => {
                let _ = self.inner.events.send(AppEvent::Log {
                    plugin: id.into(),
                    entry,
                });
            }
            Ok(None) => {}
            Err(error) => tracing::warn!(%error, "could not reload a plugin"),
        }
    }
}

fn check_version(version: u32) -> Result<(), AppError> {
    if version == VERSION {
        return Ok(());
    }
    Err(AppError::Invalid(
        "This file comes from a newer version of xrpc".into(),
    ))
}

/// Hands an event of a plugin to the state, unless the plugin was restarted since.
fn forward(app: &Weak<Inner>, id: &str, run: u64, event: PluginEvent) {
    let Some(inner) = app.upgrade() else { return };
    let mut state = lock(&inner.state);
    let Some(plugin) = state.installed.get_mut(id) else {
        return;
    };
    if plugin.run != run || plugin.running.is_none() {
        return;
    }
    let entry = plugin.apply(event);
    drop(state);
    if let Some(entry) = entry {
        let _ = inner.events.send(AppEvent::Log {
            plugin: id.into(),
            entry,
        });
    }
    inner.wake.notify_one();
}

fn watch(
    path: &std::path::Path,
    id: &str,
    changed: mpsc::UnboundedSender<String>,
) -> Option<RecommendedWatcher> {
    use notify::Watcher;
    let id = id.to_owned();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if event.is_ok_and(|event| !event.kind.is_access()) {
            let _ = changed.send(id.clone());
        }
    })
    .ok()?;
    // The folder itself is replaced by some build tools, so its parent is watched too.
    if let Some(parent) = path.parent() {
        let _ = watcher.watch(parent, notify::RecursiveMode::NonRecursive);
    }
    watcher
        .watch(path, notify::RecursiveMode::NonRecursive)
        .ok()?;
    Some(watcher)
}

async fn reload_folders(app: Weak<Inner>, mut changed: mpsc::UnboundedReceiver<String>) {
    while let Some(id) = changed.recv().await {
        // Builds write several files, one after the other.
        tokio::time::sleep(Duration::from_millis(300)).await;
        let mut ids = std::collections::BTreeSet::from([id]);
        while let Ok(id) = changed.try_recv() {
            ids.insert(id);
        }
        let Some(inner) = app.upgrade() else { return };
        let app = App { inner };
        for id in ids {
            // The watcher may hold on to a folder that was deleted, so it starts anew.
            lock(&app.inner.state).watchers.remove(&id);
            app.reload_folder(&id);
        }
    }
}

async fn check_plugins(app: Weak<Inner>) {
    tokio::time::sleep(FIRST_PLUGIN_CHECK).await;
    loop {
        let Some(inner) = app.upgrade() else { return };
        let app = App { inner };
        if lock(&app.inner.state).config.settings.check_updates {
            app.check_plugin_updates().await;
        }
        drop(app);
        tokio::time::sleep(PLUGIN_CHECK_INTERVAL).await;
    }
}
