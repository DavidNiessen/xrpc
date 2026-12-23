use serde_json::{Map, Value, json};

use crate::render::RenderedPresence;

/// The `activity` object of a SET_ACTIVITY command.
pub fn activity_payload(presence: &RenderedPresence) -> Value {
    let mut out = Map::new();
    let mut put = |key: &str, value: Option<Value>| {
        if let Some(value) = value {
            out.insert(key.into(), value);
        }
    };
    let text = |value: &Option<String>| value.clone().map(Value::String);
    let object = |entries: &[(&str, Option<Value>)]| {
        let map: Map<_, _> = entries
            .iter()
            .cloned()
            .filter_map(|(key, value)| Some((key.to_owned(), value?)))
            .collect();
        (!map.is_empty()).then_some(Value::Object(map))
    };

    put("type", Some(presence.activity_type.code().into()));
    put("name", text(&presence.name));
    put(
        "status_display_type",
        presence.status_display.map(|display| display.code().into()),
    );
    put("details", text(&presence.details));
    put("details_url", text(&presence.details_url));
    put("state", text(&presence.state));
    put("state_url", text(&presence.state_url));
    put(
        "assets",
        object(&[
            ("large_image", text(&presence.large_image)),
            ("large_text", text(&presence.large_text)),
            ("large_url", text(&presence.large_url)),
            ("small_image", text(&presence.small_image)),
            ("small_text", text(&presence.small_text)),
            ("small_url", text(&presence.small_url)),
        ]),
    );
    put(
        "timestamps",
        object(&[
            ("start", presence.start.map(Value::from)),
            ("end", presence.end.map(Value::from)),
        ]),
    );
    put(
        "party",
        presence
            .party
            .map(|(size, max)| json!({ "id": "xrpc", "size": [size, max] })),
    );
    put(
        "buttons",
        (!presence.buttons.is_empty()).then(|| json!(presence.buttons)),
    );
    put("instance", Some(false.into()));
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::presence::{ActivityType, PresenceButton, StatusDisplay};

    #[test]
    fn maps_every_field() {
        let presence = RenderedPresence {
            activity_type: ActivityType::Listening,
            name: Some("Apple Music".into()),
            status_display: Some(StatusDisplay::Details),
            details: Some("Nights".into()),
            large_image: Some("https://img.example/a.jpg".into()),
            buttons: vec![PresenceButton {
                label: "Go".into(),
                url: "https://a.example".into(),
            }],
            start: Some(1),
            end: Some(2),
            party: Some((1, 4)),
            ..Default::default()
        };
        assert_eq!(
            activity_payload(&presence),
            json!({
                "type": 2,
                "name": "Apple Music",
                "status_display_type": 2,
                "details": "Nights",
                "assets": { "large_image": "https://img.example/a.jpg" },
                "timestamps": { "start": 1, "end": 2 },
                "party": { "id": "xrpc", "size": [1, 4] },
                "buttons": [{ "label": "Go", "url": "https://a.example" }],
                "instance": false,
            })
        );
    }

    #[test]
    fn leaves_out_empty_groups() {
        assert_eq!(
            activity_payload(&RenderedPresence::default()),
            json!({ "type": 0, "instance": false })
        );
    }
}
