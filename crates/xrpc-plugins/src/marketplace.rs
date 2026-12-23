//! Marketplaces and the ways to install a plugin from the web.

use std::fmt;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

use crate::{
    http::{HttpClient, HttpError},
    manifest::{Manifest, ManifestError, is_plugin_id},
    package::{MANIFEST_FILE, MAX_PACKED, Package, PackageError},
};

pub const OFFICIAL_INDEX: &str = "https://xrpc.niessen.dev/marketplace/index.json";
pub const OFFICIAL_ID: &str = "dev.xrpc.official";
/// Name of the index in a GitHub repository.
pub const INDEX_FILE: &str = "xrpc.marketplace.json";
const MAX_INDEX: usize = 10 * 1024 * 1024;
const MAX_ASSET: usize = 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum MarketplaceError {
    #[error("\"{0}\" is neither owner/repo nor an https address")]
    Source(String),
    #[error("not a marketplace index: {0}")]
    Index(String),
    #[error("{0} contains neither a release with a .xrpcplugin file nor a built plugin")]
    NoPlugin(String),
    #[error("the package does not match its entry in the marketplace: {0}")]
    Mismatch(&'static str),
    #[error(transparent)]
    Http(#[from] HttpError),
    #[error(transparent)]
    Package(#[from] PackageError),
}

/// Downloads for the app itself. A trait, so that tests need no network.
pub trait Fetch: Sync {
    fn fetch(
        &self,
        url: &Url,
        limit: usize,
    ) -> impl Future<Output = Result<Vec<u8>, HttpError>> + Send;
}

impl Fetch for HttpClient {
    async fn fetch(&self, url: &Url, limit: usize) -> Result<Vec<u8>, HttpError> {
        self.download(url, limit).await
    }
}

/// What a user types to add a marketplace or a plugin.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum SourceSpec {
    GitHub {
        owner: String,
        repo: String,
        reference: Option<String>,
    },
    Url(Url),
}

fn is_github_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

fn is_reference(reference: &str) -> bool {
    !reference.is_empty()
        && reference.len() <= 200
        && !reference.contains("..")
        && reference
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_./+".contains(&b))
}

impl SourceSpec {
    pub fn parse(input: &str) -> Result<Self, MarketplaceError> {
        let input = input.trim();
        let invalid = || MarketplaceError::Source(input.to_owned());
        let github = |path: &str, reference: Option<&str>| {
            let (owner, repo) = path.split_once('/')?;
            let repo = repo.strip_suffix(".git").unwrap_or(repo);
            let valid =
                is_github_name(owner) && is_github_name(repo) && reference.is_none_or(is_reference);
            valid.then(|| Self::GitHub {
                owner: owner.into(),
                repo: repo.into(),
                reference: reference.map(str::to_owned),
            })
        };
        if !input.contains("://") {
            let (path, reference) = match input.split_once('@') {
                Some((path, reference)) => (path, Some(reference)),
                None => (input, None),
            };
            let path = path.strip_prefix("github.com/").unwrap_or(path);
            return github(path.trim_end_matches('/'), reference).ok_or_else(invalid);
        }
        let url = Url::parse(input).map_err(|_| invalid())?;
        if url.scheme() != "https" || url.host_str().is_none() {
            return Err(invalid());
        }
        if matches!(url.host_str(), Some("github.com" | "www.github.com")) {
            let path = url.path().trim_matches('/');
            let parts: Vec<_> = path.splitn(4, '/').collect();
            match parts.as_slice() {
                [_, _] => return github(path, None).ok_or_else(invalid),
                [owner, repo, "tree", reference] => {
                    return github(&format!("{owner}/{repo}"), Some(reference)).ok_or_else(invalid);
                }
                _ => {}
            }
        }
        Ok(Self::Url(url))
    }

    /// Address of the marketplace index this source stands for.
    pub fn index_url(&self) -> Result<Url, MarketplaceError> {
        match self {
            Self::Url(url) => Ok(url.clone()),
            Self::GitHub { .. } => self.raw_file(INDEX_FILE),
        }
    }

    fn raw_file(&self, file: &str) -> Result<Url, MarketplaceError> {
        let Self::GitHub {
            owner,
            repo,
            reference,
        } = self
        else {
            return Err(MarketplaceError::Source(self.to_string()));
        };
        let reference = reference.as_deref().unwrap_or("HEAD");
        parse_url(&format!(
            "https://raw.githubusercontent.com/{owner}/{repo}/{reference}/{file}"
        ))
    }
}

/// The form that [`SourceSpec::parse`] reads back.
impl fmt::Display for SourceSpec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::GitHub {
                owner,
                repo,
                reference: None,
            } => write!(f, "{owner}/{repo}"),
            Self::GitHub {
                owner,
                repo,
                reference: Some(reference),
            } => {
                write!(f, "{owner}/{repo}@{reference}")
            }
            Self::Url(url) => url.fmt(f),
        }
    }
}

