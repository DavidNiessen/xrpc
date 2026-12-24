//! UI Automation.

use std::collections::HashMap;

use windows::{
    Win32::{
        Foundation::{HWND, LPARAM},
        System::{
            Com::{
                CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
                CoUninitialize,
            },
            Variant::VARIANT,
        },
        UI::{
            Accessibility::{
                CUIAutomation8, IUIAutomation2, IUIAutomationCacheRequest, IUIAutomationElement,
                IUIAutomationTreeWalker, TreeScope_Element, UIA_BoundingRectanglePropertyId,
                UIA_ButtonControlTypeId, UIA_CheckBoxControlTypeId, UIA_ComboBoxControlTypeId,
                UIA_ControlTypePropertyId, UIA_DataGridControlTypeId, UIA_DataItemControlTypeId,
                UIA_EditControlTypeId, UIA_ImageControlTypeId, UIA_IsPasswordPropertyId,
                UIA_ListControlTypeId, UIA_ListItemControlTypeId, UIA_NamePropertyId,
                UIA_NativeWindowHandlePropertyId, UIA_PROPERTY_ID, UIA_RadioButtonControlTypeId,
                UIA_RangeValueMaximumPropertyId, UIA_RangeValueMinimumPropertyId,
                UIA_RangeValueValuePropertyId, UIA_SliderControlTypeId, UIA_TableControlTypeId,
                UIA_TextControlTypeId, UIA_ToggleToggleStatePropertyId, UIA_TreeControlTypeId,
                UIA_TreeItemControlTypeId, UIA_ValueValuePropertyId,
            },
            WindowsAndMessaging::{EnumWindows, GetWindowTextW, IsWindowVisible},
        },
    },
    core::{BOOL, BSTR},
};

use super::{
    Answer, Element, ElementValue, ReadableApp, Role, Screen, ScreenState, Source,
    common::{MAX_ELEMENTS, Pace, is_telling, new_id, shorten},
};
use crate::environment::platform::process_name;

const PROPERTIES: [UIA_PROPERTY_ID; 10] = [
    UIA_NamePropertyId,
    UIA_ControlTypePropertyId,
    UIA_BoundingRectanglePropertyId,
    UIA_NativeWindowHandlePropertyId,
    UIA_IsPasswordPropertyId,
    UIA_ValueValuePropertyId,
    UIA_RangeValueValuePropertyId,
    UIA_RangeValueMinimumPropertyId,
    UIA_RangeValueMaximumPropertyId,
    UIA_ToggleToggleStatePropertyId,
];
const MAX_DEPTH: usize = 60;

/// Ends the use of COM on this thread after everything that needs it is gone.
struct Com;

impl Drop for Com {
    fn drop(&mut self) {
        // SAFETY: only made after a successful `CoInitializeEx` on the same thread.
        unsafe { CoUninitialize() };
    }
}

/// The order of the fields is the order in which they are dropped.
pub struct Window {
    elements: HashMap<u64, IUIAutomationElement>,
    walker: IUIAutomationTreeWalker,
    request: IUIAutomationCacheRequest,
    automation: IUIAutomation2,
    app: &'static ReadableApp,
    _com: Com,
}

fn message(error: windows::core::Error) -> String {
    error.message()
}

/// Windows of the program with the right title, the minimised ones included.
fn windows_of(app: &ReadableApp) -> Vec<HWND> {
    unsafe extern "system" fn collect(window: HWND, list: LPARAM) -> BOOL {
        // SAFETY: `list` is the vector below, which outlives the call to `EnumWindows`.
        let list = unsafe { &mut *(list.0 as *mut Vec<HWND>) };
        list.push(window);
        true.into()
    }
    let mut all: Vec<HWND> = Vec::new();
    // SAFETY: the callback only runs during the call and gets a valid pointer.
    let _ = unsafe { EnumWindows(Some(collect), LPARAM(&raw mut all as isize)) };
    all.retain(|&window| {
        let mut title = [0u16; 256];
        // SAFETY: reads the title of a window handle into a local buffer.
        let (visible, length) =
            unsafe { (IsWindowVisible(window), GetWindowTextW(window, &mut title)) };
        visible.as_bool()
            && String::from_utf16_lossy(&title[..length as usize]) == app.window
            && process_name(window).as_deref() == Some(app.program)
    });
    all
}

impl Source for Window {
    fn open(app: &'static ReadableApp) -> Result<Self, String> {
        // SAFETY: this thread belongs to the reader and stays in one apartment.
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .map_err(message)?;
            let com = Com;
            let automation: IUIAutomation2 =
                CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).map_err(message)?;
            // A program that hangs would otherwise block for up to 20 seconds.
            automation.SetConnectionTimeout(1000).map_err(message)?;
            automation.SetTransactionTimeout(2000).map_err(message)?;
            let view = automation.RawViewCondition().map_err(message)?;
            let request = automation.CreateCacheRequest().map_err(message)?;
            for property in PROPERTIES {
                request.AddProperty(property).map_err(message)?;
            }
            request.SetTreeScope(TreeScope_Element).map_err(message)?;
            request.SetTreeFilter(&view).map_err(message)?;
            Ok(Self {
                elements: HashMap::new(),
                walker: automation.CreateTreeWalker(&view).map_err(message)?,
                request,
                automation,
                app,
                _com: com,
            })
        }
    }

    fn read(&mut self) -> Answer {
        self.elements.clear();
        let windows = windows_of(self.app);
        let mut elements = Vec::new();
        let mut failure = None;
        let mut pace = Pace::start();
        for &window in &windows {
            // SAFETY: the handle may be stale by now, which is an error and nothing worse.
            let root = unsafe {
                self.automation
                    .ElementFromHandleBuildCache(window, &self.request)
            };
            match root {
                Ok(root) => self.collect(&root, 0, &mut pace, &mut elements),
                Err(error) => failure = Some(message(error)),
            }
        }
        match failure {
            Some(error) if elements.is_empty() => Err(error),
            _ if windows.is_empty() => Ok(Screen::without_elements(ScreenState::Closed)),
            _ => Ok(Screen {
                state: ScreenState::Ready,
                elements,
            }),
        }
    }

    fn refresh(&mut self, ids: &[u64]) -> Answer {
        let elements = ids
            .iter()
            .filter_map(|id| {
                let element = self.elements.get(id)?;
                // SAFETY: the element comes from this thread. One that is gone is an error.
                let fresh = unsafe { element.BuildUpdatedCache(&self.request) }.ok()?;
                (!is_secret(&fresh)).then(|| describe(*id, &fresh))
            })
            .collect::<Vec<_>>();
        let closed = elements.is_empty() && windows_of(self.app).is_empty();
        Ok(Screen {
            state: if closed {
                ScreenState::Closed
            } else {
                ScreenState::Ready
            },
            elements,
        })
    }
}

