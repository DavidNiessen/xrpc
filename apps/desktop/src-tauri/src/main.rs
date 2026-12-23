// Without this, a console opens next to the window on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod files;
mod intent;
mod platform;
#[cfg(windows)]
mod snap;
mod tray;
mod updates;
mod window;

use std::sync::Arc;

use tauri::{App as TauriApp, AppHandle, Emitter, Manager, RunEvent, async_runtime};
#[cfg(not(target_os = "macos"))]
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_window_state::StateFlags;
use tokio::sync::broadcast::error::RecvError;
use xrpc_app::{App, AppEvent, AppOptions, KeychainStore};
use xrpc_core::discord::Endpoints;
use xrpc_plugins::environment::DesktopEnvironment;

/// Tells a start by the system from one by the user.
const AUTOSTART: &str = "--autostart";

fn main() {
    log_panics();
    let app = tauri::Builder::default()
        // Has to come first: a second start only wakes the first one.
        .plugin(tauri_plugin_single_instance::init(|app, arguments, _| {
            window::show(app);
            intent::from_arguments(app, arguments.iter().skip(1).map(String::as_str));
        }))
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Warn)
                .level_for("xrpc", log::LevelFilter::Info)
                .level_for("xrpc_app", log::LevelFilter::Info)
                .level_for("xrpc_core", log::LevelFilter::Info)
                .level_for("xrpc_plugins", log::LevelFilter::Info)
                // `updates` reports the same once more, and says what it was doing.
                .level_for("tauri_plugin_updater", log::LevelFilter::Off)
                .max_file_size(1_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .build(),
        )
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .args([AUTOSTART])
                .build(),
        )
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(commands::handler())
        .setup(|app| setup(app))
        .build(tauri::generate_context!())
        .expect("the app could not start");
    app.run(|app, event| match event {
        // The window is closed to save memory, not to quit.
        RunEvent::ExitRequested {
            code: None, api, ..
        } if app.state::<App>().snapshot().settings.close_to_tray => {
            api.prevent_exit();
            window::set_dock_icon(app, false);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => window::show(app),
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            window::show(app);
            intent::from_arguments(app, urls.iter().map(url::Url::as_str));
        }
        _ => {}
    });
}

/// Without this, an app that has no console ends without a word.
fn log_panics() {
    let print = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("without a name");
        log::error!("thread {name}: {panic}");
        log::logger().flush();
        print(panic);
    }));
}

fn setup(tauri: &mut TauriApp) -> Result<(), Box<dyn std::error::Error>> {
    let handle = tauri.handle().clone();
    log::info!(
        "xrpc {} on {} {}",
        platform::version(&handle),
        std::env::consts::OS,
        std::env::consts::ARCH,
    );
    let folder = tauri.path().app_data_dir()?;
    std::fs::create_dir_all(&folder)?;
    let options = AppOptions {
        secrets: Arc::new(KeychainStore::open(folder.join("secrets.json"))),
        folder,
        version: platform::version(&handle),
        environment: Arc::new(DesktopEnvironment::default()),
        endpoints: Endpoints::default(),
    };
    let app = async_runtime::block_on(async { App::start(options) })?;
    tauri.manage(app.clone());
    tauri.manage(platform::Platform::detect(&handle));
    tauri.manage(intent::Intents::default());
    tauri.manage(updates::Updates::default());

    // Installers register the scheme. A portable AppImage or a development build does not have one.
    #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
    if let Err(error) = tauri.deep_link().register_all() {
        log::warn!("could not register xrpc:// links: {error}");
    }
    #[cfg(not(target_os = "macos"))]
    {
        let opened = handle.clone();
        tauri.deep_link().on_open_url(move |event| {
            window::show(&opened);
            intent::from_arguments(&opened, event.urls().iter().map(url::Url::as_str));
        });
    }

    tray::create(&handle, &app)?;
    async_runtime::spawn(forward(handle.clone(), app.clone()));
    async_runtime::spawn(updates::watch(handle.clone()));

    let mut arguments = std::env::args().skip(1).collect::<Vec<_>>();
    let by_system = arguments.iter().any(|argument| argument == AUTOSTART);
    arguments.retain(|argument| !argument.starts_with("--"));
    if by_system && app.snapshot().settings.start_minimized {
        window::set_dock_icon(&handle, false);
    } else {
        window::show(&handle);
    }
    intent::from_arguments(&handle, arguments.iter().map(String::as_str));
    Ok(())
}

/// Keeps the interface and the tray up to date.
async fn forward(handle: AppHandle, app: App) {
    let mut events = app.subscribe();
    loop {
        let result = match events.recv().await {
            Ok(AppEvent::Snapshot(snapshot)) => {
                tray::update(&handle, &app);
                handle.emit("snapshot", snapshot)
            }
            Ok(AppEvent::Live(live)) => {
                tray::update(&handle, &app);
                handle.emit("live", live)
            }
            Ok(AppEvent::Log { plugin, entry }) => handle.emit(
                "log",
                serde_json::json!({ "plugin": plugin, "entry": entry }),
            ),
            Err(RecvError::Lagged(_)) => {
                tray::update(&handle, &app);
                let _ = handle.emit("snapshot", app.snapshot());
                handle.emit("live", app.live())
            }
            Err(RecvError::Closed) => return,
        };
        if let Err(error) = result {
            log::warn!("could not reach the interface: {error}");
        }
    }
}
