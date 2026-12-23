//! The one window. It is created when it is needed and gone when it is closed,
//! so that only the Rust part runs in the background.

use std::time::Duration;

use serde_json::{Value, json};
use tauri::{
    AppHandle, DragDropEvent, Emitter, Manager, Theme, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, async_runtime, window::Color,
};
use xrpc_app::App;

use crate::{intent, platform::Platform};

const LABEL: &str = "main";

pub fn main(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

/// Shows the app in the Dock of macOS only while it has a window.
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
pub fn set_dock_icon(app: &AppHandle, visible: bool) {
    #[cfg(target_os = "macos")]
    {
        use tauri::ActivationPolicy::{Accessory, Regular};
        if let Err(error) = app.set_activation_policy(if visible { Regular } else { Accessory }) {
            log::warn!("could not change the dock icon: {error}");
        }
    }
}

pub fn show(app: &AppHandle) {
    let app = app.clone();
    // Creating a window inside of an event handler blocks forever on Windows.
    async_runtime::spawn(async move {
        set_dock_icon(&app, true);
        if let Some(window) = main(&app) {
            reveal(&window);
        } else if let Err(error) = create(&app) {
            log::error!("could not open the window: {error}");
        }
    });
}

pub fn reveal(window: &WebviewWindow) {
    let result = window
        .show()
        .and_then(|()| window.unminimize())
        .and_then(|()| window.set_focus());
    if let Err(error) = result {
        log::warn!("could not show the window: {error}");
    }
}

fn native_theme(theme: &Value) -> Option<Theme> {
    match theme["mode"].as_str() {
        Some("light") => Some(Theme::Light),
        Some("dark" | "black") => Some(Theme::Dark),
        _ => None,
    }
}

/// Keeps what the system draws, such as menus and shadows, in line with the theme.
pub fn apply_theme(app: &AppHandle, theme: &Value) {
    if let Some(window) = main(app)
        && let Err(error) = window.set_theme(native_theme(theme))
    {
        log::warn!("could not set the theme of the window: {error}");
    }
}

pub fn apply_frame(app: &AppHandle, native: bool) {
    #[cfg(not(target_os = "macos"))]
    if let Some(window) = main(app)
        && window.is_decorated().is_ok_and(|now| now != native)
        && let Err(error) = window.set_decorations(native)
    {
        log::warn!("could not change the frame of the window: {error}");
    }
    #[cfg(target_os = "macos")]
    let _ = (app, native);
}

fn create(app: &AppHandle) -> tauri::Result<()> {
    let snapshot = app.state::<App>().snapshot();
    let platform = Platform::get(app);
    let theme = native_theme(&snapshot.theme);
    // Lets the first frame wear the theme already.
    let start = json!({ "platform": platform, "theme": snapshot.theme });
    let background = match theme {
        Some(Theme::Light) => Color(241, 238, 233, 255),
        _ => Color(12, 11, 10, 255),
    };
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("xrpc")
        .inner_size(1120.0, 780.0)
        .min_inner_size(340.0, 460.0)
        .center()
        .visible(false)
        .theme(theme)
        .initialization_script(format!("window.__XRPC__ = {start};"))
        .on_navigation(|url| {
            matches!(url.scheme(), "tauri" | "about")
                || url.host_str() == Some("tauri.localhost")
                || (cfg!(debug_assertions) && url.host_str() == Some("localhost"))
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .background_color(background)
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(18.0, 22.0));
    #[cfg(windows)]
    let builder = builder
        .background_color(background)
        .decorations(snapshot.settings.native_frame)
        .shadow(true);
    #[cfg(target_os = "linux")]
    let builder = if platform.rounded && !snapshot.settings.native_frame {
        let _ = background;
        builder.decorations(false).transparent(true)
    } else {
        builder
            .background_color(background)
            .decorations(snapshot.settings.native_frame)
    };
    let window = builder.build()?;

    let handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::DragDrop(event) = event {
            on_drag(&handle, event);
        }
    });
    #[cfg(windows)]
    crate::snap::attach(&window);

    // The interface shows the window once it has drawn. If it never does, an
    // empty window still says more than none.
    async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        if window.is_visible().is_ok_and(|visible| !visible) {
            reveal(&window);
        }
    });
    Ok(())
}

fn on_drag(app: &AppHandle, event: &DragDropEvent) {
    let hovering = match event {
        DragDropEvent::Enter { paths, .. } => {
            Some(if paths.iter().any(|path| intent::is_welcome(path)) {
                "welcome"
            } else {
                "other"
            })
        }
        DragDropEvent::Drop { paths, .. } => {
            intent::from_drop(app, paths);
            None
        }
        DragDropEvent::Leave => None,
        _ => return,
    };
    let _ = app.emit("drag", hovering);
}
