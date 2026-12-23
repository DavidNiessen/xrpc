//! The template language of presence fields. `packages/schema/src/template.ts`
//! is the same language in TypeScript; both run `testdata/template.json`.

use std::{collections::BTreeMap, sync::LazyLock};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum Value {
    Null,
    Bool(bool),
    Number(f64),
    Text(String),
}

impl Value {
    fn render(&self) -> String {
        match self {
            Self::Null | Self::Bool(false) => String::new(),
            Self::Bool(true) => "true".into(),
            Self::Number(n) if !n.is_finite() => String::new(),
            // Avoids the "-0" that formatting a negative zero would give.
            Self::Number(n) => (if *n == 0.0 { 0.0 } else { *n }).to_string(),
            Self::Text(text) => text.clone(),
        }
    }
}

impl From<&str> for Value {
    fn from(value: &str) -> Self {
        Self::Text(value.into())
    }
}

impl From<String> for Value {
    fn from(value: String) -> Self {
        Self::Text(value)
    }
}

impl From<f64> for Value {
    fn from(value: f64) -> Self {
        Self::Number(value)
    }
}

pub type Variables = BTreeMap<String, Value>;

#[derive(Debug, Clone, PartialEq)]
struct FilterCall {
    name: String,
    args: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
enum Node {
    Text(String),
    Variable {
        name: String,
        filters: Vec<FilterCall>,
    },
    Optional(Vec<Node>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Template {
    nodes: Vec<Node>,
    /// Mistakes in the source. Rendering still works and keeps the faulty part as text.
    pub issues: Vec<String>,
}

const FILTERS: [&str; 13] = [
    "upper",
    "lower",
    "capitalize",
    "trim",
    "truncate",
    "default",
    "then",
    "replace",
    "round",
    "number",
    "duration",
    "bytes",
    "urlencode",
];

fn is_name(name: &str) -> bool {
    name.split('.').enumerate().all(|(index, part)| {
        !part.is_empty()
            && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            && (index > 0 || part.as_bytes()[0].is_ascii_alphabetic())
    })
}

/// Splits on an unescaped separator and leaves the escapes in place.
fn split_escaped(input: &str, separator: char) -> Vec<String> {
    let mut parts = vec![String::new()];
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == separator {
            parts.push(String::new());
            continue;
        }
        if let Some(part) = parts.last_mut() {
            part.push(c);
            if c == '\\' {
                part.extend(chars.next());
            }
        }
    }
    parts
}

fn unescape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars();
    while let Some(c) = chars.next() {
        match (c, c == '\\') {
            (_, true) => out.push(chars.next().unwrap_or('\\')),
            (c, false) => out.push(c),
        }
    }
    out
}

fn parse_variable(body: &str, issues: &mut Vec<String>) -> Option<Node> {
    let mut parts = split_escaped(body, '|').into_iter();
    let name = parts.next().unwrap_or_default().trim().to_owned();
    if !is_name(&name) {
        issues.push(format!("\"{name}\" is not a variable name"));
        return None;
    }
    let filters = parts
        .map(|raw| {
            let mut args = split_escaped(&raw, ':')
                .into_iter()
                .map(|part| unescape(&part));
            let name = args.next().unwrap_or_default().trim().to_owned();
            if !FILTERS.contains(&name.as_str()) {
                issues.push(format!("Unknown filter \"{name}\""));
            }
            FilterCall {
                name,
                args: args.collect(),
            }
        })
        .collect();
    Some(Node::Variable { name, filters })
}

impl Template {
    pub fn parse(source: &str) -> Self {
        let mut issues = Vec::new();
        let mut root = Vec::new();
        let mut optional: Option<Vec<Node>> = None;
        let mut text = String::new();
        let mut rest = source;

        fn flush(text: &mut String, nodes: &mut Vec<Node>) {
            if !text.is_empty() {
                nodes.push(Node::Text(std::mem::take(text)));
            }
        }

        while let Some(c) = rest.chars().next() {
            let after = &rest[c.len_utf8()..];
            if c == '\\' && !after.is_empty() {
                let escaped = after.chars().next().unwrap_or('\\');
                text.push(escaped);
                rest = &after[escaped.len_utf8()..];
            } else if c == '{' {
                let mut escaped = false;
                let end = after.char_indices().find(|&(_, c)| {
                    let hit = c == '}' && !escaped;
                    escaped = c == '\\' && !escaped;
                    hit
                });
                let Some((end, _)) = end else {
                    issues.push("Missing \"}\"".into());
                    text.push_str(rest);
                    break;
                };
                match parse_variable(&after[..end], &mut issues) {
                    Some(node) => {
                        let nodes = optional.as_mut().unwrap_or(&mut root);
                        flush(&mut text, nodes);
                        nodes.push(node);
                    }
                    None => text.push_str(&rest[..end + 2]),
                }
                rest = &after[end + 1..];
            } else if rest.starts_with("[[") && optional.is_none() {
                flush(&mut text, &mut root);
                optional = Some(Vec::new());
                rest = &rest[2..];
            } else if rest.starts_with("]]")
                && let Some(mut nodes) = optional.take()
            {
                flush(&mut text, &mut nodes);
                root.push(Node::Optional(nodes));
                rest = &rest[2..];
            } else {
                text.push(c);
                rest = after;
            }
        }
        if let Some(mut nodes) = optional {
            issues.push("Missing \"]]\"".into());
            flush(&mut text, &mut nodes);
            root.push(Node::Text("[[".into()));
            root.append(&mut nodes);
        }
        flush(&mut text, &mut root);
        Self {
            nodes: root,
            issues,
        }
    }

