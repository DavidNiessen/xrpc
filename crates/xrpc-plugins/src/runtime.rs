//! Runs one plugin in its own JavaScript engine.
//!
//! The script sees a single native function. `bootstrap.js` turns it into the
//! `ctx` object, and every call through it is checked here against the granted
//! permissions, so reaching the native function directly gains nothing.

use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

use rquickjs::{
    AsyncContext, AsyncRuntime, CatchResultExt, Function, JsLifetime, Module, Promise,
    Value as JsValue,
    prelude::{Async, Func},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::{
    sync::{mpsc, watch},
    time::{sleep, timeout},
};
use xrpc_core::{PresenceTemplate, Variables, engine::process_key};

use crate::{
    environment::{Environment, history_app, readable_app},
    http::{AllowedHosts, HttpClient, HttpError, HttpRequest},
    manifest::{Manifest, Permissions, ProcessAccess},
    storage::Storage,
};

const MEMORY_LIMIT: usize = 64 * 1024 * 1024;
const STACK_LIMIT: usize = 512 * 1024;
/// Longest stretch of script without waiting for the host.
const SCRIPT_LIMIT: Duration = Duration::from_secs(2);
const CALL_LIMIT: Duration = Duration::from_secs(30);
const REQUESTS_PER_MINUTE: usize = 60;
const MAX_FAILURES: u32 = 5;
const MAX_RETRY: Duration = Duration::from_secs(120);
const MAX_VARIABLES: usize = 100;
const MAX_TEXT: usize = 2000;
const MAX_LOG: usize = 2000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

#[derive(Debug, Clone, PartialEq)]
pub enum PluginEvent {
    /// New data to show.
    Active {
        variables: Variables,
        presence: Box<PresenceTemplate>,
    },
    /// The plugin has nothing to show right now.
    Inactive,
    /// Required settings are empty. The plugin waits until that changes.
    NeedsSettings(Vec<String>),
    Log {
        level: LogLevel,
        message: String,
    },
    /// An update failed and will be tried again.
    Failed(String),
    /// The plugin failed too often and was stopped.
    Stopped(String),
}

/// What the host lends to a plugin.
#[derive(Clone)]
pub struct PluginHost {
    /// Plugins run here, no matter which thread starts them.
    pub runtime: tokio::runtime::Handle,
    pub http: HttpClient,
    pub environment: Arc<dyn Environment>,
    pub storage: Arc<Storage>,
    pub app_version: String,
}

#[derive(Debug, Clone, PartialEq)]
struct Config {
    permissions: Permissions,
    settings: BTreeMap<String, Value>,
    /// Counts manual refreshes.
    refresh: u64,
}

/// Why an update gave nothing.
#[derive(Debug, PartialEq)]
enum Failure {
    /// Expected to go away by itself, for example while the network is down.
    Temporary(String),
    Permanent(String),
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self::Permanent(message)
    }
}

/// Handle of a running plugin. Dropping it stops the plugin.
#[derive(Debug)]
pub struct Plugin {
    config: watch::Sender<Config>,
    actions: mpsc::Sender<String>,
}

impl Plugin {
    pub fn start(
        manifest: Manifest,
        code: Vec<u8>,
        host: PluginHost,
        granted: &Permissions,
        settings: BTreeMap<String, Value>,
        events: impl Fn(PluginEvent) + Send + Sync + 'static,
    ) -> Self {
        let permissions = manifest.permissions.intersect(granted);
        let (config, receiver) = watch::channel(Config {
            permissions,
            settings,
            refresh: 0,
        });
        let events: Arc<dyn Fn(PluginEvent) + Send + Sync> = Arc::new(events);
        let (actions, action) = mpsc::channel(4);
        let runtime = host.runtime.clone();
        runtime.spawn(run(manifest, code, host, receiver, action, events));
        Self { config, actions }
    }

    /// Takes effect with an immediate update.
    pub fn configure(&self, granted: &Permissions, settings: BTreeMap<String, Value>) {
        self.config.send_if_modified(|config| {
            let permissions = granted.clone();
            let changed = config.settings != settings || config.permissions != permissions;
            config.settings = settings;
            config.permissions = permissions;
            changed
        });
    }

    /// Presses one of the buttons in the manifest. Extra presses are dropped
    /// while the plugin is still busy with earlier ones.
    pub fn action(&self, key: &str) {
        let _ = self.actions.try_send(key.to_owned());
    }

    pub fn refresh(&self) {
        self.config.send_modify(|config| config.refresh += 1);
    }
}

type Events = Arc<dyn Fn(PluginEvent) + Send + Sync>;

