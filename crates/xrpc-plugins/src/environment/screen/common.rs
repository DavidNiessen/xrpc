//! What the readers of the systems share. There is none on Linux.
#![cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]

use std::sync::atomic::{AtomicU64, Ordering};

use super::{Element, Role};

pub const MAX_ELEMENTS: usize = 3000;
const MAX_TEXT: usize = 300;

pub fn shorten(text: String) -> String {
    match text.char_indices().nth(MAX_TEXT) {
        Some((end, _)) => text[..end].to_owned(),
        None => text,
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
    fn keeps_what_tells_something() {
        let mut other = element(1, "");
        other.role = Role::Other;
        assert!(!is_telling(&other));
        assert!(is_telling(&element(1, "")));
        assert_eq!(shorten("ä".repeat(400)).chars().count(), MAX_TEXT);
    }
}
