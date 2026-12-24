//! Linux has such an interface too, but no program in the list runs there.

use super::{Answer, ReadableApp, Screen, ScreenState, Source};

pub struct Window;

impl Source for Window {
    fn open(_: &'static ReadableApp) -> Result<Self, String> {
        Ok(Self)
    }

    fn read(&mut self) -> Answer {
        Ok(Screen::without_elements(ScreenState::Closed))
    }

    fn refresh(&mut self, _: &[u64]) -> Answer {
        self.read()
    }
}

pub fn access(_: bool) -> bool {
    true
}
