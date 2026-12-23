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
    values: Mutex<BTreeMap<String, Value>>,
}

impl Storage {
    pub fn open(path: PathBuf) -> Self {
        let values = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            path: Some(path),
            values: Mutex::new(values),
        }
    }

    pub fn in_memory() -> Self {
        Self {
            path: None,
            values: Mutex::default(),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, BTreeMap<String, Value>> {
        self.values
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn get(&self, key: &str) -> Value {
        self.lock().get(key).cloned().unwrap_or(Value::Null)
    }

    pub fn keys(&self) -> Vec<String> {
        self.lock().keys().cloned().collect()
    }

    /// `null` removes the key.
    pub fn set(&self, key: &str, value: Value) -> io::Result<()> {
        let mut values = self.lock();
        let mut next = values.clone();
        if value.is_null() {
            next.remove(key);
        } else {
            next.insert(key.to_owned(), value);
        }
        if next == *values {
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
        *values = next;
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
    }
}