impl Window {
    /// Goes from element to element instead of asking for all of them at once. That
    /// leaves the program time in between, and what is left out is never touched.
    fn collect(
        &mut self,
        element: &IUIAutomationElement,
        depth: usize,
        pace: &mut Pace,
        list: &mut Vec<Element>,
    ) {
        if depth > MAX_DEPTH || is_secret(element) || is_list(element) {
            return;
        }
        // A window inside the window, for example the browser of rekordbox.
        let is_nested = number(element, UIA_NativeWindowHandlePropertyId).is_some_and(|n| n != 0.0);
        if depth > 0 && is_nested {
            return;
        }
        if depth > 0 {
            let id = new_id();
            let found = describe(id, element);
            if is_telling(&found) {
                self.elements.insert(id, element.clone());
                list.push(found);
            }
        }
        // SAFETY: the elements come from this thread. The end of the list is an error here.
        let mut next = unsafe {
            self.walker
                .GetFirstChildElementBuildCache(element, &self.request)
        };
        while let Ok(child) = next {
            self.collect(&child, depth + 1, pace, list);
            if list.len() >= MAX_ELEMENTS || !pace.go_on() {
                return;
            }
            // SAFETY: as above.
            next = unsafe {
                self.walker
                    .GetNextSiblingElementBuildCache(&child, &self.request)
            };
        }
    }
}

/// `None` if the element does not have the property.
fn property(element: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> Option<VARIANT> {
    // SAFETY: only reads what the request has fetched.
    unsafe { element.GetCachedPropertyValueEx(id, true) }.ok()
}

fn number(element: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> Option<f64> {
    f64::try_from(&property(element, id)?)
        .ok()
        .filter(|number| number.is_finite())
}

fn text(element: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> Option<String> {
    let text = BSTR::try_from(&property(element, id)?).ok()?;
    Some(shorten(text.to_string()))
}

fn is_secret(element: &IUIAutomationElement) -> bool {
    // SAFETY: only reads what the request has fetched.
    unsafe { element.CachedIsPassword() }.is_ok_and(|answer| answer.as_bool())
}

fn is_list(element: &IUIAutomationElement) -> bool {
    // SAFETY: only reads what the request has fetched.
    unsafe { element.CachedControlType() }.is_ok_and(|kind| {
        [
            UIA_ListControlTypeId,
            UIA_ListItemControlTypeId,
            UIA_TreeControlTypeId,
            UIA_TreeItemControlTypeId,
            UIA_TableControlTypeId,
            UIA_DataGridControlTypeId,
            UIA_DataItemControlTypeId,
        ]
        .contains(&kind)
    })
}

#[allow(non_upper_case_globals)] // The names of the system.
fn describe(id: u64, element: &IUIAutomationElement) -> Element {
    // SAFETY: only reads what the request has fetched.
    let (kind, place) = unsafe {
        (
            element.CachedControlType().unwrap_or_default(),
            element.CachedBoundingRectangle().unwrap_or_default(),
        )
    };
    let role = match kind {
        UIA_TextControlTypeId => Role::Text,
        UIA_ButtonControlTypeId | UIA_CheckBoxControlTypeId | UIA_RadioButtonControlTypeId => {
            Role::Button
        }
        UIA_SliderControlTypeId => Role::Slider,
        UIA_ImageControlTypeId => Role::Image,
        UIA_EditControlTypeId => Role::Input,
        UIA_ComboBoxControlTypeId => Role::Choice,
        _ => Role::Other,
    };
    let checked = (role == Role::Button)
        .then(|| number(element, UIA_ToggleToggleStatePropertyId))
        .flatten()
        .map(|state| state == 1.0);
    let value = match role {
        Role::Slider => number(element, UIA_RangeValueValuePropertyId).map(ElementValue::Number),
        Role::Text | Role::Input | Role::Choice => {
            text(element, UIA_ValueValuePropertyId).map(ElementValue::Text)
        }
        _ => None,
    };
    let limit = |id| {
        (role == Role::Slider)
            .then(|| number(element, id))
            .flatten()
    };
    Element {
        id,
        role,
        name: text(element, UIA_NamePropertyId).unwrap_or_default(),
        value,
        min: limit(UIA_RangeValueMinimumPropertyId),
        max: limit(UIA_RangeValueMaximumPropertyId),
        checked,
        x: place.left,
        y: place.top,
        width: place.right - place.left,
        height: place.bottom - place.top,
    }
}

/// Windows has no switch for this.
pub fn access(_: bool) -> bool {
    true
}
