//! Everything the interface can ask for.

use std::collections::BTreeMap;

use serde_json::Value;
use tauri::{AppHandle, Manager, State, WebviewWindow, ipc::Invoke};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;
use url::Url;
use xrpc_app::{
    App, ImportedPresence, InstallPreview, InstallRequest, LiveView, LogEntry, MarketplaceView,
    Presence, Settings, Snapshot,
};
use xrpc_core::{PresenceTemplate, engine::Conditions};
use xrpc_plugins::Permissions;

use crate::{
    files,
    intent::{self, Intent, Intents},
    updates::{self, UpdateStatus, Updates},
    window,
};

type Answer<T> = Result<T, String>;

fn text(error: impl ToString) -> String {
    error.to_string()
}

pub fn handler() -> impl Fn(Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        ready,
        snapshot,
        live,
        plugin_log,
        take_intents,
        set_settings,
        set_theme,
        set_paused,
        set_pinned,
        set_order,
        set_enabled,
        save_presence,
        delete_presence,
        set_plugin_settings,
        set_plugin_template,
        set_plugin_conditions,
        set_plugin_permissions,
        refresh_plugin,
        plugin_action,
        uninstall_plugin,
        running_programs,
        marketplaces,
        add_marketplace,
        remove_marketplace,
        marketplace_readme,
        check_plugin_updates,
        prepare_install,
        prepare_update,
        choose_plugin_file,
        choose_plugin_folder,
        confirm_install,
        cancel_install,
        export_presence,
        import_presence,
        export_backup,
        import_backup,
        open_text,
        save_text,
        autostart,
        set_autostart,
        update_status,
        check_for_update,
        install_update,
        screen_access,
        open_url,
        open_logs,
        open_data,
        set_maximize_area,
        quit,
    ]
}

/// The interface has drawn its first frame.
#[tauri::command]
async fn ready(window: WebviewWindow) {
    log::info!("the window is ready");
    if window.is_visible().is_ok_and(|visible| !visible) {
        window::reveal(&window);
    }
}

#[tauri::command]
fn snapshot(app: State<App>) -> Snapshot {
    app.snapshot()
}

#[tauri::command]
fn live(app: State<App>) -> LiveView {
    app.live()
}

#[tauri::command]
fn plugin_log(app: State<App>, id: &str) -> Vec<LogEntry> {
    app.log(id)
}

#[tauri::command]
fn take_intents(intents: State<Intents>) -> Vec<Intent> {
    intents.take()
}

#[tauri::command]
fn set_settings(handle: AppHandle, app: State<App>, settings: Settings) -> Answer<()> {
    let native = settings.native_frame;
    app.set_settings(settings).map_err(text)?;
    window::apply_frame(&handle, native);
    Ok(())
}

#[tauri::command]
fn set_theme(handle: AppHandle, app: State<App>, theme: Value) -> Answer<()> {
    window::apply_theme(&handle, &theme);
    app.set_theme(theme).map_err(text)
}

#[tauri::command]
fn set_paused(app: State<App>, paused: bool) -> Answer<()> {
    app.set_paused(paused).map_err(text)
}

#[tauri::command]
fn set_pinned(app: State<App>, source: Option<String>) -> Answer<()> {
    app.set_pinned(source).map_err(text)
}

#[tauri::command]
fn set_order(app: State<App>, order: Vec<String>) -> Answer<()> {
    app.set_order(order).map_err(text)
}

#[tauri::command]
fn set_enabled(app: State<App>, source: &str, enabled: bool) -> Answer<()> {
    app.set_enabled(source, enabled).map_err(text)
}

#[tauri::command]
fn save_presence(app: State<App>, presence: Presence) -> Answer<String> {
    app.save_presence(presence).map_err(text)
}

#[tauri::command]
fn delete_presence(app: State<App>, id: &str) -> Answer<()> {
    app.delete_presence(id).map_err(text)
}