    pub fn render(&self, variables: &Variables) -> String {
        render_nodes(&self.nodes, variables).0.trim().to_owned()
    }
}

/// Text of the nodes, and whether every variable directly in them had a value.
fn render_nodes(nodes: &[Node], variables: &Variables) -> (String, bool) {
    let mut out = String::new();
    let mut full = true;
    for node in nodes {
        match node {
            Node::Text(text) => out.push_str(text),
            Node::Variable { name, filters } => {
                let raw = variables.get(name).map(Value::render).unwrap_or_default();
                let value = filters.iter().fold(raw, apply_filter);
                full &= !value.is_empty();
                out.push_str(&value);
            }
            Node::Optional(nodes) => {
                let (text, full) = render_nodes(nodes, variables);
                if full {
                    out.push_str(&text);
                }
            }
        }
    }
    (out, full)
}

pub fn render_template(source: &str, variables: &Variables) -> String {
    Template::parse(source).render(variables)
}

/// Shortens to `limit` characters, the last of which is an ellipsis.
pub fn truncate(value: &str, limit: usize) -> String {
    if limit == 0 || value.chars().count() <= limit {
        return value.to_owned();
    }
    let kept: String = value.chars().take(limit - 1).collect();
    format!("{}…", kept.trim_end())
}

fn to_number(value: &str) -> Option<f64> {
    let digits = value.trim();
    let unsigned = digits.strip_prefix('-').unwrap_or(digits);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, "0"));
    let numeric = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    (numeric(whole) && numeric(fraction))
        .then(|| digits.parse().ok())
        .flatten()
}

fn leading_integer(value: Option<&String>) -> Option<usize> {
    let value = value?.trim_start();
    let digits = value.bytes().take_while(u8::is_ascii_digit).count();
    value[..digits].parse().ok()
}