async fn run(
    manifest: Manifest,
    code: Vec<u8>,
    host: PluginHost,
    mut config: watch::Receiver<Config>,
    mut actions: mpsc::Receiver<String>,
    events: Events,
) {
    let mut machine: Option<Machine> = None;
    let mut failures = 0u32;
    let mut outages = 0u32;
    let mut pressed: Option<String> = None;
    loop {
        let mut current = config.borrow_and_update().clone();
        current.permissions = manifest.permissions.intersect(&current.permissions);
        let missing = manifest.missing_settings(&current.settings);
        if !missing.is_empty() {
            events(PluginEvent::NeedsSettings(missing));
            if config.changed().await.is_err() {
                break;
            }
            continue;
        }

        let outcome = tokio::select! {
            outcome = update(&mut machine, &manifest, &code, &host, &events, &current, pressed.take()) => outcome,
            // Dropping the handle ends even an update that is still waiting.
            () = closed(&config) => break,
        };
        let interval = Duration::from_secs(manifest.interval.into());
        let wait = match outcome {
            Ok(update) => {
                (failures, outages) = (0, 0);
                let Update {
                    variables,
                    presence,
                    next_update,
                } = update.unwrap_or_default();
                events(match variables {
                    Some(variables) => PluginEvent::Active {
                        variables,
                        presence: Box::new(presence),
                    },
                    None => PluginEvent::Inactive,
                });
                next_update.map_or(interval, |ms| {
                    Duration::from_millis(ms.clamp(1000.0, 86_400_000.0) as u64)
                })
            }
            Err(Failure::Temporary(message)) => {
                outages += 1;
                events(PluginEvent::Failed(message));
                (interval * 2u32.pow(outages.min(6)))
                    .min(MAX_RETRY)
                    .max(interval)
            }
            Err(Failure::Permanent(message)) => {
                // The engine may be in the middle of something, so it starts afresh.
                machine = None;
                failures += 1;
                if failures >= MAX_FAILURES {
                    events(PluginEvent::Stopped(message));
                    // Changing a setting or refreshing gives it another chance.
                    if config.changed().await.is_err() {
                        break;
                    }
                    failures = 0;
                    continue;
                }
                events(PluginEvent::Failed(message));
                (interval * 2u32.pow(failures)).min(MAX_RETRY)
            }
        };

        tokio::select! {
            () = sleep(wait) => {}
            changed = config.changed() => {
                if changed.is_err() {
                    break;
                }
            }
            action = actions.recv() => pressed = action,
            () = media_change(&*host.environment), if current.permissions.media && failures == 0 => {}
        }
    }
    if let Some(machine) = machine {
        let settings = config.borrow().settings.clone();
        let _ = timeout(
            Duration::from_secs(3),
            machine.call("deactivate", &settings, None),
        )
        .await;
    }
}

async fn closed(config: &watch::Receiver<Config>) {
    let mut config = config.clone();
    while config.changed().await.is_ok() {}
}

/// Resolves once the user starts, stops or changes what is playing.
async fn media_change(environment: &dyn Environment) {
    let read = async || {
        let sessions = environment.media().await.unwrap_or_default();
        sessions
            .iter()
            .map(crate::MediaSession::fingerprint)
            .collect::<Vec<_>>()
    };
    let before = read().await;
    loop {
        sleep(Duration::from_secs(1)).await;
        if read().await != before {
            return;
        }
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Update {
    /// Missing while the plugin has nothing to show.
    #[serde(default)]
    variables: Option<Variables>,
    #[serde(default)]
    presence: PresenceTemplate,
    #[serde(default)]
    next_update: Option<f64>,
}

/// What the function of `bootstrap.js` returns.
#[derive(Default, Deserialize)]
#[serde(default)]
struct Answer {
    ok: Value,
    temporary: Option<String>,
}

async fn update(
    machine: &mut Option<Machine>,
    manifest: &Manifest,
    code: &[u8],
    host: &PluginHost,
    events: &Events,
    config: &Config,
    action: Option<String>,
) -> Result<Option<Update>, Failure> {
    let engine = |error: rquickjs::Error| format!("could not start: {error}");
    if machine.is_none() {
        let fresh = Machine::new(host.clone(), Arc::clone(events))
            .await
            .map_err(engine)?;
        fresh.grant(config);
        fresh.load(manifest, code).await?;
        fresh.call("activate", &config.settings, None).await?;
        *machine = Some(fresh);
    }
    let Some(machine) = machine else {
        return Ok(None);
    };
    machine.grant(config);
    if let Some(action) = action.filter(|key| manifest.actions.iter().any(|a| a.key == *key)) {
        machine
            .call("action", &config.settings, Some(action))
            .await?;
    }
    let result = machine.call("update", &config.settings, None).await?;
    let mut update: Option<Update> = serde_json::from_value(result)
        .map_err(|error| format!("update() returned something unexpected: {error}"))?;
    if let Some(variables) = update.as_mut().and_then(|update| update.variables.as_mut()) {
        if variables.len() > MAX_VARIABLES {
            return Err(format!("update() returned more than {MAX_VARIABLES} variables").into());
        }
        for value in variables.values_mut() {
            if let xrpc_core::Value::Text(text) = value {
                *text = xrpc_core::template::truncate(text, MAX_TEXT);
            }
        }
    }
    Ok(update)
}

/// Ends a script that keeps the engine busy.
struct Watchdog {
    epoch: Instant,
    /// Milliseconds since `epoch` at which the script last got control.
    resumed: AtomicU64,
    /// When the whole call has to be over. Without this, a script could go on
    /// for ever with calls to the host that are answered at once.
    deadline: AtomicU64,
}

impl Watchdog {
    fn elapsed(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }

    fn start(&self) {
        let limit = (CALL_LIMIT + Duration::from_secs(1)).as_millis() as u64;
        self.deadline
            .store(self.elapsed() + limit, Ordering::Relaxed);
        self.resume();
    }

    fn resume(&self) {
        self.resumed.store(self.elapsed(), Ordering::Relaxed);
    }

    fn expired(&self) -> bool {
        let now = self.elapsed();
        now > self.deadline.load(Ordering::Relaxed)
            || now - self.resumed.load(Ordering::Relaxed) > SCRIPT_LIMIT.as_millis() as u64
    }
}

struct Services {
    host: PluginHost,
    events: Events,
    grants: std::sync::Mutex<(Permissions, AllowedHosts)>,
    requests: std::sync::Mutex<Vec<Instant>>,
    watchdog: Watchdog,
}

/// One JavaScript engine with the plugin loaded into it.
struct Machine {
    context: AsyncContext,
    services: Arc<Services>,
}

/// The function that `bootstrap.js` returns, kept where the script cannot see it.
struct Entry<'js>(Function<'js>);

// SAFETY: the only lifetime in the type is the one that is exchanged.
unsafe impl<'js> JsLifetime<'js> for Entry<'js> {
    type Changed<'to> = Entry<'to>;
}

