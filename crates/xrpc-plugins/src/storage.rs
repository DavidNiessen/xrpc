//! Small key-value store of one plugin, kept as a JSON file.

use std::{
    collections::BTreeMap,
    io,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde_json::Value;

const MAX_BYTES: usize = 1024 * 1024;

/// Writes through a temporary file, so a crash never leaves half a file behind.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    use std::io::Write;
    let folder = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    std::fs::create_dir_all(folder)?;
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

#[derive(Debug)]
pub struct Storage {
    path: Option<PathBuf>,
    /// `None` once the storage was erased.
    values: Mutex<Option<BTreeMap<String, Value>>>,
}

impl Storage {
    pub fn open(path: PathBuf) -> Self {
        let values = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            path: Some(path),
            values: Mutex::new(Some(values)),
        }
    }

    pub fn in_memory() -> Self {
        Self {
            path: None,
            values: Mutex::new(Some(BTreeMap::new())),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Option<BTreeMap<String, Value>>> {
        self.values
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn get(&self, key: &str) -> Value {
        let values = self.lock();
        let value = values.as_ref().and_then(|values| values.get(key));
        value.cloned().unwrap_or(Value::Null)
    }

    pub fn keys(&self) -> Vec<String> {
        self.lock()
            .iter()
            .flatten()
            .map(|(key, _)| key.clone())
            .collect()
    }

    /// Deletes everything for good. A plugin that is still about to stop can
    /// not bring it back.
    pub fn erase(&self) -> io::Result<()> {
        *self.lock() = None;
        match self.path.as_ref().map(std::fs::remove_file) {
            Some(Err(error)) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }

    /// `null` removes the key.
    pub fn set(&self, key: &str, value: Value) -> io::Result<()> {
        let mut values = self.lock();
        let Some(mut next) = values.clone() else {
            return Ok(());
        };
        if value.is_null() {
            next.remove(key);
        } else {
            next.insert(key.to_owned(), value);
        }
        if values.as_ref() == Some(&next) {
            return Ok(());
        }
        let bytes = serde_json::to_vec(&next)?;
        if bytes.len() > MAX_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::StorageFull,
                "storage is limited to 1 MB",
            ));
        }
        if let Some(path) = &self.path {
            write_atomic(path, &bytes)?;
        }
        *values = Some(next);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn persists_and_limits() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("data/demo.json");
        let storage = Storage::open(path.clone());
        storage.set("a", json!({ "b": 1 })).unwrap();
        storage.set("c", json!(2)).unwrap();
        storage.set("c", Value::Null).unwrap();
        let again = Storage::open(path);
        assert_eq!(again.get("a"), json!({ "b": 1 }));
        assert_eq!(again.keys(), ["a"]);
        assert!(again.set("big", json!("x".repeat(MAX_BYTES))).is_err());
        assert_eq!(again.keys(), ["a"]);
        again.erase().unwrap();
        again.set("a", json!(1)).unwrap();
        assert_eq!(again.get("a"), Value::Null);
        assert!(!folder.path().join("data/demo.json").exists());
    }
}