#[tauri::command]
fn set_plugin_settings(app: State<App>, id: &str, values: BTreeMap<String, Value>) -> Answer<()> {
    app.set_plugin_settings(id, values).map_err(text)
}

#[tauri::command]
fn set_plugin_template(app: State<App>, id: &str, template: PresenceTemplate) -> Answer<()> {
    app.set_plugin_template(id, template).map_err(text)
}

#[tauri::command]
fn set_plugin_conditions(app: State<App>, id: &str, conditions: Conditions) -> Answer<()> {
    app.set_plugin_conditions(id, conditions).map_err(text)
}

#[tauri::command]
fn set_plugin_permissions(app: State<App>, id: &str, granted: Permissions) -> Answer<()> {
    app.set_plugin_permissions(id, granted).map_err(text)
}

#[tauri::command]
fn refresh_plugin(app: State<App>, id: &str) {
    app.refresh_plugin(id);
}

#[tauri::command]
fn plugin_action(app: State<App>, id: &str, key: &str) {
    app.plugin_action(id, key);
}

#[tauri::command]
fn uninstall_plugin(app: State<App>, id: &str) -> Answer<()> {
    app.uninstall_plugin(id).map_err(text)
}

#[tauri::command]
async fn running_programs(app: State<'_, App>) -> Answer<Vec<String>> {
    Ok(app.running_programs().await)
}

#[tauri::command]
async fn marketplaces(app: State<'_, App>, refresh: bool) -> Answer<Vec<MarketplaceView>> {
    Ok(app.marketplaces(refresh).await)
}

#[tauri::command]
async fn add_marketplace(app: State<'_, App>, source: String) -> Answer<MarketplaceView> {
    app.add_marketplace(&source).await.map_err(text)
}

#[tauri::command]
async fn remove_marketplace(app: State<'_, App>, source: String) -> Answer<()> {
    app.remove_marketplace(&source).await.map_err(text)
}

#[tauri::command]
async fn marketplace_readme(
    app: State<'_, App>,
    source: String,
    id: String,
) -> Answer<Option<String>> {
    app.marketplace_readme(&source, &id).await.map_err(text)
}

#[tauri::command]
async fn check_plugin_updates(app: State<'_, App>) -> Answer<()> {
    app.check_plugin_updates().await;
    Ok(())
}

#[tauri::command]
async fn prepare_install(app: State<'_, App>, request: InstallRequest) -> Answer<InstallPreview> {
    if matches!(
        request,
        InstallRequest::File { .. } | InstallRequest::Folder { .. }
    ) {
        return Err("Files are chosen in a dialog".into());
    }
    app.prepare_install(request).await.map_err(text)
}

#[tauri::command]
async fn prepare_update(app: State<'_, App>, id: String) -> Answer<InstallPreview> {
    let request = app.update_request(&id).map_err(text)?;
    app.prepare_install(request).await.map_err(text)
}

#[tauri::command]
async fn choose_plugin_file(
    handle: AppHandle,
    app: State<'_, App>,
) -> Answer<Option<InstallPreview>> {
    let Some(path) = files::choose_plugin(&handle).await? else {
        return Ok(None);
    };
    app.prepare_install(InstallRequest::File { path })
        .await
        .map(Some)
        .map_err(text)
}

#[tauri::command]
async fn choose_plugin_folder(
    handle: AppHandle,
    app: State<'_, App>,
) -> Answer<Option<InstallPreview>> {
    let Some(path) = files::choose_folder(&handle).await? else {
        return Ok(None);
    };
    app.prepare_install(InstallRequest::Folder { path })
        .await
        .map(Some)
        .map_err(text)
}

#[tauri::command]
async fn confirm_install(
    app: State<'_, App>,
    token: String,
    granted: Permissions,
    keep: bool,
) -> Answer<String> {
    app.confirm_install(&token, &granted, keep).map_err(text)
}

