//! Brings together what is active, what the user wants and what Discord gets.

use std::{
    collections::BTreeSet,
    sync::{Arc, Weak},
    time::Duration,
};

use chrono::{DateTime, Local};
use xrpc_core::{
    RenderedPresence, Variables,
    discord::DiscordState,
    engine::{Candidate, Conditions, process_key, render_candidate},
    template::builtin_variables,
};
use xrpc_plugins::{http::AllowedHosts, runtime::LogLevel};

use crate::{
    app::{AppEvent, Inner, State, lock},
    config::{Config, PluginEntry},
    plugins::{Activity, Installed},
    view::{LiveView, LogEntry, ShownPresence, SourceState, SourceView},
};

pub async fn run(app: Weak<Inner>) {
    let Some(mut discord) = app.upgrade().map(|inner| inner.discord.state()) else {
        return;
    };
    loop {
        let Some(inner) = app.upgrade() else { return };
        step(&inner).await;
        tokio::select! {
            () = inner.wake.notified() => {
                // Several plugins often report at the same moment.
                tokio::time::sleep(Duration::from_millis(30)).await;
            }
            _ = discord.changed() => {}
            // Conditions and rotation depend on the time.
            () = tokio::time::sleep(Duration::from_secs(1)) => {}
        }
    }
}

struct Surroundings {
    now: DateTime<Local>,
    running: BTreeSet<String>,
    idle: Option<Duration>,
    discord: DiscordState,
    builtins: Variables,
}

fn needs_processes(config: &Config) -> bool {
    let conditional = |conditions: &Conditions| !conditions.processes.is_empty();
    !config.settings.hidden_while.is_empty()
        || config
            .presences
            .iter()
            .any(|presence| conditional(&presence.conditions))
        || config
            .plugins
            .values()
            .any(|plugin| conditional(&plugin.conditions))
}

async fn step(inner: &Arc<Inner>) {
    let (processes, idle) = {
        let state = lock(&inner.state);
        (
            needs_processes(&state.config),
            state.config.settings.idle_minutes.is_some(),
        )
    };
    let environment = &inner.options.environment;
    let running = if processes {
        environment.processes().await.unwrap_or_default()
    } else {
        BTreeSet::new()
    };
    let idle = if idle { environment.idle().await } else { None };
    let discord = inner.discord.state().borrow().clone();
    let name = match &discord {
        DiscordState::Connected { user, .. } => Some(user.display_name.as_str()),
        _ => None,
    };
    let builtins = builtin_variables(name, &inner.options.release().to_string());
    let surroundings = Surroundings {
        now: Local::now(),
        running,
        idle,
        discord,
        builtins,
    };

    let mut state = lock(&inner.state);
    let mut log = Vec::new();
    let live = evaluate(&mut state, surroundings, &mut log);
    for (plugin, entry) in log {
        let _ = inner.events.send(AppEvent::Log { plugin, entry });
    }
    inner
        .discord
        .set_presence(live.shown.as_ref().map(|shown| shown.presence.clone()));
    if live != state.live {
        state.live = live.clone();
        drop(state);
        let _ = inner.events.send(AppEvent::Live(Box::new(live)));
    }
}

/// Leaves out pictures from hosts that the plugin has no permission for. Their
/// addresses go to Discord and to the host, and could carry anything.
fn check_pictures(
    presence: &mut RenderedPresence,
    plugin: &mut Installed,
    entry: &PluginEntry,
) -> Vec<LogEntry> {
    let hosts = AllowedHosts::for_images(
        &plugin.manifest.permissions.intersect(&entry.granted),
        &plugin.manifest.complete_settings(&entry.settings),
    );
    let refused = |image: &Option<String>, written: &Option<String>| {
        let image = image.as_deref()?;
        (!hosts.allows_image(image, written.as_deref())).then(|| image.to_owned())
    };
    let large = refused(&presence.large_image, &entry.template.large_image);
    let small = refused(&presence.small_image, &entry.template.small_image);
    if large.is_some() {
        presence.remove_large_image();
    }
    if small.is_some() {
        presence.remove_small_image();
    }
    let mut log = Vec::new();
    for address in large.iter().chain(&small) {
        // The rest of the address may be private.
        let host = address.split(['/', '?', '#']).nth(2).unwrap_or_default();
        if plugin.refused.len() < 20 && plugin.refused.insert(host.to_owned()) {
            let message = format!("Left out a picture: the plugin has no permission for {host}");
            log.push(plugin.add_log(LogLevel::Warn, message));
        }
    }
    log
}

