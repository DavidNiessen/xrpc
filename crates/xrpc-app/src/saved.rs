//! Reads files that another version of xrpc may have written. What this one does
//! not know costs only itself, and never makes a presence show more than before.

use std::{
    collections::{BTreeMap, BTreeSet},
    ffi::OsString,
    io,
    path::{Path, PathBuf},
};

use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Map, Value};
use uuid::Uuid;
use xrpc_core::{PresenceTemplate, engine::Conditions};
use xrpc_plugins::Permissions;

use crate::config::{Config, PluginEntry, PluginSource, Presence, Settings, VERSION};

type Object = Map<String, Value>;

/// Settings that keep something off the profile.
const RESTRICTIONS: [&str; 2] = ["settings.hiddenWhile", "settings.idleMinutes"];

/// Remembers what had to be left out, by its place in the file.
#[derive(Debug, Default)]
pub struct Reader {
    lost: Vec<String>,
}

impl Reader {
    fn lose(&mut self, place: impl Into<String>) {
        self.lost.push(place.into());
    }

    /// Whether nothing was left out, which is in the log otherwise.
    pub fn finish(self) -> bool {
        if self.lost.is_empty() {
            return true;
        }
        let places = self.lost.join(", ");
        tracing::warn!(places, "left out what this version cannot read");
        false
    }

    fn value<T: DeserializeOwned + Default>(&mut self, place: &str, input: Option<Value>) -> T {
        let Some(input) = input else {
            return T::default();
        };
        serde_json::from_value(input).unwrap_or_else(|_| {
            self.lose(place);
            T::default()
        })
    }

    fn object(&mut self, place: &str, input: Option<Value>) -> Object {
        match input {
            None => Object::new(),
            Some(Value::Object(object)) => object,
            Some(_) => {
                self.lose(place);
                Object::new()
            }
        }
    }

    fn list(&mut self, place: &str, input: Option<Value>) -> Vec<Value> {
        match input {
            None => Vec::new(),
            Some(Value::Array(items)) => items,
            Some(_) => {
                self.lose(place);
                Vec::new()
            }
        }
    }

    fn texts(&mut self, place: &str, input: Option<Value>) -> Vec<String> {
        let mut texts = Vec::new();
        for (index, item) in self.list(place, input).into_iter().enumerate() {
            match item {
                Value::String(text) => texts.push(text),
                _ => self.lose(format!("{place}[{index}]")),
            }
        }
        texts
    }

    /// Puts one field after the other into `base`, so that each can fail alone.
    /// `T` has to refuse fields that it does not know.
    fn fields<T: Serialize + DeserializeOwned>(
        &mut self,
        place: &str,
        base: T,
        input: Object,
    ) -> T {
        let Ok(Value::Object(mut fitting)) = serde_json::to_value(&base) else {
            return base;
        };
        let mut result = base;
        for (key, value) in input {
            let before = fitting.insert(key.clone(), value);
            if let Ok(next) = serde_json::from_value(Value::Object(fitting.clone())) {
                result = next;
                continue;
            }
            self.lose(format!("{place}.{key}"));
            match before {
                Some(before) => fitting.insert(key, before),
                None => fitting.remove(&key),
            };
        }
        result
    }

    pub fn template(&mut self, place: &str, input: Option<Value>) -> PresenceTemplate {
        let input = self.object(place, input);
        self.fields(place, PresenceTemplate::default(), input)
    }

    /// Also tells whether all of them could be read. Without one, something would
    /// show at a time that the user has ruled out.
    pub fn conditions(&mut self, place: &str, input: Option<Value>) -> (Conditions, bool) {
        let before = self.lost.len();
        let input = self.object(place, input);
        let conditions = self.fields(place, Conditions::default(), input);
        (conditions, self.lost.len() == before)
    }

    fn presence(&mut self, place: &str, input: Value) -> Option<Presence> {
        let Value::Object(mut input) = input else {
            self.lose(place);
            return None;
        };
        let template = self.template(&format!("{place}.template"), input.remove("template"));
        let (conditions, complete) =
            self.conditions(&format!("{place}.conditions"), input.remove("conditions"));
        let base = Presence {
            template,
            conditions,
            ..Presence::default()
        };
        let mut presence = self.fields(place, base, input);
        presence.enabled &= complete;
        Some(presence)
    }

