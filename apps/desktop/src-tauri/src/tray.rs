//! The icon in the tray, which is all that is left when the window is closed.

use std::sync::{Mutex, PoisonError};

use tauri::{
    AppHandle, Manager,
    image::Image,
    include_image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
};
use xrpc_app::App;
use xrpc_core::discord::DiscordState;

use crate::window;

struct Tray {
    icon: TrayIcon,
    status: MenuItem<tauri::Wry>,
    pause: CheckMenuItem<tauri::Wry>,
    /// What was set last. Each change redraws the menu on some systems.
    shown: Mutex<(String, bool)>,
}

fn image(paused: bool) -> Image<'static> {
    match (cfg!(target_os = "macos"), paused) {
        (true, false) => include_image!("icons/tray-template.png"),
        (true, true) => include_image!("icons/tray-template-paused.png"),
        (false, false) => include_image!("icons/tray.png"),
        (false, true) => include_image!("icons/tray-paused.png"),
    }
}

/// One line about what is going on.
fn describe(app: &App) -> (String, bool) {
    let snapshot = app.snapshot();
    let live = app.live();
    let text = if snapshot.paused {
        "Paused".to_owned()
    } else if live.discord == DiscordState::InvalidId {
        "Discord refuses the application".to_owned()
    } else if !matches!(live.discord, DiscordState::Connected { .. }) {
        "Looking for Discord".to_owned()
    } else if live.hidden {
        "Hidden for now".to_owned()
    } else if let Some(shown) = &live.shown {
        let presence = &shown.presence;
        let line = presence
            .details
            .as_ref()
            .or(presence.state.as_ref())
            .or(presence.name.as_ref());
        line.cloned().unwrap_or_else(|| "Showing a presence".into())
    } else {
        "Nothing to show".to_owned()
    };
    let mut line: String = text.chars().take(48).collect();
    if line.len() < text.len() {
        line.push('…');
    }
    (line, snapshot.paused)
}

pub fn create(handle: &AppHandle, app: &App) -> tauri::Result<()> {
    let (text, paused) = describe(app);
    let status = MenuItem::with_id(handle, "status", &text, false, None::<&str>)?;
    let open = MenuItem::with_id(handle, "open", "Open xrpc", true, None::<&str>)?;
    let pause = CheckMenuItem::with_id(handle, "pause", "Pause", true, paused, None::<&str>)?;
    let quit = MenuItem::with_id(handle, "quit", "Quit", true, None::<&str>)?;
    let line = || PredefinedMenuItem::separator(handle);
    let menu = Menu::with_items(handle, &[&status, &line()?, &open, &pause, &line()?, &quit])?;
    let icon = TrayIconBuilder::with_id("main")
        .icon_templated(image(paused))
        .tooltip(format!("xrpc: {text}"))
        .menu(&menu)
        // On Windows a click opens the app and the other button the menu, as usual there.
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|handle, event| match event.id.as_ref() {
            "open" => window::show(handle),
            "pause" => {
                let app = handle.state::<App>();
                if let Err(error) = app.set_paused(!app.snapshot().paused) {
                    log::error!("could not pause: {error}");
                }
            }
            "quit" => handle.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if cfg!(not(target_os = "macos"))
                && let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
            {
                window::show(tray.app_handle());
            }
        })
        .build(handle)?;
    handle.manage(Tray {
        icon,
        status,
        pause,
        shown: Mutex::new((text, paused)),
    });
    Ok(())
}

pub fn update(handle: &AppHandle, app: &App) {
    let Some(tray) = handle.try_state::<Tray>() else {
        return;
    };
    let next = describe(app);
    let mut shown = tray.shown.lock().unwrap_or_else(PoisonError::into_inner);
    if *shown == next {
        return;
    }
    let (text, paused) = &next;
    let result = tray
        .status
        .set_text(text)
        .and_then(|()| tray.pause.set_checked(*paused))
        .and_then(|()| tray.icon.set_tooltip(Some(format!("xrpc: {text}"))))
        .and_then(|()| {
            if shown.1 == *paused {
                return Ok(());
            }
            tray.icon.set_icon_templated(Some(image(*paused)))
        });
    if let Err(error) = result {
        log::warn!("could not update the tray: {error}");
    }
    *shown = next;
}