fn group_thousands(digits: &str) -> String {
    let mut out = String::with_capacity(digits.len() * 4 / 3);
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

fn apply_filter(value: String, filter: &FilterCall) -> String {
    let arg = |index: usize| {
        filter
            .args
            .get(index)
            .map(String::as_str)
            .unwrap_or_default()
    };
    let number = || to_number(&value);
    match filter.name.as_str() {
        "upper" => value.to_uppercase(),
        "lower" => value.to_lowercase(),
        "capitalize" => {
            let mut chars = value.chars();
            chars.next().map_or_else(String::new, |first| {
                first.to_uppercase().chain(chars).collect()
            })
        }
        "trim" => value.trim().to_owned(),
        "truncate" => truncate(&value, leading_integer(filter.args.first()).unwrap_or(0)),
        "default" if value.is_empty() => arg(0).to_owned(),
        "then" => arg(usize::from(value.is_empty())).to_owned(),
        "replace" if !arg(0).is_empty() => value.replace(arg(0), arg(1)),
        "round" => number().map_or(value.clone(), |n| {
            let decimals = leading_integer(filter.args.first()).unwrap_or(0).min(6);
            let factor = 10f64.powi(decimals as i32);
            let rounded = (n.abs() * factor + 0.5).floor() / factor;
            let sign = if n < 0.0 && rounded != 0.0 { "-" } else { "" };
            format!("{sign}{rounded:.decimals$}")
        }),
        "number" => number().map_or(value.clone(), |n| {
            let plain = value.trim().trim_start_matches('-');
            let (whole, fraction) = plain.split_once('.').unwrap_or((plain, ""));
            let sign = if n < 0.0 { "-" } else { "" };
            let dot = if fraction.is_empty() { "" } else { "." };
            format!("{sign}{}{dot}{fraction}", group_thousands(whole))
        }),
        "duration" => number().map_or(value.clone(), |n| {
            let total = (n.max(0.0) / 1000.0) as u64;
            let (hours, minutes, seconds) = (total / 3600, total % 3600 / 60, total % 60);
            if hours > 0 {
                format!("{hours}:{minutes:02}:{seconds:02}")
            } else {
                format!("{minutes}:{seconds:02}")
            }
        }),
        "bytes" => number().map_or(value.clone(), |n| {
            let units = ["B", "KB", "MB", "GB", "TB", "PB"];
            let mut amount = n.max(0.0);
            let mut unit = 0;
            while amount >= 1024.0 && unit < units.len() - 1 {
                amount /= 1024.0;
                unit += 1;
            }
            let rounded = if unit == 0 {
                amount.round()
            } else {
                (amount * 10.0).round() / 10.0
            };
            format!("{rounded} {}", units[unit])
        }),
        "urlencode" => value
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    char::from(b).to_string()
                }
                _ => format!("%{b:02X}"),
            })
            .collect(),
        _ => value,
    }
}

/// Values every source can use.
pub fn builtin_variables(discord_name: Option<&str>, app_version: &str) -> Variables {
    static HOST: LazyLock<String> = LazyLock::new(|| {
        std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .or_else(|_| std::fs::read_to_string("/etc/hostname"))
            .map(|name| name.trim().to_owned())
            .unwrap_or_default()
    });
    let now = chrono::Local::now();
    let os = match std::env::consts::OS {
        "windows" => "Windows",
        "macos" => "macOS",
        "linux" => "Linux",
        other => other,
    };
    [
        ("time", now.format("%H:%M").to_string()),
        ("date", now.format("%Y-%m-%d").to_string()),
        ("weekday", now.format("%A").to_string()),
        ("hostname", HOST.clone()),
        ("os", os.to_owned()),
        ("username", discord_name.unwrap_or_default().to_owned()),
        ("app.version", app_version.to_owned()),
    ]
    .into_iter()
    .map(|(key, value)| (key.to_owned(), Value::Text(value)))
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        template: String,
        #[serde(default)]
        vars: Variables,
        out: String,
        #[serde(default)]
        issues: usize,
    }

    #[test]
    fn shared_cases() {
        let cases: Vec<Case> = serde_json::from_str(include_str!(
            "../../../packages/schema/testdata/template.json"
        ))
        .unwrap();
        for case in cases {
            let parsed = Template::parse(&case.template);
            assert_eq!(parsed.render(&case.vars), case.out, "{}", case.template);
            assert_eq!(parsed.issues.len(), case.issues, "{}", case.template);
        }
    }

    #[test]
    fn odd_input_never_panics() {
        for source in [
            "\\",
            "{",
            "{}",
            "[[",
            "]]",
            "[[[[{a}]]]]",
            "{a|}",
            "{a\\",
            "ü{ü}ü\\ü",
            "{a|:",
        ] {
            render_template(source, &Variables::new());
        }
    }
}
