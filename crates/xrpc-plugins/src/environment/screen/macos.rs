//! The accessibility interface. The user has to allow it once in the system
//! settings, under Privacy & Security > Accessibility.

use std::{
    collections::HashMap,
    ffi::c_void,
    ptr::NonNull,
    time::{Duration, Instant},
};

use objc2_application_services::{
    AXCopyMultipleAttributeOptions, AXError, AXIsProcessTrustedWithOptions, AXUIElement, AXValue,
    AXValueType, kAXTrustedCheckOptionPrompt,
};
use objc2_core_foundation::{
    CFArray, CFBoolean, CFDictionary, CFNumber, CFRetained, CFString, CFType, CGPoint, CGSize,
};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use xrpc_core::engine::process_key;

use super::{
    Answer, Element, ElementValue, ReadableApp, Role, Screen, ScreenState, Source,
    common::{MAX_ELEMENTS, Pace, is_telling, new_id, shorten},
};

const ATTRIBUTES: [&str; 10] = [
    "AXRole",
    "AXSubrole",
    "AXTitle",
    "AXDescription",
    "AXValue",
    "AXMinValue",
    "AXMaxValue",
    "AXPosition",
    "AXSize",
    "AXChildren",
];
const MAX_DEPTH: usize = 60;
/// For one question to the program, in seconds.
const TIMEOUT: f32 = 1.0;
/// For all elements of a refresh.
const BUDGET: Duration = Duration::from_secs(3);

pub struct Window {
    elements: HashMap<u64, CFRetained<AXUIElement>>,
    attributes: CFRetained<CFArray<CFString>>,
    system: System,
    app: &'static ReadableApp,
}

/// The attributes of one element, in the order of [`ATTRIBUTES`].
struct Values(CFRetained<CFArray<CFType>>);

impl Values {
    fn get(&self, name: &str) -> Option<CFRetained<CFType>> {
        let index = ATTRIBUTES.iter().position(|other| *other == name)?;
        self.0.get(index)
    }

    fn text(&self, name: &str) -> Option<String> {
        let text = self.get(name)?.downcast::<CFString>().ok()?;
        Some(shorten(text.to_string()))
    }

    fn number(&self, name: &str) -> Option<f64> {
        let value = self.get(name)?;
        if let Some(flag) = value.downcast_ref::<CFBoolean>() {
            return Some(f64::from(u8::from(flag.as_bool())));
        }
        value
            .downcast_ref::<CFNumber>()?
            .as_f64()
            .filter(|number| number.is_finite())
    }

    /// A point or a size. Attributes that are missing come as an error instead.
    fn pair<T: Default>(&self, name: &str, kind: AXValueType) -> Option<T> {
        let value = self.get(name)?.downcast::<AXValue>().ok()?;
        let mut pair = T::default();
        // SAFETY: `kind` belongs to `T`, and the call checks that the value is of that kind.
        let filled = unsafe { value.value(kind, NonNull::from(&mut pair).cast::<c_void>()) };
        filled.then_some(pair)
    }

    fn children(&self) -> Vec<CFRetained<AXUIElement>> {
        let Some(list) = self
            .get("AXChildren")
            .and_then(|value| value.downcast::<CFArray>().ok())
        else {
            return Vec::new();
        };
        // SAFETY: arrays of the accessibility interface hold objects of Core Foundation.
        let list = unsafe { CFRetained::cast_unchecked::<CFArray<CFType>>(list) };
        list.iter()
            .filter_map(|child| child.downcast::<AXUIElement>().ok())
            .collect()
    }

    fn is_secret(&self) -> bool {
        self.text("AXSubrole").as_deref() == Some("AXSecureTextField")
    }

    fn is_list(&self) -> bool {
        self.text("AXRole").is_some_and(|role| {
            ["AXTable", "AXOutline", "AXList", "AXBrowser", "AXRow"].contains(&role.as_str())
        })
    }

    fn describe(&self, id: u64) -> Element {
        let role = match self.text("AXRole").as_deref() {
            Some("AXStaticText") => Role::Text,
            Some("AXButton" | "AXCheckBox" | "AXRadioButton") => Role::Button,
            Some("AXSlider") => Role::Slider,
            Some("AXImage") => Role::Image,
            Some("AXTextField" | "AXTextArea") => Role::Input,
            Some("AXPopUpButton" | "AXComboBox" | "AXMenuButton") => Role::Choice,
            _ => Role::Other,
        };
        let filled = |name| self.text(name).filter(|text| !text.is_empty());
        let shown = filled("AXValue");
        let name = filled("AXTitle").or_else(|| filled("AXDescription"));
        let is_slider = role == Role::Slider;
        let limit = |name| is_slider.then(|| self.number(name)).flatten();
        let place = self
            .pair::<CGPoint>("AXPosition", AXValueType::CGPoint)
            .unwrap_or_default();
        let size = self
            .pair::<CGSize>("AXSize", AXValueType::CGSize)
            .unwrap_or_default();
        Element {
            id,
            role,
            // Plain text has no title on this system, only a value.
            name: match role {
                Role::Text | Role::Input => shown.clone().or(name),
                _ => name,
            }
            .unwrap_or_default(),
            value: match role {
                Role::Slider => self.number("AXValue").map(ElementValue::Number),
                Role::Text | Role::Input | Role::Choice => shown.map(ElementValue::Text),
                _ => None,
            },
            min: limit("AXMinValue"),
            max: limit("AXMaxValue"),
            checked: (role == Role::Button)
                .then(|| self.number("AXValue"))
                .flatten()
                .map(|state| state == 1.0),
            x: place.x.round() as i32,
            y: place.y.round() as i32,
            width: size.width.round() as i32,
            height: size.height.round() as i32,
        }
    }
}

