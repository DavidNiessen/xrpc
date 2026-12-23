//! `.xrpcplugin` files: zip archives with a manifest and a few files.

use std::{
    collections::BTreeMap,
    io::{self, Cursor, Read, Write},
    path::Path,
};

use sha2::{Digest, Sha256};

use crate::manifest::{Manifest, ManifestError};

pub const MAX_PACKED: usize = 5 * 1024 * 1024;
const MAX_UNPACKED: u64 = 20 * 1024 * 1024;
const MAX_FILES: usize = 200;
pub const MANIFEST_FILE: &str = "plugin.json";

#[derive(Debug, thiserror::Error)]
pub enum PackageError {
    #[error(transparent)]
    Manifest(#[from] ManifestError),
    #[error("not a plugin package: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("could not read the plugin: {0}")]
    Io(#[from] io::Error),
    #[error("the package is too large")]
    TooLarge,
    #[error("the package contains an invalid path: {0}")]
    Path(String),
    #[error("{0} is missing from the package")]
    Missing(String),
    #[error("the download does not match its checksum")]
    Checksum,
}

#[derive(Debug, Clone)]
pub struct Package {
    pub manifest: Manifest,
    files: BTreeMap<String, Vec<u8>>,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Accepts relative paths with forward slashes and ordinary names only.
fn is_safe_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 200
        && path.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with(['.', ' '])
                && part
                    .chars()
                    .all(|c| !c.is_control() && !r#"\:*?"<>|"#.contains(c))
        })
}

impl Package {
    fn from_files(files: BTreeMap<String, Vec<u8>>) -> Result<Self, PackageError> {
        let missing = |name: &str| PackageError::Missing(name.into());
        let manifest = Manifest::parse(
            files
                .get(MANIFEST_FILE)
                .ok_or_else(|| missing(MANIFEST_FILE))?,
        )?;
        for name in [&manifest.main, &manifest.icon] {
            if !files.contains_key(name) {
                return Err(missing(name));
            }
        }
        Ok(Self { manifest, files })
    }

    pub fn from_zip(bytes: &[u8]) -> Result<Self, PackageError> {
        if bytes.len() > MAX_PACKED {
            return Err(PackageError::TooLarge);
        }
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
        if archive.len() > MAX_FILES {
            return Err(PackageError::TooLarge);
        }
        let mut files = BTreeMap::new();
        let mut budget = MAX_UNPACKED;
        for index in 0..archive.len() {
            let entry = archive.by_index(index)?;
            if entry.is_dir() {
                continue;
            }
            let name = entry.name()?.into_owned();
            if !entry.is_file() || !is_safe_path(&name) {
                return Err(PackageError::Path(name));
            }
            // The size in the header may be wrong, so the limit applies to the data itself.
            let mut data = Vec::new();
            entry.take(budget + 1).read_to_end(&mut data)?;
            budget = budget
                .checked_sub(data.len() as u64)
                .ok_or(PackageError::TooLarge)?;
            files.insert(name, data);
        }
        Self::from_files(files)
    }

    pub fn from_zip_checked(bytes: &[u8], sha256: &str) -> Result<Self, PackageError> {
        if !sha256_hex(bytes).eq_ignore_ascii_case(sha256) {
            return Err(PackageError::Checksum);
        }
        Self::from_zip(bytes)
    }

    /// Reads only the files a plugin consists of, so a development folder may
    /// hold sources and dependencies as well.
    pub fn from_dir(folder: &Path) -> Result<Self, PackageError> {
        let read = |name: &str| -> Result<Option<Vec<u8>>, PackageError> {
            let path = folder.join(name);
            match std::fs::metadata(&path) {
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
                Err(error) => Err(error.into()),
                Ok(meta) if meta.len() > MAX_UNPACKED => Err(PackageError::TooLarge),
                Ok(_) => Ok(Some(std::fs::read(path)?)),
            }
        };
        let bytes =
            read(MANIFEST_FILE)?.ok_or_else(|| PackageError::Missing(MANIFEST_FILE.into()))?;
        let manifest = Manifest::parse(&bytes)?;
        let mut files = BTreeMap::from([(MANIFEST_FILE.to_owned(), bytes)]);
        for name in [manifest.main.as_str(), manifest.icon.as_str(), "README.md"] {
            if let Some(data) = read(name)? {
                files.insert(name.to_owned(), data);
            }
        }
        Self::from_files(files)
    }

