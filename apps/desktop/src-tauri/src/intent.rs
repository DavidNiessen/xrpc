//! What the user asked for outside of the window: a link, a file, a drop.

use std::{
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, async_runtime};
use ts_rs::TS;
use url::Url;
use xrpc_app::{App, InstallPreview, InstallRequest};

const MAX_TEXT: u64 = 10 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Intent {
    /// A plugin is on its way.
    Loading,
    Install {
        preview: Box<InstallPreview>,
    },
    /// A presence, a theme or a backup. The interface finds out which.
    Import {
        text: String,
    },
    Failed {
        message: String,
    },
}

/// Waits here until the interface is ready.
#[derive(Default)]
pub struct Intents(Mutex<Vec<Intent>>);

impl Intents {
    pub fn take(&self) -> Vec<Intent> {
        std::mem::take(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

fn post(app: &AppHandle, intent: Intent) {
    let intents = app.state::<Intents>();
    let mut waiting = intents.0.lock().unwrap_or_else(PoisonError::into_inner);
    waiting.push(intent);
    drop(waiting);
    if let Err(error) = app.emit("intent", ()) {
        log::warn!("could not reach the interface: {error}");
    }
}

pub fn install(app: &AppHandle, request: InstallRequest) {
    let app = app.clone();
    async_runtime::spawn(async move {
        post(&app, Intent::Loading);
        let result = app.state::<App>().inner().prepare_install(request).await;
        post(
            &app,
            match result {
                Ok(preview) => Intent::Install {
                    preview: Box::new(preview),
                },
                Err(error) => Intent::Failed {
                    message: error.to_string(),
                },
            },
        );
    });
}

/// `xrpc://install?plugin=<id>` or `xrpc://install?source=<owner/repo>`. A link
/// only opens the review of a plugin. It cannot install anything.
fn parse_link(link: &Url) -> Option<InstallRequest> {
    if link.scheme() != "xrpc" || link.host_str() != Some("install") {
        return None;
    }
    let value = |key: &str| {
        let pair = link.query_pairs().find(|(name, _)| name == key)?;
        Some(pair.1.into_owned()).filter(|value| !value.is_empty())
    };
    if let Some(id) = value("plugin") {
        return Some(InstallRequest::Marketplace {
            source: String::new(),
            id,
        });
    }
    value("source").map(|source| InstallRequest::Direct { source })
}

pub fn is_plugin_file(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("xrpcplugin"))
}

fn is_text_file(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
}

pub fn is_welcome(path: &Path) -> bool {
    is_plugin_file(path) || is_text_file(path)
}

pub fn read_text(path: &Path) -> std::io::Result<String> {
    if std::fs::metadata(path)?.len() > MAX_TEXT {
        return Err(std::io::ErrorKind::FileTooLarge.into());
    }
    std::fs::read_to_string(path)
}

/// Links and files that the system hands over.
pub fn from_arguments<'a>(app: &AppHandle, arguments: impl Iterator<Item = &'a str>) {
    for argument in arguments {
        let link = Url::parse(argument).ok();
        if let Some(request) = link.as_ref().and_then(parse_link) {
            install(app, request);
            continue;
        }
        let path = link
            .filter(|link| link.scheme() == "file")
            .and_then(|link| link.to_file_path().ok())
            .unwrap_or_else(|| PathBuf::from(argument));
        if is_plugin_file(&path) {
            install(app, InstallRequest::File { path });
        }
    }
}

pub fn from_drop(app: &AppHandle, paths: &[PathBuf]) {
    let Some(path) = paths.iter().find(|path| is_welcome(path)) else {
        return;
    };
    if is_plugin_file(path) {
        install(app, InstallRequest::File { path: path.clone() });
        return;
    }
    post(
        app,
        match read_text(path) {
            Ok(text) => Intent::Import { text },
            Err(error) => Intent::Failed {
                message: error.to_string(),
            },
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_only_ask_for_plugins() {
        let parse = |link: &str| parse_link(&Url::parse(link).unwrap());
        assert_eq!(
            parse("xrpc://install?plugin=dev.xrpc.spotify"),
            Some(InstallRequest::Marketplace {
                source: String::new(),
                id: "dev.xrpc.spotify".into()
            })
        );
        assert_eq!(
            parse("xrpc://install?source=a%2Fb"),
            Some(InstallRequest::Direct {
                source: "a/b".into()
            })
        );
        for other in [
            "xrpc://install",
            "xrpc://quit?plugin=a",
            "https://install?plugin=a",
        ] {
            assert_eq!(parse(other), None);
        }
    }

    #[test]
    fn knows_its_files() {
        assert!(is_plugin_file(Path::new("/x/Demo.XRPCPLUGIN")));
        assert!(is_welcome(Path::new("theme.json")));
        assert!(!is_welcome(Path::new("photo.png")));
    }
}
