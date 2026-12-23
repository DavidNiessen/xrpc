//! Turns a template and variables into what Discord accepts.
//! `packages/schema/src/render.ts` follows the same rules for previews; both
//! run `testdata/render.json`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{
    presence::{ActivityType, PresenceButton, PresenceTemplate, StatusDisplay, TimestampMode},
    template::{Variables, render_template, truncate},
};

pub const TEXT_LIMIT: usize = 128;
pub const LABEL_LIMIT: usize = 32;
pub const URL_LIMIT: usize = 512;
pub const IMAGE_LIMIT: usize = 256;
pub const BUTTON_LIMIT: usize = 2;

/// Reference points for the timestamp modes, in Unix milliseconds.
#[derive(Debug, Clone, Copy, Default)]
pub struct RenderClock {
    /// When the source became active.
    pub since: i64,
    /// The most recent local midnight.
    pub midnight: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, optional_fields)]
pub struct RenderedPresence {
    #[serde(rename = "type")]
    pub activity_type: ActivityType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_display: Option<StatusDisplay>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub large_image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub large_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub large_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub small_image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub small_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub small_url: Option<String>,
    pub buttons: Vec<PresenceButton>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub start: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub end: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "[number, number]")]
    pub party: Option<(i64, i64)>,
}

/// Start and end are computed from a position that is a little off each time.
const JITTER_MS: i64 = 1500;

impl RenderedPresence {
    /// Keeps the timestamps of `previous` if they only moved by measuring
    /// error, so that the same song does not count as a change.
    pub fn settle(&mut self, previous: &Self) {
        let close = |a: Option<i64>, b: Option<i64>| match (a, b) {
            (Some(a), Some(b)) => (a - b).abs() < JITTER_MS,
            (a, b) => a == b,
        };
        if close(self.start, previous.start) && close(self.end, previous.end) {
            (self.start, self.end) = (previous.start, previous.end);
        }
    }
}

impl RenderedPresence {
    /// Takes a picture out, with everything that would stand next to it.
    pub fn remove_large_image(&mut self) {
        (self.large_image, self.large_url) = (None, None);
    }

    pub fn remove_small_image(&mut self) {
        (self.small_image, self.small_text, self.small_url) = (None, None, None);
    }
}

fn is_web_url(value: &str, limit: usize) -> bool {
    let rest = ["https://", "http://"].iter().find_map(|scheme| {
        let head = value.get(..scheme.len())?;
        head.eq_ignore_ascii_case(scheme)
            .then(|| &value[scheme.len()..])
    });
    rest.is_some_and(|rest| {
        !rest.is_empty()
            && !rest.starts_with(['/', '?', '#'])
            && !value.contains(char::is_whitespace)
            && value.chars().count() <= limit
    })
}

pub fn render_presence(
    template: &PresenceTemplate,
    variables: &Variables,
    clock: RenderClock,
) -> RenderedPresence {
    let raw = |source: &Option<String>| {
        source
            .as_deref()
            .map(|source| render_template(source, variables))
            .unwrap_or_default()
    };
    // Discord rejects texts of a single character, so those get an invisible second one.
    let text = |source: &Option<String>| {
        let value = truncate(&raw(source), TEXT_LIMIT);
        match value.chars().count() {
            0 => None,
            1 => Some(format!("{value}\u{2800}")),
            _ => Some(value),
        }
    };
    let link = |source: &Option<String>| Some(raw(source)).filter(|url| is_web_url(url, URL_LIMIT));
    let image = |source: &Option<String>| {
        Some(raw(source)).filter(|value| {
            if value.contains("://") {
                return is_web_url(value, IMAGE_LIMIT);
            }
            !value.is_empty()
                && value.len() <= IMAGE_LIMIT
                && value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_:.-".contains(&b))
        })
    };
    let integer = |source: &Option<String>| {
        let value = raw(source);
        let (whole, fraction) = value.split_once('.').unwrap_or((&value, "0"));
        let numeric = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
        (whole.len() <= 15 && numeric(whole) && numeric(fraction))
            .then(|| whole.parse::<i64>().ok())
            .flatten()
    };

    let mut out = RenderedPresence {
        activity_type: template.activity_type.unwrap_or_default(),
        name: text(&template.name),
        status_display: template.status_display,
        details: text(&template.details),
        state: text(&template.state),
        large_image: image(&template.large_image),
        large_text: text(&template.large_text),
        small_image: image(&template.small_image),
        ..Default::default()
    };
    if out.details.is_some() {
        out.details_url = link(&template.details_url);
    }
    if out.state.is_some() {
        out.state_url = link(&template.state_url);
    }
    if out.large_image.is_some() {
        out.large_url = link(&template.large_url);
    }
    if out.small_image.is_some() {
        out.small_text = text(&template.small_text);
        out.small_url = link(&template.small_url);
    }

    out.buttons = template
        .buttons
        .iter()
        .flatten()
        .filter_map(|button| {
            let label = truncate(&render_template(&button.label, variables), LABEL_LIMIT);
            let url = render_template(&button.url, variables);
            (!label.is_empty() && is_web_url(&url, URL_LIMIT))
                .then_some(PresenceButton { label, url })
        })
        .take(BUTTON_LIMIT)
        .collect();

    if let Some(timestamps) = &template.timestamps {
        match timestamps.mode {
            TimestampMode::None => {}
            TimestampMode::Session => out.start = Some(clock.since),
            TimestampMode::Clock => out.start = Some(clock.midnight),
            TimestampMode::Custom => {
                out.start = integer(&timestamps.start).filter(|&start| start > 0);
                out.end = integer(&timestamps.end)
                    .filter(|&end| end > 0 && out.start.is_none_or(|start| end > start));
            }
        }
    }

    if let Some(party) = &template.party {
        let size = integer(&Some(party.size.clone()));
        let max = integer(&Some(party.max.clone()));
        out.party = size.zip(max).filter(|&(size, max)| size > 0 && max >= size);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        name: String,
        template: PresenceTemplate,
        #[serde(default)]
        vars: Variables,
        out: RenderedPresence,
    }

    #[test]
    fn settling_ignores_small_shifts_only() {
        let at = |start, end| RenderedPresence {
            start,
            end,
            ..Default::default()
        };
        let previous = at(Some(10_000), Some(20_000));
        let settled = |mut presence: RenderedPresence| {
            presence.settle(&previous);
            presence
        };
        assert_eq!(settled(at(Some(10_900), Some(19_500))), previous);
        let moved = at(Some(15_000), Some(25_000));
        assert_eq!(settled(moved.clone()), moved);
        let without_end = at(Some(10_100), None);
        assert_eq!(settled(without_end.clone()), without_end);
    }

    #[test]
    fn shared_cases() {
        let cases: Vec<Case> = serde_json::from_str(include_str!(
            "../../../packages/schema/testdata/render.json"
        ))
        .unwrap();
        let clock = RenderClock {
            since: 111,
            midnight: 222,
        };
        for case in cases {
            assert_eq!(
                render_presence(&case.template, &case.vars, clock),
                case.out,
                "{}",
                case.name
            );
        }
    }
}