impl Source for Window {
    fn open(app: &'static ReadableApp) -> Result<Self, String> {
        let names = ATTRIBUTES.map(CFString::from_static_str);
        Ok(Self {
            elements: HashMap::new(),
            attributes: CFArray::from_retained_objects(&names),
            system: System::new().map_err(|error| error.to_string())?,
            app,
        })
    }

    fn read(&mut self) -> Answer {
        self.elements.clear();
        if !access(false) {
            return Ok(Screen::without_elements(ScreenState::Denied));
        }
        let mut pace = Pace::start();
        let mut elements = Vec::new();
        let mut found = false;
        for window in self.windows() {
            found = true;
            self.collect(&window, 0, &mut pace, &mut elements);
        }
        if found && elements.is_empty() {
            return Err(format!("{} does not answer", self.app.id));
        }
        Ok(Screen {
            state: if found {
                ScreenState::Ready
            } else {
                ScreenState::Closed
            },
            elements,
        })
    }

    fn refresh(&mut self, ids: &[u64]) -> Answer {
        if !access(false) {
            return Ok(Screen::without_elements(ScreenState::Denied));
        }
        let deadline = Instant::now() + BUDGET;
        let elements = ids
            .iter()
            .take_while(|_| Instant::now() < deadline)
            .filter_map(|id| {
                let values = self.values(self.elements.get(id)?)?;
                (!values.is_secret()).then(|| values.describe(*id))
            })
            .collect::<Vec<_>>();
        let closed = elements.is_empty() && self.windows().is_empty();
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
    fn processes(&mut self) -> Vec<i32> {
        let kind = ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet);
        self.system
            .refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
        self.system
            .processes()
            .iter()
            .filter(|(_, process)| {
                let name = process.exe().and_then(|path| path.file_name());
                process_key(&name.unwrap_or(process.name()).to_string_lossy()) == self.app.program
            })
            .filter_map(|(pid, _)| i32::try_from(pid.as_u32()).ok())
            .collect()
    }

    /// Windows of the program with the right title, the minimised ones included.
    fn windows(&mut self) -> Vec<CFRetained<AXUIElement>> {
        let mut windows = Vec::new();
        for pid in self.processes() {
            // SAFETY: a process that is gone only makes the calls below fail.
            let program = unsafe {
                let program = AXUIElement::new_application(pid);
                program.set_messaging_timeout(TIMEOUT);
                program
            };
            let Some(children) = self.values(&program).map(|values| values.children()) else {
                continue;
            };
            windows.extend(children.into_iter().filter(|child| {
                self.values(child).is_some_and(|values| {
                    values.text("AXRole").as_deref() == Some("AXWindow")
                        && values.text("AXTitle").as_deref() == Some(self.app.window)
                })
            }));
        }
        windows
    }

    fn values(&self, element: &AXUIElement) -> Option<Values> {
        let mut values: *const CFArray = std::ptr::null();
        // SAFETY: `values` is a local variable, and on success it holds an array that is ours.
        unsafe {
            element.set_messaging_timeout(TIMEOUT);
            let error = element.copy_multiple_attribute_values(
                self.attributes.as_opaque(),
                AXCopyMultipleAttributeOptions::empty(),
                NonNull::from(&mut values),
            );
            let values = NonNull::new(values.cast_mut())?;
            let values = CFRetained::from_raw(values);
            (error == AXError::Success)
                .then(|| Values(CFRetained::cast_unchecked::<CFArray<CFType>>(values)))
        }
    }

    fn collect(
        &mut self,
        element: &CFRetained<AXUIElement>,
        depth: usize,
        pace: &mut Pace,
        list: &mut Vec<Element>,
    ) {
        if depth > MAX_DEPTH {
            return;
        }
        let Some(values) = self.values(element) else {
            return;
        };
        if values.is_secret() || values.is_list() {
            return;
        }
        if depth > 0 {
            let id = new_id();
            let found = values.describe(id);
            if is_telling(&found) {
                self.elements.insert(id, element.clone());
                list.push(found);
            }
        }
        for child in values.children() {
            self.collect(&child, depth + 1, pace, list);
            if list.len() >= MAX_ELEMENTS || !pace.go_on() {
                return;
            }
        }
    }
}

pub fn access(ask: bool) -> bool {
    // SAFETY: the key is a constant of the system and its value a boolean, as documented.
    unsafe {
        let options = CFDictionary::<CFString, CFBoolean>::from_slices(
            &[kAXTrustedCheckOptionPrompt],
            &[CFBoolean::new(ask)],
        );
        AXIsProcessTrustedWithOptions(Some(options.as_opaque()))
    }
}