#[tauri::command]
fn cancel_install(app: State<App>, token: &str) {
    app.cancel_install(token);
}

#[tauri::command]
fn export_presence(app: State<App>, id: &str) -> Answer<String> {
    let presence = app.export_presence(id).map_err(text)?;
    serde_json::to_string_pretty(&presence).map_err(text)
}

#[tauri::command]
fn import_presence(app: State<App>, text: &str) -> Answer<ImportedPresence> {
    app.import_presence(text).map_err(self::text)
}

#[tauri::command]
fn export_backup(app: State<App>) -> String {
    app.export_backup()
}

#[tauri::command]
fn import_backup(handle: AppHandle, app: State<App>, text: &str) -> Answer<bool> {
    let complete = app.import_backup(text).map_err(self::text)?;
    let snapshot = app.snapshot();
    window::apply_theme(&handle, &snapshot.theme);
    window::apply_frame(&handle, snapshot.settings.native_frame);
    Ok(complete)
}

/// Lets the user choose a JSON file and returns its content.
#[tauri::command]
async fn open_text(handle: AppHandle) -> Answer<Option<String>> {
    let path = files::choose_text(&handle).await?;
    path.map(|path| intent::read_text(&path))
        .transpose()
        .map_err(text)
}

/// Lets the user choose where to save. Returns false if they changed their mind.
#[tauri::command]
async fn save_text(handle: AppHandle, name: String, text: String) -> Answer<bool> {
    let Some(path) = files::choose_target(&handle, name).await? else {
        return Ok(false);
    };
    std::fs::write(path, text).map_err(self::text)?;
    Ok(true)
}

#[tauri::command]
fn autostart(handle: AppHandle) -> Answer<bool> {
    handle.autolaunch().is_enabled().map_err(text)
}

#[tauri::command]
fn set_autostart(handle: AppHandle, enabled: bool) -> Answer<()> {
    let autostart = handle.autolaunch();
    if enabled {
        autostart.enable()
    } else {
        autostart.disable()
    }
    .map_err(text)
}

#[tauri::command]
fn update_status(updates: State<Updates>) -> UpdateStatus {
    updates.status()
}

#[tauri::command]
async fn check_for_update(handle: AppHandle) -> Answer<UpdateStatus> {
    updates::check(&handle).await
}

#[tauri::command]
async fn install_update(handle: AppHandle) -> Answer<()> {
    updates::install(&handle).await
}

/// Whether macOS lets plugins read the programs in their manifest. With `ask`, it
/// shows the user where to allow it.
#[tauri::command]
fn screen_access(ask: bool) -> bool {
    xrpc_plugins::environment::screen_access(ask)
}

#[tauri::command]
fn open_url(handle: AppHandle, url: Url) -> Answer<()> {
    if !matches!(url.scheme(), "https" | "http") {
        return Err("Only web addresses can be opened".into());
    }
    handle.opener().open_url(url, None::<&str>).map_err(text)
}

#[tauri::command]
fn open_logs(handle: AppHandle) -> Answer<()> {
    let folder = handle.path().app_log_dir().map_err(text)?;
    handle
        .opener()
        .open_path(folder.to_string_lossy(), None::<&str>)
        .map_err(text)
}

#[tauri::command]
fn open_data(handle: AppHandle) -> Answer<()> {
    let folder = handle.path().app_data_dir().map_err(text)?;
    handle
        .opener()
        .open_path(folder.to_string_lossy(), None::<&str>)
        .map_err(text)
}

/// Where the maximise button is, so that Windows can offer its snap layouts there.
#[tauri::command]
fn set_maximize_area(window: WebviewWindow, area: Option<[f64; 4]>) {
    #[cfg(windows)]
    crate::snap::set_area(&window, area);
    #[cfg(not(windows))]
    let _ = (window, area);
}

#[tauri::command]
fn quit(handle: AppHandle) {
    handle.exit(0);
}
