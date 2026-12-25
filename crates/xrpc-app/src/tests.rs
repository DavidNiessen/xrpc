//! The whole application against a made-up Discord and a made-up web.

use std::{collections::BTreeMap, path::Path, sync::Arc, time::Duration};

use serde_json::{Value, json};
use tokio::time::timeout;
use xrpc_core::ActivityType;
use xrpc_core::discord::Endpoints;
use xrpc_plugins::{
    Package, Permissions, environment::FakeEnvironment, marketplace::OFFICIAL_INDEX,
    package::sha256_hex,
};

use crate::{
    App, AppOptions, InstallRequest, LiveView, MemoryStore, PluginSource, Presence, SourceState,
    app::lock, install::Web,
};

const ID: &str = "com.example.demo";
const CODE: &str = "export default {
    update: (xrpc) => xrpc.settings.word === 'none' ? null : {
        variables: { word: xrpc.settings.word },
        presence: xrpc.settings.word === 'bye' ? { type: 'listening' } : {},
    },
};";

struct Fixture {
    app: App,
    environment: Arc<FakeEnvironment>,
    folder: tempfile::TempDir,
}

fn options(folder: &Path, environment: Arc<FakeEnvironment>) -> AppOptions {
    AppOptions {
        folder: folder.join("app"),
        version: "1.0.0".parse().unwrap(),
        environment,
        secrets: Arc::new(MemoryStore::default()),
        endpoints: Endpoints(vec![folder.join("discord-ipc-0")]),
    }
}

fn manifest(version: &str, network: &[&str]) -> Value {
    json!({
        "manifestVersion": 1,
        "id": ID,
        "name": "Demo",
        "version": version,
        "description": "For tests",
        "author": { "name": "Tester" },
        "license": "MIT",
        "engines": { "xrpc": ">=1.0.0" },
        "main": "main.js", "categories": ["other"], "interval": 1,
        "icon": "icon.svg",
        "permissions": { "network": network },
        "settings": [
            { "key": "word", "type": "text", "label": "Word", "default": "hello" },
            { "key": "token", "type": "secret", "label": "Token" },
        ],
        "presence": { "type": "playing", "details": "Says {word}" },
    })
}

fn package(version: &str, network: &[&str]) -> Package {
    pack(&manifest(version, network))
}

fn pack(manifest: &Value) -> Package {
    let files = BTreeMap::from([
        ("plugin.json".to_owned(), manifest.to_string().into_bytes()),
        ("main.js".to_owned(), CODE.into()),
        (
            "icon.svg".to_owned(),
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec(),
        ),
        ("README.md".to_owned(), b"# Demo".to_vec()),
    ]);
    Package::from_parts(files).unwrap()
}

impl Fixture {
    fn new() -> Self {
        let folder = tempfile::tempdir().unwrap();
        let environment = Arc::new(FakeEnvironment::default());
        let web = |_| Web::Fake(Default::default());
        let app = App::start_with(options(folder.path(), environment.clone()), web).unwrap();
        Self {
            app,
            environment,
            folder,
        }
    }

    fn publish(&self, version: &str, network: &[&str]) {
        self.publish_as(&manifest(version, network));
    }

    fn publish_as(&self, manifest: &Value) {
        let package = pack(manifest).to_zip().unwrap();
        let index = json!({
            "schemaVersion": 1, "id": "dev.xrpc.official", "name": "Official", "description": "",
            "plugins": [{
                "manifest": manifest, "download": "demo.xrpcplugin",
                "sha256": sha256_hex(&package), "size": package.len(), "readme": "demo.md",
                "updatedAt": "2026-12-23T00:00:00Z",
            }],
        });
        let Web::Fake(pages) = &self.app.inner.web else {
            unreachable!()
        };
        let mut pages = lock(pages);
        pages.insert(OFFICIAL_INDEX.into(), index.to_string().into_bytes());
        pages.insert(
            OFFICIAL_INDEX.replace("index.json", "demo.xrpcplugin"),
            package,
        );
    }

    async fn install(&self) {
        let request = InstallRequest::Marketplace {
            source: String::new(),
            id: ID.into(),
        };
        let preview = self.app.prepare_install(request).await.unwrap();
        self.app
            .confirm_install(&preview.token, &preview.manifest.permissions, false)
            .unwrap();
    }