fn evaluate(
    state: &mut State,
    surroundings: Surroundings,
    log: &mut Vec<(String, LogEntry)>,
) -> LiveView {
    let Surroundings {
        now,
        running,
        idle,
        discord,
        builtins,
    } = surroundings;
    let State {
        config,
        installed,
        active_since,
        arbiter,
        live: previous,
        ..
    } = state;
    let settings = &config.settings;
    let limit = settings
        .idle_minutes
        .map(|minutes| Duration::from_secs(u64::from(minutes) * 60));
    let hidden = limit.zip(idle).is_some_and(|(limit, idle)| idle >= limit)
        || settings
            .hidden_while
            .iter()
            .any(|name| running.contains(&process_key(name)));

    let mut candidates = Vec::new();
    let mut sources = Vec::new();
    for id in &config.order {
        let mut suggested = None;
        let (mut status, candidate) = if let Some(key) = id.strip_prefix("presence:") {
            let Some(presence) = config.presences.iter().find(|presence| presence.id == key) else {
                continue;
            };
            let status = if !presence.enabled {
                SourceState::Off
            } else if !presence.conditions.met(now, &running) {
                SourceState::Waiting
            } else {
                SourceState::Ready
            };
            if status == SourceState::Ready {
                let since = *active_since
                    .entry(id.clone())
                    .or_insert(now.timestamp_millis());
                let candidate = Candidate {
                    id: id.clone(),
                    template: presence.template.clone(),
                    variables: Variables::new(),
                    since,
                    promote: settings.promote && presence.template.buttons.is_none(),
                };
                (status, Some(candidate))
            } else {
                active_since.remove(id);
                (status, None)
            }
        } else {
            let key = id.strip_prefix("plugin:").unwrap_or_default();
            let Some(entry) = config.plugins.get(key) else {
                continue;
            };
            match installed.get(key) {
                None => (SourceState::NotInstalled, None),
                Some(plugin) => match &plugin.activity {
                    Activity::Idle(status) => (status.clone(), None),
                    Activity::Active {
                        variables,
                        presence,
                        since,
                    } => {
                        let mut template = plugin.manifest.presence.clone();
                        template.overlay(presence);
                        suggested = Some(template.clone());
                        template.overlay(&entry.template);
                        let status = if entry.conditions.met(now, &running) {
                            SourceState::Ready
                        } else {
                            SourceState::Waiting
                        };
                        let candidate = Candidate {
                            id: id.clone(),
                            template,
                            variables: variables.clone(),
                            since: *since,
                            promote: settings.promote && entry.template.buttons.is_none(),
                        };
                        (status, Some(candidate))
                    }
                },
            }
        };
        let presence = candidate.as_ref().map(|candidate| {
            let mut presence = render_candidate(candidate, &builtins, now);
            if let Some(key) = id.strip_prefix("plugin:")
                && let Some(plugin) = installed.get_mut(key)
                && let Some(entry) = config.plugins.get(key)
            {
                let lines = check_pictures(&mut presence, plugin, entry);
                log.extend(lines.into_iter().map(|line| (key.to_owned(), line)));
            }
            if let Some(before) = previous_presence(previous, id) {
                presence.settle(before);
            }
            presence
        });
        let variables = candidate
            .as_ref()
            .filter(|_| id.starts_with("plugin:"))
            .map(|candidate| candidate.variables.clone());
        if let Some(candidate) = candidate
            && status == SourceState::Ready
        {
            candidates.push(candidate);
        } else if status == SourceState::Ready {
            status = SourceState::Inactive;
        }
        sources.push(SourceView {
            id: id.clone(),
            state: status,
            presence,
            template: suggested,
            variables,
        });
    }

    let chosen = if config.paused || hidden {
        None
    } else {
        let now = now.timestamp_millis();
        arbiter
            .select(
                &candidates,
                settings.selection,
                config.pinned.as_deref(),
                now,
            )
            .map(|candidate| candidate.id.clone())
    };
    let mut shown = None;
    if let Some(id) = chosen
        && let Some(source) = sources.iter_mut().find(|source| source.id == id)
    {
        source.state = SourceState::Shown;
        shown = source.presence.clone().map(|presence| ShownPresence {
            source: id,
            presence,
        });
    }
    LiveView {
        discord,
        shown,
        sources,
        hidden,
        builtins,
    }
}

fn previous_presence<'a>(live: &'a LiveView, id: &str) -> Option<&'a RenderedPresence> {
    live.sources
        .iter()
        .find(|source| source.id == id)?
        .presence
        .as_ref()
}
