//! Decides which of the active sources is shown.

use std::collections::BTreeSet;

use chrono::{DateTime, Datelike, Local, NaiveTime, TimeZone};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{
    presence::{PresenceButton, PresenceTemplate},
    render::{RenderClock, RenderedPresence, render_presence},
    template::Variables,
};

/// Hours in which a source may be shown. A range that ends before it starts
/// runs past midnight and belongs to the day it starts on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct Schedule {
    /// 0 is Monday. Empty means every day.
    pub days: BTreeSet<u8>,
    /// `HH:MM`
    pub from: String,
    pub to: String,
}

impl Schedule {
    pub fn contains(&self, now: DateTime<Local>) -> bool {
        let parse = |text: &str| NaiveTime::parse_from_str(text, "%H:%M").ok();
        let (Some(from), Some(to)) = (parse(&self.from), parse(&self.to)) else {
            return false;
        };
        let time = now.time();
        let today = now.weekday().num_days_from_monday() as u8;
        let on = |day: u8| self.days.is_empty() || self.days.contains(&day);
        if from < to {
            on(today) && time >= from && time < to
        } else {
            (on(today) && time >= from) || (on((today + 6) % 7) && time < to)
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
#[ts(export)]
pub struct Conditions {
    /// Show only while one of these programs runs. Empty means no such condition.
    pub processes: Vec<String>,
    pub schedule: Option<Schedule>,
}

/// Name without folder, `.exe` and case, so that settings work on every system.
pub fn process_key(name: &str) -> String {
    let name = name
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .to_lowercase();
    name.strip_suffix(".exe").map(str::to_owned).unwrap_or(name)
}

impl Conditions {
    /// `running` holds names as returned by [`process_key`].
    pub fn met(&self, now: DateTime<Local>, running: &BTreeSet<String>) -> bool {
        (self.processes.is_empty()
            || self
                .processes
                .iter()
                .any(|name| running.contains(&process_key(name))))
            && self
                .schedule
                .as_ref()
                .is_none_or(|schedule| schedule.contains(now))
    }
}

/// Something that wants to be shown right now.
#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub id: String,
    pub template: PresenceTemplate,
    pub variables: Variables,
    /// When it became active, in Unix milliseconds.
    pub since: i64,
    /// Whether an empty row of buttons gets the default one.
    pub promote: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "mode", rename_all = "camelCase")]
#[ts(export)]
pub enum Selection {
    /// The first active source in the user's order.
    #[default]
    Priority,
    /// Active sources take turns.
    Rotate { seconds: u32 },
}

#[derive(Debug, Default)]
pub struct Arbiter {
    current: Option<String>,
    shown_since: i64,
}

impl Arbiter {
    /// `candidates` are in the user's order. A pinned source wins while it is active.
    pub fn select<'a>(
        &mut self,
        candidates: &'a [Candidate],
        selection: Selection,
        pinned: Option<&str>,
        now: i64,
    ) -> Option<&'a Candidate> {
        let index_of = |id: &str| candidates.iter().position(|candidate| candidate.id == id);
        let current = self.current.as_deref().and_then(index_of);
        let turn_over = match selection {
            Selection::Priority => false,
            Selection::Rotate { seconds } => {
                now - self.shown_since >= i64::from(seconds.max(5)) * 1000
            }
        };
        let next = match (pinned.and_then(index_of), selection, current) {
            (Some(pinned), ..) => pinned,
            (None, Selection::Rotate { .. }, Some(current)) => {
                (current + usize::from(turn_over)) % candidates.len()
            }
            _ => 0,
        };
        let chosen = candidates.get(next);
        let id = chosen.map(|candidate| candidate.id.clone());
        if turn_over || id != self.current {
            self.shown_since = now;
        }
        self.current = id;
        chosen
    }
}

/// Unix milliseconds of the most recent local midnight.
pub fn midnight(now: DateTime<Local>) -> i64 {
    now.date_naive()
        .and_hms_opt(0, 0, 0)
        .and_then(|start| Local.from_local_datetime(&start).earliest())
        .unwrap_or(now)
        .timestamp_millis()
}

pub const HOMEPAGE: &str = "https://xrpc.niessen.dev";

/// Shown when neither the user nor the plugin has any buttons to show.
pub fn promotion_button() -> PresenceButton {
    PresenceButton {
        label: "Get xrpc".into(),
        url: HOMEPAGE.into(),
    }
}

