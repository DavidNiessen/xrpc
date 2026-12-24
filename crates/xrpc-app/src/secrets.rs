//! Keys and passwords that users enter for plugins.

use std::{
    collections::BTreeMap,
    io,
    path::PathBuf,
    sync::{Mutex, PoisonError},
};

use serde_json::Value;
use xrpc_plugins::storage::write_atomic;

use crate::saved::set_aside;

const SERVICE: &str = "dev.niessen.xrpc";

/// `key` is `<plugin id>/<setting>`.
pub trait SecretStore: Send + Sync + 'static {
    fn get(&self, key: &str) -> Option<String>;
    /// An empty value removes the secret.
    fn set(&self, key: &str, value: &str) -> Result<(), String>;
    /// Whether the system's keychain is used.
    fn protected(&self) -> bool;
}

/// The keychain of the system. Some Linux desktops have none; there, a file
/// that only the user can read takes its place.
pub struct KeychainStore {
    fallback: Option<FileStore>,
    /// Asking the system can be slow, and every change of a setting needs all secrets.
    known: Mutex<BTreeMap<String, Option<String>>>,
}

impl KeychainStore {
    pub fn open(fallback: PathBuf) -> Self {
        let available = keyring::Entry::store_status().as_ref().is_ok_and(|()| {
            let probe =
                keyring::Entry::new(SERVICE, "probe").and_then(|entry| entry.get_password());
            matches!(probe, Ok(_) | Err(keyring::Error::NoEntry))
        });
        if !available {
            tracing::warn!("no keychain found, secrets are kept in a file");
        }
        Self {
            fallback: (!available).then(|| FileStore::open(fallback)),
            known: Mutex::default(),
        }
    }
}

impl SecretStore for KeychainStore {
    fn get(&self, key: &str) -> Option<String> {
        if let Some(file) = &self.fallback {
            return file.get(key);
        }
        let mut known = self.known.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(value) = known.get(key) {
            return value.clone();
        }
        let value = match keyring::Entry::new(SERVICE, key).and_then(|entry| entry.get_password()) {
            Ok(value) => Some(value),
            Err(keyring::Error::NoEntry) => None,
            Err(error) => {
                // The keychain may be locked for now, so this is not remembered.
                tracing::warn!(%error, "could not read a secret");
                return None;
            }
        };
        known.insert(key.to_owned(), value.clone());
        value
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        if let Some(file) = &self.fallback {
            return file.set(key, value);
        }
        let entry = keyring::Entry::new(SERVICE, key).map_err(|error| error.to_string())?;
        let result = if value.is_empty() {
            match entry.delete_credential() {
                Err(keyring::Error::NoEntry) => Ok(()),
                other => other,
            }
        } else {
            entry.set_password(value)
        };
        let mut known = self.known.lock().unwrap_or_else(PoisonError::into_inner);
        known.remove(key);
        result.map_err(|error| error.to_string())
    }

    fn protected(&self) -> bool {
        self.fallback.is_none()
    }
}

struct FileStore {
    path: PathBuf,
    values: Mutex<BTreeMap<String, String>>,
}

impl FileStore {
    fn open(path: PathBuf) -> Self {
        let saved: Result<BTreeMap<String, Value>, io::Error> =
            std::fs::read(&path).and_then(|bytes| Ok(serde_json::from_slice(&bytes)?));
        let saved = saved.unwrap_or_else(|error| {
            // The next secret would replace the file, and with it all others.
            if error.kind() != io::ErrorKind::NotFound {
                tracing::error!(%error, "could not read the secrets");
                if let Err(error) = set_aside(&path) {
                    tracing::error!(%error, "could not keep the old secrets");
                }
            }
            BTreeMap::new()
        });
        let values = saved.into_iter().filter_map(|(key, value)| match value {
            Value::String(value) => Some((key, value)),
            _ => None,
        });
        Self {
            path,
            values: Mutex::new(values.collect()),
        }
    }

    fn get(&self, key: &str) -> Option<String> {
        self.values
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(key)
            .cloned()
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        let mut values = self.values.lock().unwrap_or_else(PoisonError::into_inner);
        if value.is_empty() {
            values.remove(key);
        } else {
            values.insert(key.to_owned(), value.to_owned());
        }
        let bytes = serde_json::to_vec(&*values).map_err(|error| error.to_string())?;
        // Temporary files are created with access for the user only, and keep that.
        write_atomic(&self.path, &bytes).map_err(|error| error.to_string())
    }
}

/// Forgets everything on exit. For tests.
#[derive(Default)]
pub struct MemoryStore(Mutex<BTreeMap<String, String>>);

impl SecretStore for MemoryStore {
    fn get(&self, key: &str) -> Option<String> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(key)
            .cloned()
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        let mut values = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if value.is_empty() {
            values.remove(key);
        } else {
            values.insert(key.into(), value.into());
        }
        Ok(())
    }

    fn protected(&self) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_store_keeps_values_private() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("secrets.json");
        let store = FileStore::open(path.clone());
        store.set("a/token", "x").unwrap();
        store.set("a/other", "y").unwrap();
        store.set("a/other", "").unwrap();
        let again = FileStore::open(path.clone());
        assert_eq!(again.get("a/token").as_deref(), Some("x"));
        assert_eq!(again.get("a/other"), None);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }

    #[test]
    fn one_bad_entry_does_not_cost_the_others() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("secrets.json");
        std::fs::write(&path, r#"{"a/token":"x","a/later":{"sealed":1}}"#).unwrap();
        assert_eq!(
            FileStore::open(path.clone()).get("a/token").as_deref(),
            Some("x")
        );
        std::fs::write(&path, "{").unwrap();
        assert_eq!(FileStore::open(path).get("a/token"), None);
        assert!(folder.path().join("secrets.json.broken").exists());
    }
}
