//! New versions of the app. They are offered, never forced.

use std::{
    sync::{Mutex, PoisonError},
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use ts_rs::TS;
use xrpc_app::App;

const FIRST_CHECK: Duration = Duration::from_secs(15);
const INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(tag = "state", rename_all = "camelCase")]
#[ts(export)]
pub enum UpdateStatus {
    #[default]
    None,
    Available {
        version: String,
        notes: Option<String>,
    },
    Downloading {
        version: String,
        /// 0 to 1, if the size is known.
        progress: Option<f64>,
    },
    Failed {
        version: String,
        message: String,
    },
}

#[derive(Default)]
pub struct Updates {
    found: Mutex<Option<Update>>,
    status: Mutex<UpdateStatus>,
}

impl Updates {
    pub fn status(&self) -> UpdateStatus {
        self.status
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

fn set(app: &AppHandle, status: UpdateStatus) {
    let updates = app.state::<Updates>();
    *updates
        .status
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = status.clone();
    let _ = app.emit("update", status);
}

pub async fn check(app: &AppHandle) -> Result<UpdateStatus, String> {
    let updates = app.state::<Updates>();
    if matches!(updates.status(), UpdateStatus::Downloading { .. }) {
        return Ok(updates.status());
    }
    let updater = app.updater().map_err(|error| error.to_string())?;
    let update = updater.check().await.map_err(|error| error.to_string())?;
    let status = update
        .as_ref()
        .map_or(UpdateStatus::None, |update| UpdateStatus::Available {
            version: update.version.clone(),
            notes: update.body.clone(),
        });
    *updates.found.lock().unwrap_or_else(PoisonError::into_inner) = update;
    set(app, status.clone());
    Ok(status)
}

/// Downloads, checks the signature, installs and starts the new version.
pub async fn install(app: &AppHandle) -> Result<(), String> {
    let updates = app.state::<Updates>();
    if matches!(updates.status(), UpdateStatus::Downloading { .. }) {
        return Ok(());
    }
    let update = updates
        .found
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    let update = update.ok_or("There is no update")?;
    let version = update.version.clone();
    set(
        app,
        UpdateStatus::Downloading {
            version: version.clone(),
            progress: None,
        },
    );
    let (mut received, mut percent) = (0u64, 0u64);
    let on_chunk = |size: usize, total: Option<u64>| {
        received += size as u64;
        let Some(total) = total.filter(|total| *total > 0) else {
            return;
        };
        if received * 100 / total > percent {
            percent = received * 100 / total;
            let progress = Some(percent as f64 / 100.0);
            set(
                app,
                UpdateStatus::Downloading {
                    version: version.clone(),
                    progress,
                },
            );
        }
    };
    if let Err(error) = update.download_and_install(on_chunk, || {}).await {
        let message = error.to_string();
        set(
            app,
            UpdateStatus::Failed {
                version: update.version,
                message: message.clone(),
            },
        );
        return Err(message);
    }
    app.restart();
}

pub async fn watch(app: AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    tokio::time::sleep(FIRST_CHECK).await;
    loop {
        if app.state::<App>().snapshot().settings.check_updates
            && let Err(error) = check(&app).await
        {
            log::warn!("could not look for a new version: {error}");
        }
        tokio::time::sleep(INTERVAL).await;
    }
}