pub fn render_candidate(
    candidate: &Candidate,
    builtins: &Variables,
    now: DateTime<Local>,
) -> RenderedPresence {
    let mut variables = builtins.clone();
    variables.extend(candidate.variables.clone());
    let clock = RenderClock {
        since: candidate.since,
        midnight: midnight(now),
    };
    let mut presence = render_presence(&candidate.template, &variables, clock);
    if candidate.promote && presence.buttons.is_empty() {
        presence.buttons.push(promotion_button());
    }
    presence
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> DateTime<Local> {
        let naive = chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M").unwrap();
        Local.from_local_datetime(&naive).earliest().unwrap()
    }

    fn candidates(ids: &[&str]) -> Vec<Candidate> {
        ids.iter()
            .map(|id| Candidate {
                id: (*id).into(),
                template: PresenceTemplate::default(),
                variables: Variables::new(),
                since: 0,
                promote: false,
            })
            .collect()
    }

    #[test]
    fn schedule_within_a_day() {
        let schedule = Schedule {
            days: [0].into(),
            from: "09:00".into(),
            to: "17:00".into(),
        };
        assert!(schedule.contains(at("2026-12-21 09:00")), "Monday morning");
        assert!(!schedule.contains(at("2026-12-21 17:00")));
        assert!(!schedule.contains(at("2026-12-22 12:00")), "Tuesday");
    }

    #[test]
    fn schedule_past_midnight_belongs_to_its_first_day() {
        let schedule = Schedule {
            days: [4].into(),
            from: "22:00".into(),
            to: "02:00".into(),
        };
        assert!(schedule.contains(at("2026-12-25 23:00")), "Friday night");
        assert!(schedule.contains(at("2026-12-26 01:00")), "early Saturday");
        assert!(!schedule.contains(at("2026-12-25 01:00")), "early Friday");
        assert!(!schedule.contains(at("2026-12-26 23:00")), "Saturday night");
    }

    #[test]
    fn invalid_schedule_never_matches() {
        let schedule = Schedule {
            days: [].into(),
            from: "x".into(),
            to: "02:00".into(),
        };
        assert!(!schedule.contains(at("2026-12-25 01:00")));
    }

    #[test]
    fn process_conditions_ignore_case_and_extension() {
        let conditions = Conditions {
            processes: vec!["Code.exe".into()],
            schedule: None,
        };
        let running = ["code".to_owned()].into();
        assert!(conditions.met(at("2026-12-25 01:00"), &running));
        assert!(!conditions.met(at("2026-12-25 01:00"), &BTreeSet::new()));
        assert_eq!(process_key(r"C:\Apps\Code.EXE"), "code");
    }

    #[test]
    fn promotion_gives_way_to_any_choice() {
        let mut candidate = candidates(&["a"]).remove(0);
        let buttons = |candidate: &Candidate| {
            render_candidate(candidate, &Variables::new(), Local::now()).buttons
        };
        assert_eq!(buttons(&candidate), []);
        candidate.promote = true;
        assert_eq!(buttons(&candidate), [promotion_button()]);
        let own = PresenceButton {
            label: "{label}".into(),
            url: "https://a.example".into(),
        };
        candidate.template.buttons = Some(vec![own]);
        assert_eq!(
            buttons(&candidate),
            [promotion_button()],
            "a button without text is none"
        );
        candidate.variables.insert("label".into(), "Watch".into());
        assert_eq!(buttons(&candidate)[0].label, "Watch");
    }

    #[test]
    fn priority_takes_the_first() {
        let mut arbiter = Arbiter::default();
        let list = candidates(&["a", "b"]);
        assert_eq!(
            arbiter
                .select(&list, Selection::Priority, None, 0)
                .unwrap()
                .id,
            "a"
        );
        assert_eq!(
            arbiter
                .select(&list, Selection::Priority, Some("b"), 0)
                .unwrap()
                .id,
            "b"
        );
        assert_eq!(
            arbiter
                .select(&list, Selection::Priority, Some("gone"), 0)
                .unwrap()
                .id,
            "a"
        );
        assert!(arbiter.select(&[], Selection::Priority, None, 0).is_none());
    }

    #[test]
    fn rotation_moves_on_after_the_interval() {
        let mut arbiter = Arbiter::default();
        let rotate = Selection::Rotate { seconds: 10 };
        let list = candidates(&["a", "b", "c"]);
        let mut pick =
            |list: &[Candidate], now| arbiter.select(list, rotate, None, now).unwrap().id.clone();
        assert_eq!(pick(&list, 0), "a");
        assert_eq!(pick(&list, 9_000), "a");
        assert_eq!(pick(&list, 10_000), "b");
        assert_eq!(pick(&list, 15_000), "b");
        assert_eq!(pick(&list, 20_000), "c");
        assert_eq!(pick(&list, 30_000), "a");
        assert_eq!(
            pick(&list[1..], 31_000),
            "b",
            "a removed source gives way at once"
        );
        assert_eq!(
            pick(&list, 32_000),
            "b",
            "and the new one gets its full turn"
        );
    }

    #[test]
    fn rotation_with_one_source_keeps_it() {
        let mut arbiter = Arbiter::default();
        let list = candidates(&["a"]);
        for now in [0, 10_000, 20_000] {
            let rotate = Selection::Rotate { seconds: 10 };
            assert_eq!(arbiter.select(&list, rotate, None, now).unwrap().id, "a");
        }
    }
}