fn lock<T>(mutex: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Machine {
    async fn new(host: PluginHost, events: Events) -> rquickjs::Result<Self> {
        let runtime = AsyncRuntime::new()?;
        runtime.set_memory_limit(MEMORY_LIMIT).await;
        runtime.set_max_stack_size(STACK_LIMIT).await;
        let services = Arc::new(Services {
            host,
            events,
            grants: Default::default(),
            requests: Default::default(),
            watchdog: Watchdog {
                epoch: Instant::now(),
                resumed: AtomicU64::new(0),
                deadline: AtomicU64::new(u64::MAX),
            },
        });
        let watched = Arc::clone(&services);
        runtime
            .set_interrupt_handler(Some(Box::new(move || watched.watchdog.expired())))
            .await;
        let context = AsyncContext::full(&runtime).await?;
        Ok(Self { context, services })
    }

    fn grant(&self, config: &Config) {
        let hosts = AllowedHosts::new(&config.permissions.network, &config.settings);
        *lock(&self.services.grants) = (config.permissions.clone(), hosts);
    }

    async fn load(&self, manifest: &Manifest, code: &[u8]) -> Result<(), String> {
        let services = Arc::clone(&self.services);
        let name = manifest.main.clone();
        let code = code.to_vec();
        let info = json!({
            "id": manifest.id,
            "version": services.host.app_version,
            "platform": std::env::consts::OS,
        })
        .to_string();
        self.services.watchdog.start();
        let work = self
            .context
            .async_with(async move |ctx| -> Result<(), String> {
                let result = async {
                    let native = Func::from(Async(move |op: String, input: String| {
                        native(Arc::clone(&services), op, input)
                    }));
                    let (module, evaluated) = Module::declare(ctx.clone(), name, code)?.eval()?;
                    evaluated.into_future::<()>().await?;
                    let plugin: JsValue = module.namespace()?.get("default")?;
                    let bootstrap: Function = ctx.eval(include_str!("bootstrap.js"))?;
                    let entry: Function = bootstrap.call((native, info, plugin))?;
                    let _ = ctx.store_userdata(Entry(entry));
                    Ok(())
                }
                .await;
                result.catch(&ctx).map_err(|error| describe(&error))
            });
        self.limit(work).await
    }

    /// Calls a function of the plugin and returns its result.
    async fn call(
        &self,
        phase: &'static str,
        settings: &BTreeMap<String, Value>,
        detail: Option<String>,
    ) -> Result<Value, Failure> {
        let settings = serde_json::to_string(settings).map_err(|error| error.to_string())?;
        self.services.watchdog.start();
        let work = self
            .context
            .async_with(async move |ctx| -> Result<String, String> {
                let result = async {
                    let entry = ctx.userdata::<Entry>().map(|entry| entry.0.clone());
                    let promise: Promise = entry
                        .ok_or(rquickjs::Error::Unknown)?
                        .call((phase, settings, detail))?;
                    promise.into_future::<String>().await
                }
                .await;
                result.catch(&ctx).map_err(|error| describe(&error))
            });
        let answer: Answer =
            serde_json::from_str(&self.limit(work).await?).map_err(|error| error.to_string())?;
        match answer.temporary {
            Some(message) => Err(Failure::Temporary(message.chars().take(500).collect())),
            None => Ok(answer.ok),
        }
    }

    async fn limit<T>(
        &self,
        work: impl Future<Output = Result<Result<T, String>, rquickjs::JobError>>,
    ) -> Result<T, String> {
        let too_long = || {
            format!(
                "the script ran for more than {} seconds",
                SCRIPT_LIMIT.as_secs()
            )
        };
        match timeout(CALL_LIMIT, work).await {
            Err(_) => Err(format!("no answer within {} seconds", CALL_LIMIT.as_secs())),
            Ok(Ok(Ok(value))) => Ok(value),
            Ok(_) if self.services.watchdog.expired() => Err(too_long()),
            Ok(Ok(Err(message))) => Err(message),
            Ok(Err(_)) => Err("a background task of the plugin failed".into()),
        }
    }
}

fn describe(error: &rquickjs::CaughtError<'_>) -> String {
    // Without room for an error object, the engine throws null. With room for the object
    // but not for its text, the message is missing.
    let silent = || {
        format!(
            "the plugin used up its {} MB of memory, or threw an error without a message",
            MEMORY_LIMIT / 1024 / 1024
        )
    };
    let text = match error {
        rquickjs::CaughtError::Exception(exception) => {
            let message = exception.message().filter(|text| !text.is_empty());
            let message = message.unwrap_or_else(silent);
            let place = exception.stack().and_then(|stack| {
                stack
                    .lines()
                    .find(|line| line.contains(".js:"))
                    .map(|line| line.trim().to_owned())
            });
            match place {
                Some(place) => format!("{message} ({place})"),
                None => message,
            }
        }
        rquickjs::CaughtError::Value(value) if value.is_null() => silent(),
        rquickjs::CaughtError::Value(value) => value
            .as_string()
            .and_then(|text| text.to_string().ok())
            .unwrap_or_else(|| "the plugin threw a value that is not an error".into()),
        rquickjs::CaughtError::Error(error) => error.to_string(),
    };
    text.chars().take(500).collect()
}

async fn native(services: Arc<Services>, op: String, input: String) -> rquickjs::Result<String> {
    let result = match serde_json::from_str(&input) {
        Ok(input) => services.dispatch(&op, input).await,
        Err(error) => Err(Failure::Permanent(error.to_string())),
    };
    // Many calls are answered without waiting for anything. The rest of the app,
    // and whoever wants to stop the plugin, still has to get a turn.
    tokio::task::yield_now().await;
    services.watchdog.resume();
    Ok(match result {
        Ok(value) => json!({ "ok": value }),
        Err(Failure::Permanent(message)) => json!({ "error": message }),
        Err(Failure::Temporary(message)) => json!({ "error": message, "temporary": true }),
    }
    .to_string())
}

impl Services {
    async fn dispatch(&self, op: &str, input: Value) -> Result<Value, Failure> {
        let environment = &*self.host.environment;
        let permissions = lock(&self.grants).0.clone();
        let need = |granted: bool, name: &str| {
            granted
                .then_some(())
                .ok_or_else(|| format!("the plugin has no \"{name}\" permission"))
        };
        let to_json = |error: serde_json::Error| Failure::Permanent(error.to_string());
        let text = |key: &str| input[key].as_str().unwrap_or_default().to_owned();
        match op {
            "log" => {
                let level = serde_json::from_value(input["level"].clone()).map_err(to_json)?;
                let message = text("message").chars().take(MAX_LOG).collect();
                (self.events)(PluginEvent::Log { level, message });
                Ok(Value::Null)
            }
            "sleep" => {
                let ms = input["ms"].as_f64().unwrap_or(0.0).clamp(1.0, 30_000.0);
                sleep(Duration::from_millis(ms as u64)).await;
                Ok(Value::Null)
            }
            "fetch" => {
                self.count_request()?;
                let request: HttpRequest = serde_json::from_value(input).map_err(to_json)?;
                let hosts = lock(&self.grants).1.clone();
                let response = self
                    .host
                    .http
                    .send(request, &hosts)
                    .await
                    .map_err(|error| match error {
                        HttpError::Network(_) => Failure::Temporary(error.to_string()),
                        _ => Failure::Permanent(error.to_string()),
                    })?;
                serde_json::to_value(response).map_err(to_json)
            }
            "storage.get" => Ok(self.host.storage.get(&text("key"))),
            "storage.keys" => Ok(json!(self.host.storage.keys())),
            "storage.set" => {
                let storage = Arc::clone(&self.host.storage);
                let (key, value) = (text("key"), input["value"].clone());
                tokio::task::spawn_blocking(move || storage.set(&key, value))
                    .await
                    .map_err(|error| error.to_string())?
                    .map_err(|error| error.to_string())?;
                Ok(Value::Null)
            }
            "media" => {
                need(permissions.media, "media")?;
                serde_json::to_value(environment.media().await?).map_err(to_json)
            }
            "system" => {
                need(permissions.system, "system")?;
                serde_json::to_value(environment.system().await?).map_err(to_json)
            }
            "window" => {
                need(permissions.active_window, "activeWindow")?;
                serde_json::to_value(environment.active_window().await?).map_err(to_json)
            }
            "processes" => {
                let running = environment.processes().await?;
                match &permissions.processes {
                    None => Err("the plugin has no \"processes\" permission"
                        .to_owned()
                        .into()),
                    Some(ProcessAccess::All(_)) => Ok(json!(running)),
                    Some(ProcessAccess::Listed(names)) => {
                        let listed: BTreeSet<_> =
                            names.iter().map(|name| process_key(name)).collect();
                        Ok(json!(listed.intersection(&running).collect::<Vec<_>>()))
                    }
                }
            }
            "screen" | "screen.elements" => {
                let id = text("app");
                let app = readable_app(&id)
                    .filter(|app| permissions.accessibility.contains(app.id))
                    .ok_or_else(|| format!("the plugin has no permission to read {id:?}"))?;
                let screen = if op == "screen" {
                    environment.screen(app).await
                } else {
                    let ids = serde_json::from_value(input["ids"].clone()).map_err(to_json)?;
                    environment.screen_elements(app, ids).await
                };
                // A program that is busy or about to close says nothing about the plugin.
                serde_json::to_value(screen.map_err(Failure::Temporary)?).map_err(to_json)
            }
            "history" => {
                let id = text("app");
                let app = history_app(&id)
                    .filter(|app| permissions.history.contains(app.id))
                    .ok_or_else(|| {
                        format!("the plugin has no permission to read the history of {id:?}")
                    })?;
                // The program may be writing to it right now.
                let history = environment.history(app).await.map_err(Failure::Temporary)?;
                serde_json::to_value(history).map_err(to_json)
            }
            _ => Err(format!("unknown call {op}").into()),
        }
    }

    fn count_request(&self) -> Result<(), String> {
        let mut requests = lock(&self.requests);
        requests.retain(|at| at.elapsed() < Duration::from_secs(60));
        if requests.len() >= REQUESTS_PER_MINUTE {
            return Err(format!(
                "more than {REQUESTS_PER_MINUTE} requests in one minute"
            ));
        }
        requests.push(Instant::now());
        Ok(())
    }
}

/// Collects events of a plugin in tests and tools.
pub fn event_channel() -> (
    impl Fn(PluginEvent) + Send + Sync,
    mpsc::UnboundedReceiver<PluginEvent>,
) {
    let (sender, receiver) = mpsc::unbounded_channel();
    let send = move |event| {
        let _ = sender.send(event);
    };
    (send, receiver)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        environment::{
            Element, FakeEnvironment, History, HistoryState, MediaSession, Play, PlaybackState,
            Role, Screen, ScreenState,
        },
        manifest::tests::sample,
    };

    struct Fixture {
        plugin: Plugin,
        events: mpsc::UnboundedReceiver<PluginEvent>,
        environment: Arc<FakeEnvironment>,
        storage: Arc<Storage>,
        manifest: Manifest,
    }

    fn start(code: &str, change: impl FnOnce(&mut Value)) -> Fixture {
        let mut manifest = sample();
        manifest["settings"] = json!([]);
        manifest["permissions"] = json!({});
        change(&mut manifest);
        let manifest = Manifest::parse(manifest.to_string().as_bytes()).unwrap();
        let environment = Arc::new(FakeEnvironment::default());
        let storage = Arc::new(Storage::in_memory());
        let host = PluginHost {
            runtime: tokio::runtime::Handle::current(),
            http: HttpClient::new("test").unwrap(),
            environment: environment.clone(),
            storage: storage.clone(),
            app_version: "1.0.0".into(),
        };
        let (sender, events) = event_channel();
        let mut settings = BTreeMap::new();
        manifest.accept_addresses(&mut settings);
        let settings = manifest.complete_settings(&settings);
        let plugin = Plugin::start(
            manifest.clone(),
            code.into(),
            host,
            &manifest.permissions,
            settings,
            sender,
        );
        Fixture {
            plugin,
            events,
            environment,
            storage,
            manifest,
        }
    }

    impl Fixture {
        async fn next(&mut self) -> PluginEvent {
            timeout(Duration::from_secs(10), self.events.recv())
                .await
                .unwrap()
                .unwrap()
        }

        async fn variables(&mut self) -> Variables {
            match self.next().await {
                PluginEvent::Active { variables, .. } => variables,
                other => panic!("{other:?}"),
            }
        }

        async fn failure(&mut self) -> String {
            match self.next().await {
                PluginEvent::Failed(message) => message,
                other => panic!("{other:?}"),
            }
        }
    }

    #[tokio::test]
    async fn passes_data_and_a_partial_template() {
        let code = "let n = 0; export default {
            async activate(ctx) { n = 10; await ctx.storage.set('seen', { n }); },
            async update(ctx) {
                n++;
                const seen = await ctx.storage.get('seen');
                return {
                    variables: { n, seen: seen.n, app: ctx.app.version, none: null, yes: true },
                    presence: { details: '{n}' },
                };
            },
        };";
        let mut fixture = start(code, |_| {});
        let PluginEvent::Active {
            variables,
            presence,
        } = fixture.next().await
        else {
            panic!()
        };
        assert_eq!(
            serde_json::to_value(variables).unwrap(),
            json!({ "n": 11.0, "seen": 10.0, "app": "1.0.0", "none": null, "yes": true })
        );
        assert_eq!(presence.details.as_deref(), Some("{n}"));
        assert_eq!(fixture.storage.get("seen"), json!({ "n": 10 }));
        fixture.plugin.refresh();
        assert_eq!(fixture.variables().await["n"], 12.0.into());
    }

    #[tokio::test]
    async fn null_means_inactive_and_logs_are_forwarded() {
        let code = "export default { update(ctx) { ctx.log.warn('a', { b: 1 }); console.log('c'); return null; } };";
        let mut fixture = start(code, |_| {});
        let log = |level, message: &str| PluginEvent::Log {
            level,
            message: message.into(),
        };
        assert_eq!(fixture.next().await, log(LogLevel::Warn, "a {\"b\":1}"));
        assert_eq!(fixture.next().await, log(LogLevel::Info, "c"));
        assert_eq!(fixture.next().await, PluginEvent::Inactive);
    }

    #[tokio::test]
    async fn there_is_no_ambient_access() {
        let code = "export default { async update() {
            let imported = 'no';
            try { await import('fs'); imported = 'yes'; } catch {}
            const names = ['process', 'require', 'fetch', 'std', 'os', 'Deno', 'XMLHttpRequest', '__xrpc'];
            return { variables: { imported, found: names.filter((n) => n in globalThis).join() } };
        } };";
        let variables = start(code, |_| {}).variables().await;
        assert_eq!(variables["imported"], "no".into());
        assert_eq!(variables["found"], "".into());
    }

    #[tokio::test]
    async fn every_capability_needs_its_permission() {
        let code = "export default { async update(ctx) {
            const errors = [];
            const calls = [
                () => ctx.media.sessions(), () => ctx.system.info(), () => ctx.window.active(),
                () => ctx.processes.running(), () => ctx.http.fetch('https://example.com'),
                () => ctx.accessibility.read('rekordbox'),
                () => ctx.accessibility.refresh('rekordbox', [1]),
                () => ctx.history.read('djay'),
            ];
            for (const call of calls) {
                try { await call(); errors.push('open'); } catch (error) { errors.push(error.message); }
            }
            return { variables: { errors: errors.join('|') } };
        } };";
        let variables = start(code, |_| {}).variables().await;
        let xrpc_core::Value::Text(errors) = &variables["errors"] else {
            panic!()
        };
        assert_eq!(
            errors
                .split('|')
                .filter(|error| error.contains("no"))
                .count(),
            8,
            "{errors}"
        );
        assert!(!errors.contains("open"), "{errors}");
    }

    #[tokio::test]
    async fn reads_only_the_listed_programs() {
        let code = "export default { async update(ctx) {
            const { state, elements } = await ctx.accessibility.read('rekordbox');
            const [again] = (await ctx.accessibility.refresh('rekordbox', [elements[0]?.id])).elements;
            const other = await ctx.accessibility.read('chrome').catch((error) => error.message);
            return { variables: { state, name: elements[0]?.name, again: again?.name, other } };
        } };";
        let mut fixture = start(code, |m| {
            m["permissions"] = json!({ "accessibility": ["rekordbox"] });
        });
        let element = Element {
            id: 7,
            role: Role::Text,
            name: "Some title".into(),
            value: None,
            min: None,
            max: None,
            checked: None,
            x: 0,
            y: 0,
            width: 10,
            height: 10,
        };
        let screen = Screen {
            state: ScreenState::Ready,
            elements: vec![element],
        };
        FakeEnvironment::set(&fixture.environment.screen, screen);
        fixture.plugin.refresh();
        let mut variables = fixture.variables().await;
        if variables["state"] == "closed".into() {
            variables = fixture.variables().await;
        }
        assert_eq!(variables["state"], "ready".into());
        assert_eq!(variables["name"], "Some title".into());
        assert_eq!(variables["again"], "Some title".into());
        assert_eq!(
            variables["other"],
            "the plugin has no permission to read \"chrome\"".into()
        );
    }

    #[tokio::test]
    async fn reads_only_the_listed_histories() {
        let code = "export default { async update(ctx) {
            const { state, plays } = await ctx.history.read('djay');
            const other = await ctx.history.read('chrome').catch((error) => error.message);
            return { variables: { state, title: plays[0]?.title, deck: plays[0]?.deck, other } };
        } };";
        let mut fixture = start(code, |m| {
            m["permissions"] = json!({ "history": ["djay"] });
        });
        let play = Play {
            id: "7".into(),
            title: "Some title".into(),
            deck: Some(2),
            ..Play::default()
        };
        let history = History {
            state: HistoryState::Ready,
            playing: Some(true),
            plays: vec![play],
        };
        FakeEnvironment::set(&fixture.environment.history, history);
        fixture.plugin.refresh();
        let mut variables = fixture.variables().await;
        if variables["state"] == "closed".into() {
            variables = fixture.variables().await;
        }
        assert_eq!(variables["state"], "ready".into());
        assert_eq!(variables["title"], "Some title".into());
        assert_eq!(variables["deck"], xrpc_core::Value::Number(2.0));
        assert_eq!(
            variables["other"],
            "the plugin has no permission to read the history of \"chrome\"".into()
        );
    }

    #[tokio::test]
    async fn listed_processes_only() {
        let code = "export default { async update(ctx) {
            return { variables: {
                all: (await ctx.processes.running()).join(),
                code: await ctx.processes.isRunning('Code.exe'),
            } };
        } };";
        let mut fixture = start(code, |m| {
            m["permissions"] = json!({ "processes": ["Code", "zed"] })
        });
        let running = ["code".to_owned(), "secret-app".to_owned()].into();
        FakeEnvironment::set(&fixture.environment.processes, running);
        fixture.plugin.refresh();
        let mut variables = fixture.variables().await;
        if variables["all"] == "".into() {
            variables = fixture.variables().await;
        }
        assert_eq!(variables["all"], "code".into());
        assert_eq!(variables["code"], xrpc_core::Value::Bool(true));
    }

    #[tokio::test]
    async fn endless_scripts_are_interrupted() {
        for code in [
            "export default { update() { while (true) {} } };",
            "export default { async update() { while (true) await null; } };",
            "while (true) {}",
        ] {
            let message = start(code, |_| {}).failure().await;
            assert!(message.contains("more than 2 seconds"), "{message}");
        }
    }

    #[tokio::test]
    async fn quick_calls_to_the_host_do_not_keep_a_script_alive() {
        let code = "export default { async update(ctx) {
            for (let n = 0; ; n++) {
                await ctx.storage.get('x');
                if (n === 100) await ctx.storage.set('busy', true);
            }
        } };";
        let Fixture {
            plugin, storage, ..
        } = start(code, |_| {});
        // This test has a single thread, so it only gets here if the script lets go of it.
        while storage.get("busy").is_null() {
            sleep(Duration::from_millis(5)).await;
        }
        drop(plugin);
        let stopped = async {
            while Arc::strong_count(&storage) > 1 {
                sleep(Duration::from_millis(20)).await;
            }
        };
        timeout(Duration::from_secs(6), stopped).await.unwrap();
    }

    #[tokio::test]
    async fn memory_is_limited() {
        // Small pieces leave no room for the error that says so, large ones do.
        for piece in ["new Array(100000).fill(1)", "[1]"] {
            let code = format!(
                "export default {{ update() {{ const a = []; while (true) a.push({piece}); }} }};"
            );
            let message = start(&code, |_| {}).failure().await;
            assert!(
                message.contains("memory") || message.contains("more than"),
                "{piece}: {message}"
            );
        }
    }

    #[tokio::test]
    async fn errors_name_the_place_and_bad_results_are_explained() {
        let mut fixture = start(
            "export default {\n update() { throw new Error('boom'); } };",
            |_| {},
        );
        let message = fixture.failure().await;
        assert!(
            message.starts_with("boom") && message.contains("main.js:2"),
            "{message}"
        );
        let cases = [
            (
                "export default { update() { return { details: 'x' }; } };",
                "unexpected",
            ),
            (
                "export default { update() { return { variables: { a: {} } }; } };",
                "unexpected",
            ),
            ("export default 5;", "default export"),
            ("export const a = 1;", "default export"),
            ("syntax error", "main.js:1"),
            (
                "export default { update() { return Promise.reject('plain'); } };",
                "plain",
            ),
            (
                "export default { update() { throw new Error(); } };",
                "without a message",
            ),
            ("export default { update() { throw null; } };", "memory"),
        ];
        for (code, expected) in cases {
            let message = start(code, |_| {}).failure().await;
            assert!(message.contains(expected), "{code}: {message}");
        }
    }

    #[tokio::test]
    async fn waits_for_required_settings() {
        let code =
            "export default { update: (ctx) => ({ variables: { s: ctx.settings.server } }) };";
        let mut fixture = start(code, |m| {
            m["settings"] =
                json!([{ "key": "server", "type": "text", "label": "S", "required": true }]);
        });
        assert_eq!(
            fixture.next().await,
            PluginEvent::NeedsSettings(vec!["server".into()])
        );
        let settings = [("server".to_owned(), json!("nas"))].into();
        fixture
            .plugin
            .configure(&fixture.manifest.permissions.clone(), settings);
        assert_eq!(fixture.variables().await["s"], "nas".into());
    }

    #[tokio::test]
    async fn revoking_a_permission_applies_at_once() {
        let code = "export default { async update(ctx) {
            return { variables: { os: (await ctx.system.info()).os } };
        } };";
        let mut fixture = start(code, |m| m["permissions"] = json!({ "system": true }));
        fixture.variables().await;
        fixture
            .plugin
            .configure(&Permissions::default(), BTreeMap::new());
        assert!(fixture.failure().await.contains("\"system\" permission"));
    }

    #[tokio::test]
    async fn a_new_song_triggers_an_update() {
        let code = "export default { async update(ctx) {
            const song = await ctx.media.current();
            return song && { variables: { title: song.title } };
        } };";
        let mut fixture = start(code, |m| {
            m["permissions"] = json!({ "media": true });
            m["interval"] = json!(3600);
        });
        assert_eq!(fixture.next().await, PluginEvent::Inactive);
        let song = MediaSession {
            title: "Nights".into(),
            state: PlaybackState::Playing,
            current: true,
            ..Default::default()
        };
        FakeEnvironment::set(&fixture.environment.media, vec![song]);
        assert_eq!(fixture.variables().await["title"], "Nights".into());
    }

    #[tokio::test(start_paused = true)]
    async fn stops_after_repeated_failures_until_refreshed() {
        let mut fixture = start(
            "export default { update() { throw new Error('x'); } };",
            |_| {},
        );
        // Without the timeout of `next`, which would run out while the clock is skipped ahead.
        let mut next = async || fixture.events.recv().await.unwrap();
        for _ in 1..MAX_FAILURES {
            assert!(matches!(next().await, PluginEvent::Failed(_)));
        }
        assert!(matches!(next().await, PluginEvent::Stopped(_)));
        fixture.plugin.refresh();
        assert!(matches!(next().await, PluginEvent::Failed(_)));
    }

    #[tokio::test(start_paused = true)]
    async fn outages_do_not_stop_a_plugin() {
        let code = "export default { update() {
            throw Object.assign(new Error('offline'), { temporary: true });
        } };";
        let mut fixture = start(code, |_| {});
        for _ in 0..MAX_FAILURES * 2 {
            let event = fixture.events.recv().await.unwrap();
            assert_eq!(event, PluginEvent::Failed("offline".into()));
        }
    }

    #[tokio::test]
    async fn unreachable_servers_are_temporary() {
        let code = "export default { async update(ctx) {
            try { await ctx.http.fetch('http://' + ctx.settings.server); }
            catch (error) { return { variables: { temporary: error.temporary } }; }
        } };";
        let mut fixture = start(code, |m| {
            m["permissions"] = json!({ "network": ["{settings.server}"] });
            m["settings"] = json!([
                { "key": "server", "type": "text", "label": "S", "default": "127.0.0.1:1" },
            ]);
        });
        assert_eq!(
            fixture.variables().await["temporary"],
            xrpc_core::Value::Bool(true)
        );
    }

    #[tokio::test]
    async fn actions_run_before_the_next_update() {
        let code = "let n = 0; export default {
            action(ctx, key) { if (key === 'add') n += 5; },
            update: () => (n ? { variables: { n } } : { nextUpdate: 3600000 }),
        };";
        let mut fixture = start(code, |m| {
            m["actions"] = json!([{ "key": "add", "label": "Add" }])
        });
        assert_eq!(fixture.next().await, PluginEvent::Inactive);
        fixture.plugin.action("other");
        assert_eq!(fixture.next().await, PluginEvent::Inactive);
        fixture.plugin.action("add");
        assert_eq!(fixture.variables().await["n"], 5.0.into());
    }

    #[tokio::test]
    async fn dropping_the_handle_deactivates() {
        let code = "export default {
            update: () => null,
            async deactivate(ctx) { await ctx.storage.set('bye', true); },
        };";
        let mut fixture = start(code, |_| {});
        assert_eq!(fixture.next().await, PluginEvent::Inactive);
        drop(fixture.plugin);
        while fixture.events.recv().await.is_some() {}
        assert_eq!(fixture.storage.get("bye"), json!(true));
    }
}
