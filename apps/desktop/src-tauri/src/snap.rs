//! Snap layouts of Windows 11 for a title bar drawn by the web view.
//!
//! Windows shows them where a window answers a hit test with "maximise button".
//! The web view covers the whole window and would never do that, so an invisible
//! child window lies above the button, as in Windows Terminal. It passes on what
//! the mouse does, since the web view does not see it there any more.

use std::cell::Cell;

use tauri::{Emitter, WebviewWindow};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            Input::KeyboardAndMouse::{TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT, TrackMouseEvent},
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, FindWindowExW, GWLP_USERDATA, GetWindowLongPtrW,
                HTMAXBUTTON, HWND_TOP, LWA_ALPHA, RegisterClassW, SW_HIDE, SWP_NOACTIVATE,
                SWP_SHOWWINDOW, SetLayeredWindowAttributes, SetWindowLongPtrW, SetWindowPos,
                ShowWindow, WINDOW_EX_STYLE, WM_NCDESTROY, WM_NCHITTEST, WM_NCLBUTTONDBLCLK,
                WM_NCLBUTTONDOWN, WM_NCLBUTTONUP, WM_NCMOUSELEAVE, WM_NCMOUSEMOVE, WNDCLASSW,
                WS_CHILD, WS_EX_LAYERED, WS_EX_NOREDIRECTIONBITMAP,
            },
        },
    },
    core::{PCWSTR, w},
};

const CLASS: PCWSTR = w!("xrpc-maximize-area");

struct Area {
    window: WebviewWindow,
    hovered: Cell<bool>,
    pressed: Cell<bool>,
}

impl Area {
    /// Tells the interface how to draw its button.
    fn report(&self) {
        let state = match (self.pressed.get(), self.hovered.get()) {
            (true, _) => Some("active"),
            (false, true) => Some("hover"),
            (false, false) => None,
        };
        let _ = self.window.emit("maximize-button", state);
    }

    fn toggle(&self) {
        let maximized = self.window.is_maximized().unwrap_or_default();
        let result = if maximized {
            self.window.unmaximize()
        } else {
            self.window.maximize()
        };
        if let Err(error) = result {
            log::warn!("could not maximise the window: {error}");
        }
    }
}

unsafe extern "system" fn procedure(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: the pointer is set right after the window is created, lives until
    // WM_NCDESTROY and is only used on the thread of the window.
    let area = unsafe { (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Area).as_ref() };
    let Some(area) = area else {
        // SAFETY: passes the arguments on unchanged.
        return unsafe { DefWindowProcW(hwnd, message, wparam, lparam) };
    };
    match message {
        WM_NCHITTEST => return LRESULT(HTMAXBUTTON as isize),
        WM_NCMOUSEMOVE => {
            if !area.hovered.replace(true) {
                let mut track = TRACKMOUSEEVENT {
                    cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE | TME_NONCLIENT,
                    hwndTrack: hwnd,
                    dwHoverTime: 0,
                };
                // SAFETY: `track` is valid for the call.
                let _ = unsafe { TrackMouseEvent(&raw mut track) };
                area.report();
            }
        }
        WM_NCMOUSELEAVE => {
            area.hovered.set(false);
            area.pressed.set(false);
            area.report();
        }
        WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
            area.pressed.set(true);
            area.report();
            return LRESULT(0);
        }
        WM_NCLBUTTONUP => {
            if area.pressed.replace(false) {
                area.report();
                area.toggle();
            }
            return LRESULT(0);
        }
        WM_NCDESTROY => {
            // SAFETY: the pointer came from `Box::into_raw` and is not used again.
            unsafe {
                let area = SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0) as *mut Area;
                drop(Box::from_raw(area));
            }
        }
        _ => {}
    }
    // SAFETY: passes the arguments on unchanged.
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}

/// SAFETY: has to run on the thread of the window.
unsafe fn create(window: &WebviewWindow) -> windows::core::Result<()> {
    let parent = window
        .hwnd()
        .map_err(|_| windows::core::Error::from_thread())?;
    unsafe {
        let instance = GetModuleHandleW(None)?.into();
        let class = WNDCLASSW {
            lpfnWndProc: Some(procedure),
            hInstance: instance,
            lpszClassName: CLASS,
            ..Default::default()
        };
        // Fails for every window after the first, because the class exists already.
        RegisterClassW(&raw const class);
        let style: WINDOW_EX_STYLE = WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP;
        let hwnd = CreateWindowExW(
            style,
            CLASS,
            None,
            WS_CHILD,
            0,
            0,
            0,
            0,
            Some(parent),
            None,
            Some(instance),
            None,
        )?;
        let area = Area {
            window: window.clone(),
            hovered: Cell::new(false),
            pressed: Cell::new(false),
        };
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, Box::into_raw(Box::new(area)) as isize);
        SetLayeredWindowAttributes(hwnd, Default::default(), 255, LWA_ALPHA)
    }
}

pub fn attach(window: &WebviewWindow) {
    let target = window.clone();
    let result = window.run_on_main_thread(move || {
        // SAFETY: this is the thread of the window.
        if let Err(error) = unsafe { create(&target) } {
            log::warn!("no snap layouts: {error}");
        }
    });
    if let Err(error) = result {
        log::warn!("no snap layouts: {error}");
    }
}

/// Moves the area to where the button is, in CSS pixels, or hides it.
pub fn set_area(window: &WebviewWindow, area: Option<[f64; 4]>) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        let (Ok(parent), Ok(scale)) = (target.hwnd(), target.scale_factor()) else {
            return;
        };
        // SAFETY: plain calls with handles of this process.
        unsafe {
            let Ok(hwnd) = FindWindowExW(Some(parent), None, CLASS, None) else {
                return;
            };
            let Some(area) = area else {
                let _ = ShowWindow(hwnd, SW_HIDE);
                return;
            };
            let [x, y, width, height] = area.map(|side| (side * scale).round() as i32);
            let flags = SWP_NOACTIVATE | SWP_SHOWWINDOW;
            let _ = SetWindowPos(hwnd, Some(HWND_TOP), x, y, width, height, flags);
        }
    });
}