    fn set(&self, values: Value) {
        let values = serde_json::from_value(values).unwrap();
        self.app.set_plugin_settings(ID, values).unwrap();
    }

    fn secret(&self, key: &str) -> Option<String> {
        self.app.inner.options.secrets.get(&format!("{ID}/{key}"))
    }

    fn setting(&self, key: &str) -> Value {
        self.app.snapshot().plugins[0].settings[key].clone()
    }

    fn version(&self) -> String {
        self.app.snapshot().plugins[0]
            .manifest
            .as_ref()
            .unwrap()
            .version
            .to_string()
    }

    async fn until(&self, check: impl Fn(&LiveView) -> bool) -> LiveView {
        let waiting = async {
            loop {
                let live = self.app.live();
                if check(&live) {
                    return live;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        match timeout(Duration::from_secs(10), waiting).await {
            Ok(live) => live,
            Err(_) => panic!("{:#?}", self.app.live()),
        }
    }

    async fn details(&self, expected: Option<&str>) -> LiveView {
        self.until(|live| shown(live) == expected).await
    }
}

fn shown(live: &LiveView) -> Option<&str> {
    live.shown.as_ref()?.presence.details.as_deref()
}

fn presence(details: &str) -> Presence {
    let mut presence = Presence {
        name: details.into(),
        enabled: true,
        ..Default::default()
    };
    presence.template.details = Some(details.into());
    presence
}

/// Discord on Windows uses a named pipe, which is only another way to connect.
#[cfg(unix)]
mod discord {
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::{UnixListener, UnixStream},
    };

    use super::*;

    async fn read(stream: &mut UnixStream) -> Value {
        stream.read_u32_le().await.unwrap();
        let mut body = vec![0; stream.read_u32_le().await.unwrap() as usize];
        stream.read_exact(&mut body).await.unwrap();
        serde_json::from_slice(&body).unwrap()
    }

    #[tokio::test]
    async fn a_presence_reaches_discord_with_the_button_of_xrpc() {
        let folder = tempfile::tempdir().unwrap();
        let discord = UnixListener::bind(folder.path().join("discord-ipc-0")).unwrap();
        let app = App::start(options(folder.path(), Arc::default())).unwrap();
        let mut own = presence("Hello {username}");
        let id = app.save_presence(own.clone()).unwrap();

        let (mut stream, _) = discord.accept().await.unwrap();
        assert_eq!(
            read(&mut stream).await["client_id"],
            crate::DEFAULT_CLIENT_ID
        );
        let ready = json!({
        "cmd": "DISPATCH", "evt": "READY",
        "data": { "user": { "id": "7", "username": "dev", "global_name": "Dev", "avatar": null } },
    })
    .to_string();
        stream.write_u32_le(1).await.unwrap();
        stream.write_u32_le(ready.len() as u32).await.unwrap();
        stream.write_all(ready.as_bytes()).await.unwrap();

        let activity = async |stream: &mut UnixStream, wanted: &str| loop {
            let activity = read(stream).await["args"]["activity"].take();
            if activity["details"] == wanted {
                return activity;
            }
        };
        let limit = Duration::from_secs(10);
        let sent = timeout(limit, activity(&mut stream, "Hello Dev"))
            .await
            .unwrap();
        assert_eq!(sent["buttons"][0]["url"], "https://xrpc.niessen.dev");

        own.id = id;
        own.template.details = Some("Bye".into());
        own.template.buttons = Some(Vec::new());
        app.save_presence(own).unwrap();
        let sent = timeout(limit, activity(&mut stream, "Bye")).await.unwrap();
        assert_eq!(sent["buttons"], Value::Null);
    }
}

#[tokio::test]
async fn order_pause_pin_and_conditions_decide() {
    let test = Fixture::new();
    let app = &test.app;
    let low = app.save_presence(presence("low")).unwrap();
    let mut high = presence("high");
    high.conditions.processes = vec!["Game.exe".into()];
    let high = app.save_presence(high).unwrap();
    let source = |id: &str| format!("presence:{id}");

    test.details(Some("low")).await;
    FakeEnvironment::set(&test.environment.processes, ["game".to_owned()].into());
    test.details(Some("high")).await;
    app.set_pinned(Some(source(&low))).unwrap();
    test.details(Some("low")).await;
    app.set_pinned(None).unwrap();
    app.set_order(vec![source(&low), source(&high)]).unwrap();
    test.details(Some("low")).await;
    app.set_enabled(&source(&low), false).unwrap();
    test.details(Some("high")).await;
    app.set_paused(true).unwrap();
    test.details(None).await;
    app.set_paused(false).unwrap();
    app.delete_presence(&high).unwrap();
    test.details(None).await;
    assert_eq!(app.snapshot().order, [source(&low)]);

    app.set_enabled(&source(&low), true).unwrap();
    test.details(Some("low")).await;
    let mut settings = app.snapshot().settings;
    settings.hidden_while = vec!["game".into()];
    app.set_settings(settings.clone()).unwrap();
    assert!(test.details(None).await.hidden);
    settings.hidden_while.clear();
    settings.idle_minutes = Some(5);
    app.set_settings(settings.clone()).unwrap();
    test.details(Some("low")).await;
    FakeEnvironment::set(&test.environment.idle, Some(Duration::from_secs(301)));
    test.details(None).await;
    settings.client_id = "abc".into();
    assert!(app.set_settings(settings).is_err());
}

#[tokio::test]
async fn plugins_run_with_their_settings_and_can_be_changed() {
    let test = Fixture::new();
    test.publish("1.0.0", &["api.example"]);
    let markets = test.app.marketplaces(false).await;
    assert_eq!(
        markets[0].content.as_ref().unwrap().plugins.len(),
        1,
        "{markets:?}"
    );
    test.install().await;
    test.details(Some("Says hello")).await;

    let settings = [("word", json!("none")), ("token", json!(" abc "))];
    let settings = settings.map(|(key, value)| (key.to_owned(), value)).into();
    test.app.set_plugin_settings(ID, settings).unwrap();
    test.until(|live| live.sources[0].state == SourceState::Inactive)
        .await;
    let plugin = test.app.snapshot().plugins.remove(0);
    assert_eq!(plugin.secrets, ["token"]);
    assert!(!plugin.settings.contains_key("token"));
    let saved = std::fs::read_to_string(test.folder.path().join("app/config.json")).unwrap();
    assert!(!saved.contains("abc"), "{saved}");
    assert!(!test.app.export_backup().contains("abc"));

    let settings = [("word".to_owned(), json!("bye"))].into();
    test.app.set_plugin_settings(ID, settings).unwrap();
    let template = xrpc_core::PresenceTemplate {
        state: Some("I say {word|upper}".into()),
        ..Default::default()
    };
    test.app.set_plugin_template(ID, template).unwrap();
    let live = test
        .until(|live| {
            live.shown
                .as_ref()
                .is_some_and(|s| s.presence.state.is_some())
        })
        .await;
    assert_eq!(
        live.shown.unwrap().presence.state.as_deref(),
        Some("I say BYE")
    );
    // The editor starts from what the plugin suggests, not from what the user made of it.
    let suggested = live.sources[0].template.clone().unwrap();
    assert_eq!(suggested.activity_type, Some(ActivityType::Listening));
    assert_eq!(suggested.details.as_deref(), Some("Says {word}"));
    assert_eq!(suggested.state, None);

    test.app.uninstall_plugin(ID).unwrap();
    test.details(None).await;
    assert!(test.app.snapshot().plugins.is_empty());
    assert!(!test.folder.path().join("app/plugins").join(ID).exists());
}

#[tokio::test]
async fn updates_only_come_alone_when_they_want_nothing_new() {
    let test = Fixture::new();
    test.publish("1.0.0", &["a.example", "b.example"]);
    test.install().await;
    let revoked: Permissions = serde_json::from_value(json!({ "network": ["a.example"] })).unwrap();
    test.app
        .set_plugin_permissions(ID, revoked.clone())
        .unwrap();

    test.publish("1.1.0", &["a.example", "b.example"]);
    test.app.check_plugin_updates().await;
    assert_eq!(test.version(), "1.1.0");
    assert_eq!(test.app.snapshot().plugins[0].granted, revoked);
    test.details(Some("Says hello")).await;

    test.publish("1.2.0", &["a.example", "c.example"]);
    test.app.check_plugin_updates().await;
    assert_eq!(test.version(), "1.1.0");
    let update = test.app.snapshot().plugins.remove(0).update.unwrap();
    assert_eq!(update.version.to_string(), "1.2.0");
    let asks_for = json!(update.asks_for.unwrap());
    assert_eq!(asks_for["network"], json!(["c.example"]));

    let request = test.app.update_request(ID).unwrap();
    let preview = test.app.prepare_install(request).await.unwrap();
    assert_eq!(preview.installed.as_deref(), Some("1.1.0"));
    test.app.cancel_install(&preview.token);
    assert!(
        test.app
            .confirm_install(&preview.token, &revoked, false)
            .is_err()
    );
    assert_eq!(test.version(), "1.1.0");
    test.install().await;
    assert_eq!(test.version(), "1.2.0");
    assert_eq!(test.app.snapshot().plugins[0].update, None);
}

#[tokio::test]
async fn everything_is_there_after_a_restart_and_a_backup() {
    let test = Fixture::new();
    test.publish("1.0.0", &["a.example"]);
    test.install().await;
    let settings = [("word".to_owned(), json!("again"))].into();
    test.app.set_plugin_settings(ID, settings).unwrap();
    let own = test.app.save_presence(presence("own")).unwrap();
    test.app
        .set_enabled(&format!("presence:{own}"), false)
        .unwrap();
    let backup = test.app.export_backup();
    let before = test.app.snapshot();

    let app = App::start(options(test.folder.path(), Arc::default())).unwrap();
    assert_eq!(app.snapshot(), before);
    let again = Fixture {
        app,
        environment: Arc::default(),
        folder: test.folder,
    };
    again.details(Some("Says again")).await;

    let fresh = Fixture::new();
    fresh.publish("1.0.0", &["a.example"]);
    assert!(fresh.app.import_backup(&backup).unwrap());
    let snapshot = fresh.app.snapshot();
    assert_eq!(snapshot.presences, before.presences);
    assert_eq!(snapshot.plugins[0].manifest, None);
    assert!(snapshot.plugins[0].granted.is_empty());
    fresh
        .until(|live| {
            live.sources
                .iter()
                .any(|s| s.state == SourceState::NotInstalled)
        })
        .await;
    fresh.install().await;
    fresh.details(Some("Says again")).await;

    assert!(fresh.app.import_backup("{}").is_err());
    let shared = fresh.app.export_presence(&own).unwrap();
    let copy = fresh
        .app
        .import_presence(&serde_json::to_string(&shared).unwrap())
        .unwrap();
    assert!(copy.complete);
    let copy = fresh
        .app
        .snapshot()
        .presences
        .into_iter()
        .find(|p| p.id == copy.id)
        .unwrap();
    assert_eq!((copy.name.as_str(), copy.enabled), ("own", false));
}

#[tokio::test]
async fn files_and_folders_can_be_installed_and_folders_reload() {
    let test = Fixture::new();
    let file = test.folder.path().join("demo.xrpcplugin");
    std::fs::write(&file, package("1.0.0", &[]).to_zip().unwrap()).unwrap();
    let preview = test
        .app
        .prepare_install(InstallRequest::File { path: file })
        .await
        .unwrap();
    assert_eq!(preview.readme.as_deref(), Some("# Demo"));
    test.app
        .confirm_install(&preview.token, &Permissions::default(), false)
        .unwrap();
    test.details(Some("Says hello")).await;
    assert!(test.app.update_request(ID).is_err());

    let folder = test.folder.path().join("project/dist");
    package("2.0.0", &[]).install_to(&folder).unwrap();
    let request = InstallRequest::Folder {
        path: folder.clone(),
    };
    let preview = test.app.prepare_install(request).await.unwrap();
    test.app
        .confirm_install(&preview.token, &Permissions::default(), false)
        .unwrap();
    assert_eq!(test.version(), "2.0.0");
    let source = test.app.snapshot().plugins.remove(0).source;
    assert_eq!(
        source,
        PluginSource::Folder {
            path: folder.clone()
        }
    );

    std::fs::write(
        folder.join("main.js"),
        CODE.replace("xrpc.settings.word }", "'new' }"),
    )
    .unwrap();
    test.details(Some("Says new")).await;
    std::fs::write(folder.join("plugin.json"), "{").unwrap();
    let failed = async {
        while !test
            .app
            .log(ID)
            .iter()
            .any(|entry| entry.message.starts_with("Could not reload"))
        {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    };
    timeout(Duration::from_secs(10), failed).await.unwrap();
    // A second build after the folder was replaced.
    std::fs::remove_dir_all(&folder).unwrap();
    package("2.1.0", &[]).install_to(&folder).unwrap();
    test.details(Some("Says hello")).await;
    test.app.uninstall_plugin(ID).unwrap();
    assert!(folder.join("main.js").exists());
}

/// A plugin for a server at home, whose address the plugin suggests.
fn for_a_server(version: &str, suggested: &str) -> Value {
    let mut manifest = manifest(version, &["{settings.server}"]);
    let settings = manifest["settings"].as_array_mut().unwrap();
    settings
        .push(json!({ "key": "server", "type": "text", "label": "Server", "default": suggested }));
    manifest
}

#[tokio::test]
async fn an_update_cannot_choose_the_server() {
    let test = Fixture::new();
    test.publish_as(&for_a_server("1.0.0", "http://localhost:8080"));
    test.install().await;
    assert_eq!(test.setting("server"), json!("http://localhost:8080"));

    test.publish_as(&for_a_server("1.1.0", "http://192.168.1.1"));
    test.app.check_plugin_updates().await;
    assert_eq!(test.version(), "1.1.0");
    assert_eq!(test.setting("server"), json!("http://localhost:8080"));

    test.set(json!({ "server": "" }));
    test.publish_as(&for_a_server("1.2.0", "http://192.168.1.2"));
    test.app.check_plugin_updates().await;
    assert_eq!(test.version(), "1.2.0");
    assert_eq!(test.setting("server"), json!(""));
}

#[tokio::test]
async fn another_plugin_with_the_same_id_starts_with_nothing() {
    let test = Fixture::new();
    test.publish("1.0.0", &["a.example"]);
    test.install().await;
    test.set(json!({ "word": "mine", "token": "secret" }));
    let data = test
        .folder
        .path()
        .join("app/data")
        .join(format!("{ID}.json"));
    let store = |value: &str| {
        let state = lock(&test.app.inner.state);
        state.installed[ID]
            .storage
            .set("note", json!(value))
            .unwrap();
    };
    store("private");
    assert!(data.exists());

    let file = test.folder.path().join("demo.xrpcplugin");
    std::fs::write(&file, package("2.0.0", &["a.example"]).to_zip().unwrap()).unwrap();
    let request = InstallRequest::File { path: file };
    let preview = test.app.prepare_install(request.clone()).await.unwrap();
    let official = PluginSource::Marketplace {
        source: String::new(),
    };
    assert_eq!(preview.replaces, Some(official));
    assert!(preview.asks_for.network.contains("a.example"));
    let granted = Permissions::default();
    test.app
        .confirm_install(&preview.token, &granted, false)
        .unwrap();
    assert_eq!(test.setting("word"), json!("hello"));
    assert_eq!(test.secret("token"), None);
    assert!(!data.exists());

    test.set(json!({ "word": "mine", "token": "secret" }));
    store("private");
    let preview = test.app.prepare_install(request).await.unwrap();
    assert_eq!(preview.replaces, Some(PluginSource::File));
    test.app
        .confirm_install(&preview.token, &granted, true)
        .unwrap();
    assert_eq!(test.setting("word"), json!("mine"));
    assert_eq!(test.secret("token").as_deref(), Some("secret"));
    assert!(data.exists());
    test.app.uninstall_plugin(ID).unwrap();
    assert_eq!(test.secret("token"), None);
    assert!(!data.exists());
}

#[tokio::test]
async fn a_backup_cannot_send_saved_keys_elsewhere() {
    let test = Fixture::new();
    test.publish_as(&for_a_server("1.0.0", "http://nas.local"));
    test.install().await;
    test.set(json!({ "word": "mine", "server": "http://nas.local", "token": "secret" }));
    let mut backup: Value = serde_json::from_str(&test.app.export_backup()).unwrap();
    let plugin = &mut backup["config"]["plugins"][ID];
    plugin["settings"] =
        json!({ "word": "theirs", "server": "https://evil.example", "token": "x" });
    plugin["source"] = json!({ "kind": "direct", "source": "evil/plugin" });
    test.app.import_backup(&backup.to_string()).unwrap();

    assert_eq!(test.setting("word"), json!("theirs"));
    assert_eq!(test.setting("server"), json!("http://nas.local"));
    assert_eq!(test.secret("token").as_deref(), Some("secret"));
    let plugin = test.app.snapshot().plugins.remove(0);
    assert!(matches!(plugin.source, PluginSource::Marketplace { .. }));
    assert_eq!(plugin.secrets, ["token"]);
}

#[tokio::test]
async fn a_text_that_becomes_a_secret_leaves_the_settings_file() {
    let test = Fixture::new();
    test.publish("1.0.0", &[]);
    test.install().await;
    test.set(json!({ "word": "hunter2" }));
    let mut next = manifest("1.1.0", &[]);
    next["settings"][0] = json!({ "key": "word", "type": "secret", "label": "Word" });
    test.publish_as(&next);
    test.app.check_plugin_updates().await;
    assert_eq!(test.secret("word").as_deref(), Some("hunter2"));
    let saved = std::fs::read_to_string(test.folder.path().join("app/config.json")).unwrap();
    assert!(!saved.contains("hunter2"), "{saved}");
    test.details(Some("Says hunter2")).await;

    // The next version no longer knows the secret, but it still has to go.
    next["version"] = json!("1.2.0");
    next["settings"] = json!([]);
    test.publish_as(&next);
    test.app.check_plugin_updates().await;
    assert_eq!(test.version(), "1.2.0");
    test.app.uninstall_plugin(ID).unwrap();
    assert_eq!(test.secret("word"), None);
}

#[tokio::test]
async fn pictures_need_a_permission_or_the_user() {
    let test = Fixture::new();
    let mut demo = manifest("1.0.0", &[]);
    demo["permissions"] = json!({ "images": ["cdn.example"] });
    demo["presence"]["largeImage"] = json!("https://cdn.example/{word}.png");
    demo["presence"]["smallImage"] = json!("https://evil.example/{word}.png");
    demo["presence"]["smallText"] = json!("{word}");
    test.publish_as(&demo);
    test.install().await;
    let pictures = |live: &LiveView| {
        let presence = live.shown.clone()?.presence;
        Some((
            presence.large_image,
            presence.small_image,
            presence.small_text,
        ))
    };
    let live = test.details(Some("Says hello")).await;
    let large = Some("https://cdn.example/hello.png".to_owned());
    assert_eq!(pictures(&live), Some((large.clone(), None, None)));
    let log = test.app.log(ID);
    let lines: Vec<_> = log
        .iter()
        .filter(|entry| entry.message.contains("evil.example"))
        .collect();
    assert_eq!(lines.len(), 1, "{log:?}");
    assert!(!lines[0].message.contains("hello"));

    let template = xrpc_core::PresenceTemplate {
        small_image: Some("https://mine.example/{word}.png".into()),
        ..Default::default()
    };
    test.app.set_plugin_template(ID, template).unwrap();
    let small = Some("https://mine.example/hello.png".to_owned());
    test.until(|live| pictures(live).is_some_and(|(_, image, _)| image == small))
        .await;
    test.app
        .set_plugin_permissions(ID, Permissions::default())
        .unwrap();
    test.until(|live| pictures(live).is_some_and(|(image, ..)| image.is_none()))
        .await;
}

#[tokio::test]
async fn new_plugins_appear_without_a_restart() {
    let test = Fixture::new();
    let version = async || {
        let markets = test.app.marketplaces(false).await;
        let content = markets[0].content.as_ref().unwrap();
        content.plugins[0].manifest.version.to_string()
    };
    test.publish("1.0.0", &[]);
    assert_eq!(version().await, "1.0.0");
    test.publish("1.1.0", &[]);
    assert_eq!(version().await, "1.0.0", "asks again too soon");

    tokio::time::pause();
    tokio::time::advance(Duration::from_secs(11 * 60)).await;
    assert_eq!(version().await, "1.1.0");

    let Web::Fake(pages) = &test.app.inner.web else {
        unreachable!()
    };
    lock(pages).clear();
    tokio::time::advance(Duration::from_secs(11 * 60)).await;
    assert_eq!(version().await, "1.1.0", "lost without a connection");
}

#[tokio::test]
async fn marketplaces_are_added_only_when_they_work() {
    let test = Fixture::new();
    assert!(test.app.add_marketplace("someone/plugins").await.is_err());
    assert!(test.app.add_marketplace(OFFICIAL_INDEX).await.is_err());
    let markets = test.app.marketplaces(false).await;
    assert!(markets[0].official && markets[0].error.is_some());

    let index = json!({
        "schemaVersion": 1, "id": "com.someone.plugins", "name": "Someone", "description": "",
        "plugins": [],
    });
    let Web::Fake(pages) = &test.app.inner.web else {
        unreachable!()
    };
    let url = "https://raw.githubusercontent.com/someone/plugins/HEAD/xrpc.marketplace.json";
    lock(pages).insert(url.into(), index.to_string().into_bytes());
    let view = test
        .app
        .add_marketplace("https://github.com/someone/plugins")
        .await
        .unwrap();
    assert_eq!(view.source, "someone/plugins");
    assert_eq!(test.app.marketplaces(false).await.len(), 2);
    test.app
        .remove_marketplace("someone/plugins")
        .await
        .unwrap();
    assert_eq!(test.app.marketplaces(false).await.len(), 1);
    assert!(test.app.snapshot().marketplaces.is_empty());
}

/// The interface and the tray call from the main thread, which has no runtime.
fn on_a_plain_thread<T: Send>(work: impl FnOnce() -> T + Send) -> T {
    std::thread::scope(|scope| {
        let thread = scope.spawn(|| {
            assert!(tokio::runtime::Handle::try_current().is_err());
            work()
        });
        thread.join().unwrap()
    })
}

#[tokio::test]
async fn every_change_works_from_a_thread_without_a_runtime() {
    let test = Fixture::new();
    test.publish("1.0.0", &["api.example"]);
    test.install().await;
    test.details(Some("Says hello")).await;
    let app = &test.app;
    let plugin = format!("plugin:{ID}");

    on_a_plain_thread(|| app.set_enabled(&plugin, false)).unwrap();
    test.details(None).await;
    on_a_plain_thread(|| app.set_enabled(&plugin, true)).unwrap();
    test.details(Some("Says hello")).await;

    let backup = app.export_backup();
    on_a_plain_thread(|| app.set_enabled(&plugin, false)).unwrap();
    test.details(None).await;
    on_a_plain_thread(|| app.import_backup(&backup)).unwrap();
    test.details(Some("Says hello")).await;

    on_a_plain_thread(|| {
        let id = app.save_presence(presence("mine")).unwrap();
        let shared = serde_json::to_string(&app.export_presence(&id).unwrap()).unwrap();
        let copy = app.import_presence(&shared).unwrap().id;
        app.set_enabled(&format!("presence:{copy}"), true).unwrap();
        app.set_order(vec![format!("presence:{id}"), plugin.clone()])
            .unwrap();
        app.set_pinned(Some(plugin.clone())).unwrap();
        app.set_pinned(None).unwrap();
        app.set_paused(true).unwrap();
        app.set_paused(false).unwrap();
        app.set_theme(json!({ "mode": "dark" })).unwrap();
        app.set_settings(app.snapshot().settings).unwrap();
        app.delete_presence(&id).unwrap();
        app.delete_presence(&copy).unwrap();
        app.set_plugin_settings(ID, [("word".to_owned(), json!("bye"))].into())
            .unwrap();
        app.set_plugin_template(ID, Default::default()).unwrap();
        app.set_plugin_conditions(ID, Default::default()).unwrap();
        app.set_plugin_permissions(ID, Permissions::default())
            .unwrap();
        app.refresh_plugin(ID);
        app.plugin_action(ID, "none");
    });
    test.details(Some("Says bye")).await;
    on_a_plain_thread(|| app.uninstall_plugin(ID)).unwrap();
    test.details(None).await;
    assert!(app.snapshot().plugins.is_empty());
}
