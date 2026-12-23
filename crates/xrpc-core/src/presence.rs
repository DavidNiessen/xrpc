//! A presence as the user writes it: every text is a template.
//! `packages/schema/src/presence.ts` describes the same shape.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ActivityType {
    #[default]
    Playing,
    Listening,
    Watching,
    Competing,
}

impl ActivityType {
    /// Number used by Discord's API.
    pub fn code(self) -> u8 {
        match self {
            Self::Playing => 0,
            Self::Listening => 2,
            Self::Watching => 3,
            Self::Competing => 5,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum StatusDisplay {
    Name,
    State,
    Details,
}

impl StatusDisplay {
    pub fn code(self) -> u8 {
        match self {
            Self::Name => 0,
            Self::State => 1,
            Self::Details => 2,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum TimestampMode {
    #[default]
    None,
    Session,
    Clock,
    Custom,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PresenceButton {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, optional_fields)]
pub struct PresenceTimestamps {
    pub mode: TimestampMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PresenceParty {
    pub size: String,
    pub max: String,
}

macro_rules! template_struct {
    ($($(#[$meta:meta])* $field:ident: $type:ty,)*) => {
        /// Fields are optional so that a partial template can be laid over a complete one.
        #[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        #[ts(export, optional_fields)]
        pub struct PresenceTemplate {
            $($(#[$meta])* #[serde(default, skip_serializing_if = "Option::is_none")]
            pub $field: Option<$type>,)*
        }

        impl PresenceTemplate {
            /// Fields set in `other` replace the ones here.
            pub fn overlay(&mut self, other: &PresenceTemplate) {
                $(if other.$field.is_some() {
                    self.$field.clone_from(&other.$field);
                })*
            }
        }
    };
}

template_struct! {
    #[serde(rename = "type")] activity_type: ActivityType,
    name: String,
    status_display: StatusDisplay,
    details: String,
    details_url: String,
    state: String,
    state_url: String,
    large_image: String,
    large_text: String,
    large_url: String,
    small_image: String,
    small_text: String,
    small_url: String,
    buttons: Vec<PresenceButton>,
    timestamps: PresenceTimestamps,
    party: PresenceParty,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlay_replaces_only_set_fields() {
        let mut base = PresenceTemplate {
            details: Some("a".into()),
            state: Some("b".into()),
            ..Default::default()
        };
        base.overlay(&PresenceTemplate {
            state: Some(String::new()),
            ..Default::default()
        });
        assert_eq!(base.details.as_deref(), Some("a"));
        assert_eq!(base.state.as_deref(), Some(""));
    }

    #[test]
    fn unknown_fields_are_rejected() {
        assert!(serde_json::from_str::<PresenceTemplate>(r#"{"detials":"x"}"#).is_err());
    }
}