fn parse_url(text: &str) -> Result<Url, MarketplaceError> {
    Url::parse(text).map_err(|_| MarketplaceError::Source(text.to_owned()))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceEntry {
    pub manifest: Manifest,
    pub download: Url,
    pub sha256: String,
    pub size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<Url>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub readme: Option<Url>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Marketplace {
    pub id: String,
    pub name: String,
    pub description: String,
    pub homepage: Option<String>,
    pub plugins: Vec<MarketplaceEntry>,
    /// Names of the plugins that need a later version of the app to be read.
    pub newer: Vec<String>,
    /// Faulty entries.
    pub skipped: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawIndex {
    schema_version: u32,
    id: String,
    name: String,
    #[serde(default)]
    description: String,
    homepage: Option<String>,
    plugins: Vec<Value>,
}

impl Marketplace {
    /// One faulty entry does not take the others down with it.
    pub fn parse(bytes: &[u8], base: &Url) -> Result<Self, MarketplaceError> {
        let index = |message: String| MarketplaceError::Index(message);
        let raw: RawIndex =
            serde_json::from_slice(bytes).map_err(|error| index(error.to_string()))?;
        if raw.schema_version != 1 {
            return Err(index("it needs a newer version of xrpc".into()));
        }
        if !is_plugin_id(&raw.id) || raw.name.trim().is_empty() {
            return Err(index("id or name is invalid".into()));
        }
        let mut plugins: Vec<MarketplaceEntry> = Vec::new();
        let mut newer = Vec::new();
        let mut skipped = 0;
        for entry in raw.plugins {
            let name = short_name(&entry["manifest"]);
            match read_entry(entry, base) {
                Ok(entry) if !plugins.iter().any(|p| p.manifest.id == entry.manifest.id) => {
                    plugins.push(entry);
                }
                Ok(entry) => {
                    tracing::warn!(id = entry.manifest.id, "duplicate plugin");
                    skipped += 1;
                }
                Err(EntryError::Manifest(ManifestError::AppTooOld { .. })) if name.is_some() => {
                    newer.extend(name);
                }
                Err(error) => {
                    tracing::warn!(%error, marketplace = raw.id, "skipped a plugin");
                    skipped += 1;
                }
            }
        }
        Ok(Self {
            id: raw.id,
            name: raw.name.chars().take(60).collect(),
            description: raw.description.chars().take(300).collect(),
            homepage: raw.homepage.filter(|url| url.starts_with("https://")),
            plugins,
            newer,
            skipped,
        })
    }

    pub async fn load(source: &SourceSpec, client: &impl Fetch) -> Result<Self, MarketplaceError> {
        let url = source.index_url()?;
        let bytes = client.fetch(&url, MAX_INDEX).await?;
        Self::parse(&bytes, &url)
    }

    pub fn entry(&self, id: &str) -> Option<&MarketplaceEntry> {
        self.plugins.iter().find(|entry| entry.manifest.id == id)
    }
}

#[derive(Debug, thiserror::Error)]
enum EntryError {
    #[error(transparent)]
    Manifest(#[from] ManifestError),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error("{0} is not an https address")]
    Address(&'static str),
}

/// For a manifest that cannot be read as a whole.
fn short_name(manifest: &Value) -> Option<String> {
    let name = manifest["name"].as_str()?.trim();
    (!name.is_empty()).then(|| name.chars().take(40).collect())
}

fn read_entry(mut entry: Value, base: &Url) -> Result<MarketplaceEntry, EntryError> {
    // First, because it is what tells whether a later version could read the entry.
    Manifest::read(entry["manifest"].clone())?;
    for key in ["download", "icon", "readme"] {
        if let Some(path) = entry[key].as_str() {
            let url = base.join(path).map_err(|_| EntryError::Address(key))?;
            if url.scheme() != "https" {
                return Err(EntryError::Address(key));
            }
            entry[key] = url.to_string().into();
        }
    }
    Ok(serde_json::from_value(entry)?)
}

impl MarketplaceEntry {
    /// The package has to be what the marketplace showed to the user.
    pub async fn download(&self, client: &impl Fetch) -> Result<Package, MarketplaceError> {
        let bytes = client.fetch(&self.download, MAX_PACKED).await?;
        let package = Package::from_zip_checked(&bytes, &self.sha256)?;
        let (shown, real) = (&self.manifest, &package.manifest);
        if shown.id != real.id {
            return Err(MarketplaceError::Mismatch("id"));
        }
        if shown.version != real.version {
            return Err(MarketplaceError::Mismatch("version"));
        }
        if !real.permissions.within(&shown.permissions) {
            return Err(MarketplaceError::Mismatch("permissions"));
        }
        Ok(package)
    }

    pub async fn readme(&self, client: &impl Fetch) -> Result<Option<String>, MarketplaceError> {
        let Some(url) = &self.readme else {
            return Ok(None);
        };
        let bytes = client.fetch(url, MAX_ASSET).await?;
        Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
    }
}

#[derive(Deserialize)]
struct Release {
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: Url,
}

fn missing<T>(result: Result<T, HttpError>) -> Result<Option<T>, HttpError> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(HttpError::Status { status: 404, .. }) => Ok(None),
        Err(error) => Err(error),
    }
}

/// Gets a single plugin without a marketplace.
pub async fn download_plugin(
    source: &SourceSpec,
    client: &impl Fetch,
) -> Result<Package, MarketplaceError> {
    let SourceSpec::GitHub {
        owner,
        repo,
        reference,
    } = source
    else {
        let url = source.index_url()?;
        return Ok(Package::from_zip(&client.fetch(&url, MAX_PACKED).await?)?);
    };
    let release = match reference {
        Some(tag) => format!("tags/{tag}"),
        None => "latest".into(),
    };
    let release = parse_url(&format!(
        "https://api.github.com/repos/{owner}/{repo}/releases/{release}"
    ))?;
    if let Some(bytes) = missing(client.fetch(&release, MAX_ASSET).await)? {
        let release: Release = serde_json::from_slice(&bytes)
            .map_err(|error| HttpError::Network(format!("unexpected answer: {error}")))?;
        if let Some(asset) = release
            .assets
            .into_iter()
            .find(|asset| asset.name.ends_with(".xrpcplugin"))
        {
            let bytes = client
                .fetch(&asset.browser_download_url, MAX_PACKED)
                .await?;
            return Ok(Package::from_zip(&bytes)?);
        }
    }

    let get = async |file: &str| -> Result<Option<Vec<u8>>, MarketplaceError> {
        Ok(missing(
            client.fetch(&source.raw_file(file)?, MAX_PACKED).await,
        )?)
    };
    let none = || MarketplaceError::NoPlugin(source.to_string());
    let bytes = get(MANIFEST_FILE).await?.ok_or_else(none)?;
    let manifest = Manifest::parse(&bytes).map_err(PackageError::from)?;
    let mut parts = vec![(MANIFEST_FILE.to_owned(), bytes)];
    for file in [&manifest.main, &manifest.icon] {
        parts.push((file.clone(), get(file).await?.ok_or_else(none)?));
    }
    if let Some(readme) = get("README.md").await? {
        parts.push(("README.md".into(), readme));
    }
    Ok(Package::from_parts(parts)?)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::json;

    use super::*;
    use crate::{
        manifest::tests::sample,
        package::{sha256_hex, tests::parts},
    };

    #[derive(Default)]
    struct Web(BTreeMap<String, Vec<u8>>);

    impl Fetch for Web {
        async fn fetch(&self, url: &Url, _: usize) -> Result<Vec<u8>, HttpError> {
            let missing = || HttpError::Status {
                host: "test".into(),
                status: 404,
            };
            self.0.get(url.as_str()).cloned().ok_or_else(missing)
        }
    }

    impl Web {
        fn with(mut self, url: &str, content: impl Into<Vec<u8>>) -> Self {
            self.0.insert(url.into(), content.into());
            self
        }
    }

    fn package() -> Vec<u8> {
        Package::from_parts(parts("export default {}"))
            .unwrap()
            .to_zip()
            .unwrap()
    }

    fn index(change: impl FnOnce(&mut Value)) -> Vec<u8> {
        let mut index = json!({
            "schemaVersion": 1,
            "id": "com.example.market",
            "name": "Example",
            "description": "",
            "plugins": [{
                "manifest": sample(),
                "download": "packages/demo.xrpcplugin",
                "sha256": sha256_hex(&package()),
                "size": 1,
                "readme": "demo.md",
                "updatedAt": "2026-12-23T00:00:00Z",
            }],
        });
        change(&mut index);
        index.to_string().into_bytes()
    }

    #[test]
    fn reads_what_users_type() {
        for (input, expected) in [
            ("a/b", "a/b"),
            (" a/b@v1.0 ", "a/b@v1.0"),
            ("github.com/a/b/", "a/b"),
            ("https://github.com/a/b.git", "a/b"),
            ("https://github.com/a/b/tree/feat/x", "a/b@feat/x"),
            (
                "https://example.com/index.json",
                "https://example.com/index.json",
            ),
        ] {
            let spec = SourceSpec::parse(input).unwrap();
            assert_eq!(spec.to_string(), expected);
            assert_eq!(SourceSpec::parse(expected).unwrap(), spec);
        }
        for input in [
            "",
            "a",
            "a/b/c",
            "a/..",
            "a/b@../x",
            "http://example.com",
            "file:///x",
            "a b/c",
        ] {
            assert!(SourceSpec::parse(input).is_err(), "{input}");
        }
    }

    #[tokio::test]
    async fn loads_an_index_and_a_package() {
        let root = "https://raw.githubusercontent.com/a/b/HEAD";
        let web = Web::default()
            .with(&format!("{root}/xrpc.marketplace.json"), index(|_| {}))
            .with(&format!("{root}/packages/demo.xrpcplugin"), package())
            .with(&format!("{root}/demo.md"), "# Demo");
        let source = SourceSpec::parse("a/b").unwrap();
        let marketplace = Marketplace::load(&source, &web).await.unwrap();
        let entry = marketplace.entry("com.example.demo").unwrap();
        assert_eq!(
            entry.download(&web).await.unwrap().code(),
            b"export default {}"
        );
        assert_eq!(entry.readme(&web).await.unwrap().as_deref(), Some("# Demo"));
    }

    #[test]
    fn skips_faulty_entries() {
        let base = Url::parse("https://m.example/index.json").unwrap();
        let bytes = index(|index| {
            let good = index["plugins"][0].clone();
            let mut http = good.clone();
            http["download"] = json!("http://m.example/x");
            let mut future = good.clone();
            future["manifest"]["permissions"] = json!({ "camera": true });
            let mut newer = future.clone();
            newer["manifest"]["engines"]["xrpc"] = json!(">=99.0.0");
            newer["manifest"]["name"] = json!("Camera");
            index["plugins"] = json!([http, future, newer, 5, good.clone(), good]);
        });
        let marketplace = Marketplace::parse(&bytes, &base).unwrap();
        assert_eq!((marketplace.plugins.len(), marketplace.skipped), (1, 4));
        assert_eq!(marketplace.newer, ["Camera"]);
        assert!(
            Marketplace::parse(&index(|index| index["schemaVersion"] = json!(2)), &base).is_err()
        );
        assert!(Marketplace::parse(b"<html>", &base).is_err());
    }

    #[tokio::test]
    async fn refuses_a_package_that_differs_from_its_entry() {
        let base = Url::parse("https://m.example/index.json").unwrap();
        let web = Web::default().with("https://m.example/packages/demo.xrpcplugin", package());
        for (key, value, expected) in [
            ("version", json!("9.9.9"), "version"),
            ("id", json!("com.example.other"), "id"),
            ("permissions", json!({}), "permissions"),
        ] {
            let bytes = index(|index| index["plugins"][0]["manifest"][key] = value);
            let marketplace = Marketplace::parse(&bytes, &base).unwrap();
            let result = marketplace.plugins[0].download(&web).await;
            assert!(matches!(result, Err(MarketplaceError::Mismatch(what)) if what == expected));
        }
        let bytes = index(|index| index["plugins"][0]["sha256"] = json!("0".repeat(64)));
        let marketplace = Marketplace::parse(&bytes, &base).unwrap();
        assert!(marketplace.plugins[0].download(&web).await.is_err());
    }

    #[tokio::test]
    async fn prefers_a_release_over_the_repository() {
        let source = SourceSpec::parse("a/b").unwrap();
        let release = json!({ "assets": [
            { "name": "notes.txt", "browser_download_url": "https://github.com/a/b/notes.txt" },
            { "name": "demo.xrpcplugin", "browser_download_url": "https://github.com/a/b/demo" },
        ] });
        let web = Web::default()
            .with(
                "https://api.github.com/repos/a/b/releases/latest",
                release.to_string(),
            )
            .with("https://github.com/a/b/demo", package());
        assert!(download_plugin(&source, &web).await.is_ok());

        let mut web = Web::default();
        for (name, content) in parts("export default 1") {
            web = web.with(
                &format!("https://raw.githubusercontent.com/a/b/HEAD/{name}"),
                content,
            );
        }
        assert_eq!(
            download_plugin(&source, &web).await.unwrap().code(),
            b"export default 1"
        );

        let result = download_plugin(&source, &Web::default()).await;
        assert!(matches!(result, Err(MarketplaceError::NoPlugin(_))));
    }
}
