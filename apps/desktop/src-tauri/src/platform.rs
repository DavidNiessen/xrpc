//! What the title bar has to know about the system.

use semver::{BuildMetadata, Version};
use serde::Serialize;
use tauri::{AppHandle, Manager};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TitleButton {
    Minimize,
    Maximize,
    Close,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Platform {
    #[ts(type = "'windows' | 'macos' | 'linux'")]
    pub os: &'static str,
    pub arch: &'static str,
    pub version: String,
    /// Name of the desktop, on Linux.
    pub desktop: Option<String>,
    /// Buttons of the title bar on each side. Empty on macOS, which draws its own.
    pub left: Vec<TitleButton>,
    pub right: Vec<TitleButton>,
    /// Whether the window draws round corners itself.
    pub rounded: bool,
}

/// GNOME's notation, for example `appmenu:minimize,maximize,close`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn parse_layout(layout: &str) -> (Vec<TitleButton>, Vec<TitleButton>) {
    let side = |names: &str| {
        names
            .split(',')
            .filter_map(|name| match name.trim() {
                "minimize" => Some(TitleButton::Minimize),
                "maximize" => Some(TitleButton::Maximize),
                "close" => Some(TitleButton::Close),
                _ => None,
            })
            .collect()
    };
    let (left, right) = layout.split_once(':').unwrap_or(("", layout));
    (side(left), side(right))
}

/// Tiling desktops give windows square corners and no shadow.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn has_round_windows(desktop: &str) -> bool {
    const FLOATING: [&str; 9] = [
        "gnome", "kde", "xfce", "cinnamon", "mate", "budgie", "pantheon", "unity", "cosmic",
    ];
    desktop
        .to_lowercase()
        .split(':')
        .any(|name| FLOATING.iter().any(|known| name.contains(known)))
}

#[cfg(target_os = "linux")]
async fn button_layout() -> Option<String> {
    use zbus::{Connection, OwnedVariant, Proxy};
    let connection = Connection::session().await.ok()?;
    let proxy = Proxy::new(
        &connection,
        "org.freedesktop.portal.Desktop",
        "/org/freedesktop/portal/desktop",
        "org.freedesktop.portal.Settings",
    )
    .await
    .ok()?;
    let key = ("org.gnome.desktop.wm.preferences", "button-layout");
    let value: OwnedVariant = proxy.call("ReadOne", &key).await.ok()?;
    String::try_from(value)
        .ok()
        .filter(|layout| layout.contains("close"))
}

/// The version with the build behind a plus sign, unless it is a release.
pub fn version(app: &AppHandle) -> Version {
    let mut version = app.package_info().version.clone();
    version.build = BuildMetadata::new(env!("XRPC_BUILD_ID")).unwrap_or_default();
    version
}

impl Platform {
    pub fn detect(app: &AppHandle) -> Self {
        #[cfg_attr(windows, allow(unused_mut))]
        let mut platform = Self {
            os: std::env::consts::OS,
            arch: std::env::consts::ARCH,
            version: version(app).to_string(),
            desktop: None,
            left: Vec::new(),
            right: vec![
                TitleButton::Minimize,
                TitleButton::Maximize,
                TitleButton::Close,
            ],
            rounded: false,
        };
        #[cfg(target_os = "macos")]
        platform.right.clear();
        #[cfg(target_os = "linux")]
        {
            platform.desktop = std::env::var("XDG_CURRENT_DESKTOP").ok();
            platform.rounded = platform.desktop.as_deref().is_some_and(has_round_windows);
            let layout = async {
                tokio::time::timeout(std::time::Duration::from_millis(500), button_layout()).await
            };
            if let Ok(Some(layout)) = tauri::async_runtime::block_on(layout) {
                (platform.left, platform.right) = parse_layout(&layout);
            }
        }
        platform
    }

    pub fn get(app: &AppHandle) -> Self {
        app.state::<Self>().inner().clone()
    }
}

#[cfg(test)]
mod tests {
    use super::{TitleButton::*, *};

    #[test]
    fn reads_the_layout_of_gnome() {
        assert_eq!(parse_layout("appmenu:close"), (vec![], vec![Close]));
        assert_eq!(
            parse_layout("close,minimize,maximize:"),
            (vec![Close, Minimize, Maximize], vec![])
        );
    }

    #[test]
    fn tiling_desktops_stay_square() {
        assert!(has_round_windows("ubuntu:GNOME"));
        assert!(!has_round_windows("sway"));
        assert!(!has_round_windows("Hyprland"));
    }
}