    pub fn from_parts(
        parts: impl IntoIterator<Item = (String, Vec<u8>)>,
    ) -> Result<Self, PackageError> {
        Self::from_files(parts.into_iter().collect())
    }

    pub fn file(&self, name: &str) -> Option<&[u8]> {
        self.files.get(name).map(Vec::as_slice)
    }

    pub fn code(&self) -> &[u8] {
        self.file(&self.manifest.main).unwrap_or_default()
    }

    pub fn icon(&self) -> &[u8] {
        self.file(&self.manifest.icon).unwrap_or_default()
    }

    pub fn readme(&self) -> Option<String> {
        self.file("README.md")
            .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
    }

    /// Replaces `folder` with the content of the package. The old content stays
    /// untouched until the new one is complete on disk.
    pub fn install_to(&self, folder: &Path) -> io::Result<()> {
        let parent = folder.parent().ok_or(io::ErrorKind::InvalidInput)?;
        std::fs::create_dir_all(parent)?;
        let staging = tempfile::Builder::new()
            .prefix(".install-")
            .tempdir_in(parent)?;
        for (name, data) in &self.files {
            let path = staging.path().join(name);
            if let Some(folder) = path.parent() {
                std::fs::create_dir_all(folder)?;
            }
            std::fs::write(path, data)?;
        }
        let fresh = staging.keep();
        let result = (|| {
            if folder.exists() {
                std::fs::remove_dir_all(folder)?;
            }
            std::fs::rename(&fresh, folder)
        })();
        if result.is_err() {
            let _ = std::fs::remove_dir_all(&fresh);
        }
        result
    }

    pub fn to_zip(&self) -> Result<Vec<u8>, PackageError> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in &self.files {
            writer.start_file(name, zip::write::SimpleFileOptions::default())?;
            writer.write_all(data)?;
        }
        Ok(writer.finish()?.into_inner())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::manifest::tests::sample;

    pub fn parts(code: &str) -> Vec<(String, Vec<u8>)> {
        vec![
            (MANIFEST_FILE.into(), sample().to_string().into_bytes()),
            ("main.js".into(), code.into()),
            ("icon.svg".into(), b"<svg/>".to_vec()),
        ]
    }

    fn zip(files: &[(String, Vec<u8>)]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in files {
            writer
                .start_file(name.as_str(), zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(data).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    #[test]
    fn round_trips_through_zip_and_disk() {
        let package = Package::from_parts(parts("export default {}")).unwrap();
        let again = Package::from_zip(&package.to_zip().unwrap()).unwrap();
        assert_eq!(again.code(), b"export default {}");
        let folder = tempfile::tempdir().unwrap();
        let target = folder.path().join("plugins/demo");
        again.install_to(&target).unwrap();
        std::fs::write(target.join("stale.txt"), "x").unwrap();
        again.install_to(&target).unwrap();
        assert!(!target.join("stale.txt").exists());
        assert_eq!(Package::from_dir(&target).unwrap().icon(), b"<svg/>");
        assert_eq!(
            std::fs::read_dir(target.parent().unwrap()).unwrap().count(),
            1
        );
    }

    #[test]
    fn rejects_paths_that_leave_the_package() {
        for name in [
            "../x.js",
            "/etc/x",
            "a/../../x",
            "a\\..\\x",
            "C:x",
            ".hidden",
            "a//b",
            "nul.",
        ] {
            let mut files = parts("");
            files.push((name.into(), b"x".to_vec()));
            assert!(
                matches!(Package::from_zip(&zip(&files)), Err(PackageError::Path(_))),
                "{name}"
            );
        }
    }

    #[test]
    fn rejects_bombs_and_missing_files() {
        let mut files = parts("");
        files.push(("big.txt".into(), vec![0; MAX_UNPACKED as usize + 1]));
        let bytes = zip(&files);
        assert!(bytes.len() < MAX_PACKED);
        assert!(matches!(
            Package::from_zip(&bytes),
            Err(PackageError::TooLarge)
        ));
        assert!(matches!(
            Package::from_zip(&zip(&parts("")[..2])),
            Err(PackageError::Missing(name)) if name == "icon.svg"
        ));
        assert!(Package::from_zip(b"hello").is_err());
    }

    #[test]
    fn verifies_the_checksum() {
        let bytes = zip(&parts(""));
        assert!(Package::from_zip_checked(&bytes, &sha256_hex(&bytes)).is_ok());
        assert!(matches!(
            Package::from_zip_checked(&bytes, &sha256_hex(b"")),
            Err(PackageError::Checksum)
        ));
    }
}
