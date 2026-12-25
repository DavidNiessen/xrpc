//! Getting plugins: always in two steps, so that the user decides about exactly
//! the package that is then installed.

use std::{collections::BTreeMap, path::PathBuf, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::time::Instant;
use ts_rs::TS;
use url::Url;
use xrpc_plugins::{
    HttpClient, Manifest, Marketplace, Package, Permissions,
    http::HttpError,
    marketplace::{Fetch, OFFICIAL_INDEX, SourceSpec, download_plugin},
    package::{MAX_PACKED, PackageError},
    storage::Storage,
};

use crate::{
    app::{App, AppError, State, lock},
    config::{PluginEntry, PluginSource, plugin_source},
    plugins::{Installed, data_file, data_url, forget_secrets, move_secrets},
    view::{MarketplaceView, UpdateView},
};

/// xrpc runs for weeks. New plugins should not wait for its next start.
const MARKETPLACE_AGE: Duration = Duration::from_secs(10 * 60);

#[derive(Clone)]
pub struct KnownMarketplace {
    pub view: MarketplaceView,
    read_at: Instant,
}

/// The web, or what a test puts in its place.
pub enum Web {
    Http(HttpClient),
    #[cfg(test)]
    Fake(std::sync::Mutex<std::collections::BTreeMap<String, Vec<u8>>>),
}

impl Fetch for Web {
    async fn fetch(&self, url: &Url, limit: usize) -> Result<Vec<u8>, HttpError> {
        match self {
            Self::Http(client) => client.fetch(url, limit).await,
            #[cfg(test)]
            Self::Fake(pages) => {
                lock(pages)
                    .get(url.as_str())
                    .cloned()
                    .ok_or_else(|| HttpError::Status {
                        host: "test".into(),
                        status: 404,
                    })
            }
        }
    }
}

pub struct Pending {
    package: Package,
    source: PluginSource,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum InstallRequest {
    Marketplace {
        /// Empty for the official one.
        source: String,
        id: String,
    },
    /// `owner/repo` or an address
    Direct {
        source: String,
    },
    File {
        path: PathBuf,
    },
    Folder {
        path: PathBuf,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct InstallPreview {
    /// Proves which package the user has seen.
    pub token: String,
    #[ts(type = "import('@xrpc/schema').PluginManifest")]
    pub manifest: Manifest,
    pub icon: Option<String>,
    pub readme: Option<String>,
    pub source: PluginSource,
    /// Version that is replaced.
    pub installed: Option<String>,
    /// Permissions that the installed version did not have.
    #[ts(type = "import('@xrpc/schema').PluginPermissions")]
    pub asks_for: Permissions,
    /// Where a plugin with this id came from so far, if that is another place or
    /// cannot be told. Its settings, keys and data are only for this one if the
    /// user says so.
    pub replaces: Option<PluginSource>,
    /// Addresses the user has entered, which the plugin keeps using.
    #[ts(type = "Record<string, unknown>")]
    pub addresses: BTreeMap<String, Value>,
}

/// Whether both can only come from the same people. Nothing tells where a file is from.
fn is_same_origin(a: &PluginSource, b: &PluginSource) -> bool {
    a == b && *a != PluginSource::File
}

fn official() -> Result<SourceSpec, AppError> {
    Ok(SourceSpec::parse(OFFICIAL_INDEX)?)
}

fn spec(source: &str) -> Result<SourceSpec, AppError> {
    if source.is_empty() {
        official()
    } else {
        Ok(SourceSpec::parse(source)?)
    }
}

impl App {
    /// All marketplaces. Read again if they are old or `refresh` is set.
    pub async fn marketplaces(&self, refresh: bool) -> Vec<MarketplaceView> {
        let age = if refresh {
            Duration::ZERO
        } else {
            MARKETPLACE_AGE
        };
        self.read_marketplaces(age).await
    }

    async fn read_marketplaces(&self, max_age: Duration) -> Vec<MarketplaceView> {
        let (sources, show_official) = {
            let state = lock(&self.inner.state);
            (
                state.config.marketplaces.clone(),
                state.config.settings.show_official,
            )
        };
        let mut markets = self.inner.markets.lock().await;
        let mut read = Vec::new();
        for source in std::iter::once(String::new()).chain(sources) {
            let known = markets
                .iter()
                .find(|known| known.view.source == source && known.view.error.is_none());
            if let Some(known) = known
                && known.read_at.elapsed() < max_age
            {
                read.push(known.clone());
                continue;
            }
            let view = self.load_marketplace(&source).await;
            // Without a connection, the list from before is better than none.
            read.push(match known {
                Some(known) if view.error.is_some() => known.clone(),
                _ => KnownMarketplace {
                    view,
                    read_at: Instant::now(),
                },
            });
        }
        *markets = read;
        let views = markets.iter().map(|known| known.view.clone());
        views
            .filter(|view| show_official || !view.official)
            .collect()
    }

    async fn load_marketplace(&self, source: &str) -> MarketplaceView {
        let result = match spec(source) {
            Ok(spec) => Marketplace::load(&spec, &self.inner.web)
                .await
                .map_err(AppError::from),
            Err(error) => Err(error),
        };
        let (content, error) = match result {
            Ok(content) => (Some(content), None),
            Err(error) => (None, Some(error.to_string())),
        };
        MarketplaceView {
            source: source.into(),
            official: source.is_empty(),
            error,
            content,
        }
    }

    /// Adds a marketplace only if it can be read.
    pub async fn add_marketplace(&self, input: &str) -> Result<MarketplaceView, AppError> {
        let spec = SourceSpec::parse(input)?;
        if spec == official()? {
            return Err(AppError::Invalid("This is the official marketplace".into()));
        }
        let view = self.load_marketplace(&spec.to_string()).await;
        if let Some(error) = view.error {
            return Err(AppError::Invalid(error));
        }
        self.add_marketplace_source(&spec)?;
        let mut markets = self.inner.markets.lock().await;
        markets.retain(|known| known.view.source != view.source);
        markets.push(KnownMarketplace {
            view: view.clone(),
            read_at: Instant::now(),
        });
        Ok(view)
    }

    async fn marketplace(&self, source: &str) -> Result<Marketplace, AppError> {
        // What the user has just seen, however old it is.
        let views = self.read_marketplaces(Duration::MAX).await;
        let known = views.into_iter().find(|view| view.source == source);
        let view = match known {
            Some(view) if view.error.is_none() => view,
            _ => self.load_marketplace(source).await,
        };
        view.content
            .ok_or_else(|| AppError::Invalid(view.error.unwrap_or_default()))
    }

    pub async fn marketplace_readme(
        &self,
        source: &str,
        id: &str,
    ) -> Result<Option<String>, AppError> {
        let marketplace = self.marketplace(source).await?;
        let entry = marketplace
            .entry(id)
            .ok_or_else(|| AppError::NotFound(id.into()))?;
        Ok(entry.readme(&self.inner.web).await?)
    }

    async fn obtain(&self, request: InstallRequest) -> Result<(Package, PluginSource), AppError> {
        Ok(match request {
            InstallRequest::Marketplace { source, id } => {
                let marketplace = self.marketplace(&source).await?;
                let entry = marketplace
                    .entry(&id)
                    .ok_or_else(|| AppError::NotFound(id.clone()))?;
                (
                    entry.download(&self.inner.web).await?,
                    PluginSource::Marketplace { source },
                )
            }
            InstallRequest::Direct { source } => {
                let spec = SourceSpec::parse(&source)?;
                let package = download_plugin(&spec, &self.inner.web).await?;
                (
                    package,
                    PluginSource::Direct {
                        source: spec.to_string(),
                    },
                )
            }
            InstallRequest::File { path } => {
                let size = std::fs::metadata(&path).map_err(PackageError::Io)?.len();
                if size > MAX_PACKED as u64 {
                    return Err(PackageError::TooLarge.into());
                }
                let bytes = std::fs::read(path).map_err(PackageError::Io)?;
                (Package::from_zip(&bytes)?, PluginSource::File)
            }
            InstallRequest::Folder { path } => {
                (Package::from_dir(&path)?, PluginSource::Folder { path })
            }
        })
    }

    /// Gets the package and tells what it is and what it wants.
    pub async fn prepare_install(
        &self,
        request: InstallRequest,
    ) -> Result<InstallPreview, AppError> {
        let (package, source) = self.obtain(request).await?;
        package
            .manifest
            .check_compatible(&self.inner.options.version)
            .map_err(PackageError::from)?;
        let state = lock(&self.inner.state);
        let here = state.installed.get(&package.manifest.id);
        let entry = state.config.plugins.get(&package.manifest.id);
        let replaces = entry
            .map(|entry| entry.source.clone())
            .filter(|before| !is_same_origin(before, &source));
        let before = here
            .filter(|_| replaces.is_none())
            .map(|plugin| plugin.manifest.permissions.clone())
            .unwrap_or_default();
        let addresses = package
            .manifest
            .address_settings()
            .filter_map(|setting| {
                let value = entry?.settings.get(&setting.key)?;
                Some((setting.key.clone(), value.clone()))
            })
            .collect();
        let preview = InstallPreview {
            token: uuid::Uuid::new_v4().to_string(),
            icon: data_url(&package.manifest.icon, package.icon()),
            readme: package.readme(),
            source: source.clone(),
            installed: here.map(|plugin| plugin.manifest.version.to_string()),
            asks_for: package.manifest.permissions.without(&before),
            replaces,
            addresses,
            manifest: package.manifest.clone(),
        };
        drop(state);
        let mut pending = lock(&self.inner.pending);
        // Only one dialog can be open, so older packages are of no use.
        pending.clear();
        pending.insert(preview.token.clone(), Pending { package, source });
        Ok(preview)
    }

    pub fn cancel_install(&self, token: &str) {
        lock(&self.inner.pending).remove(token);
    }

    /// Installs what [`Self::prepare_install`] returned. The user may have left
    /// out some of the permissions. `keep` hands over what a plugin of the same id
    /// from another place had; between versions from the same place that is a given.
    pub fn confirm_install(
        &self,
        token: &str,
        granted: &Permissions,
        keep: bool,
    ) -> Result<String, AppError> {
        let Pending { package, source } = lock(&self.inner.pending)
            .remove(token)
            .ok_or_else(|| AppError::Invalid("Please start the installation again".into()))?;
        let id = package.manifest.id.clone();
        self.change(|state| {
            let known = state.config.plugins.get(&id);
            let fresh = !keep && known.is_some_and(|entry| !is_same_origin(&entry.source, &source));
            self.put(state, &package, source, granted, fresh)?;
            if let Some(entry) = state.config.plugins.get_mut(&id) {
                package.manifest.accept_addresses(&mut entry.settings);
            }
            Ok(())
        })?;
        Ok(id)
    }

    fn put(
        &self,
        state: &mut State,
        package: &Package,
        source: PluginSource,
        granted: &Permissions,
        fresh: bool,
    ) -> Result<(), AppError> {
        let folder = &self.inner.options.folder;
        let manifest = &package.manifest;
        if !matches!(source, PluginSource::Folder { .. }) {
            package.install_to(&folder.join("plugins").join(&manifest.id))?;
        }
        let secrets = &*self.inner.options.secrets;
        let data = folder.join("data");
        let before = state.installed.remove(&manifest.id);
        if fresh {
            match &before {
                Some(before) => before.storage.erase()?,
                None => Storage::open(data_file(&data, &manifest.id)).erase()?,
            }
            if let Some(entry) = state.config.plugins.remove(&manifest.id) {
                forget_secrets(&manifest.id, &entry, secrets);
            }
        }
        let mut plugin = Installed::new(package, &data);
        if let Some(before) = before.filter(|_| !fresh) {
            plugin.log = before.log;
            // The old version may still write something while it stops.
            plugin.storage = before.storage;
        }
        state.installed.insert(manifest.id.clone(), plugin);

        let granted = manifest.permissions.intersect(granted);
        match state.config.plugins.get_mut(&manifest.id) {
            Some(entry) => {
                entry.name.clone_from(&manifest.name);
                (entry.source, entry.granted) = (source, granted);
                move_secrets(manifest, entry, secrets);
            }
            None => {
                let entry = PluginEntry {
                    name: manifest.name.clone(),
                    source,
                    enabled: true,
                    granted,
                    settings: Default::default(),
                    secrets: Default::default(),
                    template: Default::default(),
                    conditions: Default::default(),
                };
                state.config.plugins.insert(manifest.id.clone(), entry);
                // What was just installed should be seen, so it comes first.
                let source = plugin_source(&manifest.id);
                if !state.config.order.contains(&source) {
                    state.config.order.insert(0, source);
                }
            }
        }
        Ok(())
    }

    /// Looks for new versions. Installs those that want nothing new, if the user
    /// allows it, and marks the others.
    pub async fn check_plugin_updates(&self) {
        let (installed, automatic) = {
            let state = lock(&self.inner.state);
            let list: Vec<_> = state
                .config
                .plugins
                .iter()
                .filter_map(|(id, entry)| {
                    let manifest = state.installed.get(id)?.manifest.clone();
                    Some((id.clone(), entry.source.clone(), manifest))
                })
                .collect();
            (list, state.config.settings.update_plugins)
        };
        if installed
            .iter()
            .any(|(_, source, _)| matches!(source, PluginSource::Marketplace { .. }))
        {
            self.marketplaces(true).await;
        }
        for (id, source, current) in installed {
            if let Err(error) = self.check_plugin(&id, source, &current, automatic).await {
                tracing::warn!(id, %error, "could not check a plugin for updates");
            }
        }
    }

    async fn check_plugin(
        &self,
        id: &str,
        source: PluginSource,
        current: &Manifest,
        automatic: bool,
    ) -> Result<(), AppError> {
        let (manifest, package) = match &source {
            PluginSource::Marketplace { source } => {
                let marketplace = self.marketplace(source).await?;
                let Some(entry) = marketplace.entry(id) else {
                    return Ok(());
                };
                (entry.manifest.clone(), None)
            }
            PluginSource::Direct { source } => {
                let package = download_plugin(&SourceSpec::parse(source)?, &self.inner.web).await?;
                (package.manifest.clone(), Some(package))
            }
            PluginSource::File | PluginSource::Folder { .. } => return Ok(()),
        };
        let newer = manifest.id == id
            && manifest.version > current.version
            && manifest
                .check_compatible(&self.inner.options.version)
                .is_ok();
        if !newer {
            return self.mark_update(id, None);
        }
        let asks_for = manifest.permissions.without(&current.permissions);
        if !automatic || !asks_for.is_empty() {
            let asks_for = Some(asks_for).filter(|permissions| !permissions.is_empty());
            return self.mark_update(
                id,
                Some(UpdateView {
                    version: manifest.version,
                    asks_for,
                }),
            );
        }
        let package = match package {
            Some(package) => package,
            None => {
                let request = InstallRequest::Marketplace {
                    source: match &source {
                        PluginSource::Marketplace { source } => source.clone(),
                        _ => String::new(),
                    },
                    id: id.into(),
                };
                self.obtain(request).await?.0
            }
        };
        self.change(|state| {
            let Some(entry) = state.config.plugins.get(id) else {
                return Ok(());
            };
            // What the user took away stays away.
            let revoked = current.permissions.without(&entry.granted);
            let granted = package.manifest.permissions.without(&revoked);
            self.put(state, &package, source, &granted, false)
        })
    }

    fn mark_update(&self, id: &str, update: Option<UpdateView>) -> Result<(), AppError> {
        let unchanged = lock(&self.inner.state)
            .installed
            .get(id)
            .is_none_or(|plugin| plugin.update == update);
        if unchanged {
            return Ok(());
        }
        self.change(|state| {
            if let Some(plugin) = state.installed.get_mut(id) {
                plugin.update = update;
            }
            Ok(())
        })
    }

    /// The request that gets the newest version of an installed plugin, or the
    /// missing files of one from a backup.
    pub fn update_request(&self, id: &str) -> Result<InstallRequest, AppError> {
        let state = lock(&self.inner.state);
        let entry = state
            .config
            .plugins
            .get(id)
            .ok_or_else(|| AppError::NotFound(id.into()))?;
        match &entry.source {
            PluginSource::Marketplace { source } => Ok(InstallRequest::Marketplace {
                source: source.clone(),
                id: id.into(),
            }),
            PluginSource::Direct { source } => Ok(InstallRequest::Direct {
                source: source.clone(),
            }),
            PluginSource::Folder { path } => Ok(InstallRequest::Folder { path: path.clone() }),
            PluginSource::File => Err(AppError::Invalid(
                "This plugin came from a file. Please choose it again".into(),
            )),
        }
    }
}
