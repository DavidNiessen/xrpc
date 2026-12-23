//! File dialogs. They open here and not in the interface, so that no path ever
//! comes from the web view.

use std::path::PathBuf;

use tauri::{AppHandle, async_runtime};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};

use crate::window;

async fn ask(
    app: &AppHandle,
    pick: impl FnOnce(FileDialogBuilder<tauri::Wry>) -> Option<FilePath> + Send + 'static,
) -> Result<Option<PathBuf>, String> {
    let mut dialog = app.dialog().file();
    if let Some(window) = window::main(app) {
        dialog = dialog.set_parent(&window);
    }
    let path = async_runtime::spawn_blocking(move || pick(dialog))
        .await
        .map_err(|error| error.to_string())?;
    path.map(FilePath::into_path)
        .transpose()
        .map_err(|error| error.to_string())
}

pub async fn choose_plugin(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    ask(app, |dialog| {
        dialog
            .add_filter("xrpc plugin", &["xrpcplugin"])
            .blocking_pick_file()
    })
    .await
}

pub async fn choose_folder(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    ask(app, |dialog| dialog.blocking_pick_folder()).await
}

pub async fn choose_text(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    ask(app, |dialog| {
        dialog.add_filter("JSON", &["json"]).blocking_pick_file()
    })
    .await
}

pub async fn choose_target(app: &AppHandle, name: String) -> Result<Option<PathBuf>, String> {
    ask(app, move |dialog| {
        dialog
            .add_filter("JSON", &["json"])
            .set_file_name(name)
            .blocking_save_file()
    })
    .await
}