    fn plugin(&mut self, place: &str, id: &str, input: Value) -> Option<PluginEntry> {
        let mut input = self.object(place, Some(input));
        let source = input.remove("source");
        // Without it, nobody knows where the files are and where updates come from.
        let Some(source) = source.and_then(|it| serde_json::from_value::<PluginSource>(it).ok())
        else {
            self.lose(format!("{place}.source"));
            return None;
        };
        let granted = self.object(&format!("{place}.granted"), input.remove("granted"));
        let granted = self.fields(&format!("{place}.granted"), Permissions::default(), granted);
        let template = self.template(&format!("{place}.template"), input.remove("template"));
        let (conditions, complete) =
            self.conditions(&format!("{place}.conditions"), input.remove("conditions"));
        let base = PluginEntry {
            name: id.to_owned(),
            source,
            enabled: false,
            granted,
            settings: BTreeMap::new(),
            secrets: BTreeSet::new(),
            template,
            conditions,
        };
        let mut plugin = self.fields(place, base, input);
        plugin.enabled &= complete;
        Some(plugin)
    }

    pub fn config(&mut self, mut input: Object) -> Config {
        let version: u32 = input
            .remove("version")
            .map_or(VERSION, |version| self.value("version", Some(version)));
        if version > VERSION {
            self.lose("version");
        }
        let settings = self.object("settings", input.remove("settings"));
        let settings = self.fields("settings", Settings::default(), settings);

        let mut presences = Vec::<Presence>::new();
        let list = self.list("presences", input.remove("presences"));
        for (index, item) in list.into_iter().enumerate() {
            if let Some(mut presence) = self.presence(&format!("presences[{index}]"), item) {
                let taken = |id: &str| presences.iter().any(|other| other.id == id);
                if presence.id.is_empty() || taken(&presence.id) {
                    presence.id = Uuid::new_v4().to_string();
                }
                presences.push(presence);
            }
        }
        let mut plugins = BTreeMap::new();
        for (id, item) in self.object("plugins", input.remove("plugins")) {
            if let Some(plugin) = self.plugin(&format!("plugins.{id}"), &id, item) {
                plugins.insert(id, plugin);
            }
        }

        let paused = self.value("paused", input.remove("paused"));
        let silenced = self
            .lost
            .iter()
            .any(|place| place == "paused" || RESTRICTIONS.contains(&place.as_str()));
        let config = Config {
            version: VERSION,
            settings,
            theme: input.remove("theme").unwrap_or_default(),
            presences,
            plugins,
            order: self.texts("order", input.remove("order")),
            pinned: self.value("pinned", input.remove("pinned")),
            paused: paused || silenced,
            marketplaces: self.texts("marketplaces", input.remove("marketplaces")),
        };
        for key in input.keys() {
            self.lose(key);
        }
        config
    }
}

/// Where a file goes that could not be used as it is. The name does not end in
/// `.json`, so it never belongs to anything else.
fn spare_names(path: &Path) -> impl Iterator<Item = PathBuf> {
    let name = move |number: u32| {
        let mut name = OsString::from(path);
        name.push(".broken");
        if number > 1 {
            name.push(format!("-{number}"));
        }
        PathBuf::from(name)
    };
    (1..).map(name)
}

/// Makes room for a new file without deleting the old one.
pub fn set_aside(path: &Path) -> io::Result<()> {
    match spare_names(path).find(|spare| !spare.exists()) {
        Some(spare) => std::fs::rename(path, spare),
        None => Err(io::ErrorKind::AlreadyExists.into()),
    }
}

/// Keeps the original of a file that is about to lose something.
pub fn keep_copy(path: &Path, bytes: &[u8]) -> io::Result<()> {
    for spare in spare_names(path) {
        match std::fs::read(&spare) {
            Ok(kept) if kept == bytes => return Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return std::fs::copy(path, spare).map(|_| ());
            }
            _ => {}
        }
    }
    Ok(())
}
