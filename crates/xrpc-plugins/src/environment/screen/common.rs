//! What the readers of the systems share. There is none on Linux.
#![cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]

use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

use super::{Element, Role};

pub const MAX_ELEMENTS: usize = 3000;
const MAX_TEXT: usize = 300;

pub fn shorten(text: String) -> String {
    match text.char_indices().nth(MAX_TEXT) {
        Some((end, _)) => text[..end].to_owned(),
        None => text,
    }
}

/// How long to ask without a break. A program answers on the thread that also
/// draws its window, so a long series of questions would make it stutter.
const BITE: Duration = Duration::from_millis(5);
/// For a whole window, breaks included.
const BUDGET: Duration = Duration::from_secs(6);

/// Spreads the questions over time: for every moment of work the program gets at
/// least as long to itself.
pub struct Pace {
    started: Instant,
    bite: Instant,
}

impl Pace {
    pub fn start() -> Self {
        let now = Instant::now();
        Self {
            started: now,
            bite: now,
        }
    }

    /// Takes a break when it is time for one. `false` once the time is up.
    pub fn go_on(&mut self) -> bool {
        let worked = self.bite.elapsed();
        if worked >= BITE {
            std::thread::sleep(worked);
            self.bite = Instant::now();
        }
        self.started.elapsed() < BUDGET
    }
}

/// An id that no element had before, also not in an earlier thread.
pub fn new_id() -> u64 {
    static LAST: AtomicU64 = AtomicU64::new(0);
    LAST.fetch_add(1, Ordering::Relaxed) + 1
}

/// Whether a plugin could learn anything from the element.
pub fn is_telling(element: &Element) -> bool {
    match element.role {
        Role::Other => !element.name.is_empty(),
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::{super::tests::element, *};

    #[test]
    fn leaves_the_program_time() {
        let mut pace = Pace::start();
        let started = Instant::now();
        std::thread::sleep(BITE);
        assert!(pace.go_on());
        assert!(started.elapsed() >= BITE * 2);

        pace.started = started.checked_sub(BUDGET).unwrap();
        assert!(!pace.go_on());
    }

    #[test]
    fn keeps_what_tells_something() {
        let mut other = element(1, "");
        other.role = Role::Other;
        assert!(!is_telling(&other));
        assert!(is_telling(&element(1, "")));
        assert_eq!(shorten("ä".repeat(400)).chars().count(), MAX_TEXT);
    }
}
