import "./split.css";
import "./plugins.css";
import { Tabs } from "@base-ui/react/tabs";
import {
  explainPermissions,
  limitImages,
  type PluginManifest,
  readableAppNames,
} from "@xrpc/schema";
import {
  ArrowLeft,
  CloudDownload,
  Ellipsis,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Store,
  Trash2,
} from "lucide-react";
import { motion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { LogEntry } from "~/bindings/LogEntry";
import type { PluginView } from "~/bindings/PluginView";
import type { SourceView } from "~/bindings/SourceView";
import { ConditionsEditor } from "~/editor/ConditionsEditor";
import { PresenceEditor } from "~/editor/PresenceEditor";
import { builtinValues, pluginValues } from "~/editor/values";
import { reviewUpdate } from "~/lib/actions";
import { backend, call } from "~/lib/backend";
import { splitPermissions, withValues } from "~/lib/permissions";
import { go, href, useRoute } from "~/lib/route";
import { describeState, pluginSource } from "~/lib/sources";
import { attempt, toast, useStore } from "~/lib/store";
import { describeSource } from "~/shell/InstallDialog";
import {
  Button,
  Dialog,
  Empty,
  IconButton,
  Menu,
  SourceIcon,
  Status,
  Switch,
  SwitchRow,
  useDraft,
} from "~/ui";
import { Markdown } from "~/ui/Markdown";
import { PageHead } from "~/ui/PageHead";
import { AddPlugin } from "./AddPlugin";
import { PluginSettings } from "./PluginSettings";

type Installed = PluginView & { manifest: PluginManifest };

function Template({ plugin, view }: { plugin: Installed; view: SourceView | undefined }) {
  const builtins = useStore((state) => state.live.builtins);
  const [template, setTemplate] = useDraft(
    plugin.template,
    (next) => void attempt(call("set_plugin_template", { id: plugin.id, template: next })),
  );
  const { live, variables, values } = pluginValues(plugin.manifest, view);
  const changed = Object.keys(template).length;
  return (
    <>
      {changed ? (
        <div className="notice plugin-changed">
          <span>
            You changed {changed} {changed === 1 ? "field" : "fields"}. Updates of the plugin leave
            them alone.
          </span>
          <Button kind="ghost" onClick={() => setTemplate({})}>
            <RotateCcw /> Back to the default
          </Button>
        </div>
      ) : null}
      <PresenceEditor
        base={view?.template ?? plugin.manifest.presence}
        value={template}
        onChange={setTemplate}
        variables={variables}
        values={[...values, ...builtinValues(builtins)]}
        // Examples come from the manifest and say nothing about the user.
        limit={
          live
            ? (presence) => limitImages(presence, plugin.granted, plugin.settings, template)
            : undefined
        }
        note={
          live
            ? "With what the plugin reports right now."
            : "With examples, because the plugin has nothing to report right now."
        }
      />
    </>
  );
}

function PermissionList({ plugin }: { plugin: Installed }) {
  const parts = splitPermissions(plugin.manifest.permissions);
  const granted = new Set(splitPermissions(plugin.granted).map(({ key }) => key));
  const settings = withValues(plugin.manifest.settings, plugin.settings);
  if (!parts.length) {
    return <p className="muted">This plugin wants nothing. It only sees its own settings.</p>;
  }
  return (
    <div>
      {parts.map(({ key, permissions, add, remove }) => {
        const [words] = explainPermissions({ permissions, settings });
        return (
          <SwitchRow
            key={key}
            title={words?.title}
            text={words?.text}
            checked={granted.has(key)}
            onChange={(on) =>
              attempt(
                call("set_plugin_permissions", {
                  id: plugin.id,
                  granted: on ? add(plugin.granted) : remove(plugin.granted),
                }),
              )
            }
          />
        );
      })}
    </div>
  );
}

function Log({ id }: { id: string }) {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    void attempt(call("plugin_log", { id })).then((log) => {
      if (log && active) setEntries(log);
    });
    const stop = backend.listen("log", ({ plugin, entry }) => {
      if (active && plugin === id) setEntries((all) => [...all.slice(-299), entry]);
    });
    return () => {
      active = false;
      void stop.then((stop) => stop());
    };
  }, [id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows new lines
  useEffect(() => {
    // Newer web views return a promise here, which React would take for a clean-up.
    end.current?.scrollTo(0, end.current.scrollHeight);
  }, [entries]);
  if (!entries.length) {
    return <p className="muted">Nothing yet. What the plugin writes appears here.</p>;
  }
  const time = (at: number) => new Date(at).toLocaleTimeString("en-GB");
  return (
    <>
      <div className="log selectable" ref={end}>
        {entries.map(({ at, level, message }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are only added at the end
          <p key={index} data-level={level}>
            <time>{time(at)}</time>
            <span>{message}</span>
          </p>
        ))}
      </div>
      <Button
        kind="ghost"
        onClick={async () => {
          const text = entries.map((e) => `${time(e.at)} ${e.level} ${e.message}`).join("\n");
          await attempt(navigator.clipboard.writeText(text));
          toast("Copied");
        }}
      >
        Copy
      </Button>
    </>
  );
}

/** macOS only lets xrpc read other programs once the user has allowed it in its settings. */
function useScreenAccess(needed: boolean) {
  const [allowed, setAllowed] = useState(true);
  useEffect(() => {
    if (!needed) return;
    const check = () =>
      void call("screen_access", { ask: false }).then(setAllowed, () => setAllowed(true));
    check();
    // The user comes back from the settings of the system.
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [needed]);
  return allowed || !needed;
}

function Problem({ plugin, view }: { plugin: PluginView; view: SourceView | undefined }) {
  const state = view?.state;
  const reads = plugin.granted.accessibility ?? [];
  const allowed = useScreenAccess(
    backend.start.platform.os === "macos" && plugin.enabled && reads.length > 0,
  );
  if (plugin.update) {
    const { version, asksFor } = plugin.update;
    return (
      <div className="notice">
        <span>
          Version {version} is here.
          {asksFor ? " It wants more than you approved, so it waits for you." : ""}
        </span>
        <Button kind="primary" onClick={() => reviewUpdate(plugin.id)}>
          Have a look
        </Button>
      </div>
    );
  }
  if (!allowed) {
    return (
      <div className="notice">
        <span>
          macOS has to allow xrpc to read the window of{" "}
          {reads.map((app) => readableAppNames[app]).join(" and ")}. Switch on xrpc under Privacy &
          Security, Accessibility.
        </span>
        <Button kind="primary" onClick={() => attempt(call("screen_access", { ask: true }))}>
          Open the settings
        </Button>
      </div>
    );
  }
  if (state?.state === "failed" || state?.state === "stopped") {
    return (
      <div className="notice" data-tone="danger">
        <span>
          <strong>
            {state.state === "stopped"
              ? "Stopped after five errors in a row."
              : "It failed and tries again."}
          </strong>{" "}
          <span className="selectable">{state.message}</span>
        </span>
        <Button onClick={() => call("refresh_plugin", { id: plugin.id })}>Try now</Button>
      </div>
    );
  }
  if (state?.state === "needsSettings" && plugin.manifest) {
    const names = plugin.manifest.settings
      .filter(({ key }) => state.keys.includes(key))
      .map(({ label }) => label);
    return (
      <div className="notice">
        <span>It starts as soon as you fill in {names.join(" and ")}.</span>
      </div>
    );
  }
  return null;
}

function Detail({ plugin, tab }: { plugin: PluginView; tab: string | undefined }) {
  const view = useStore((state) =>
    state.live.sources.find(({ id }) => id === pluginSource(plugin.id)),
  );
  const [removing, setRemoving] = useState(false);
  const discord = useStore((state) => state.live.discord);
  const { text, tone } = describeState(view?.state, discord);
  const { manifest } = plugin;
  const link = manifest?.repository ?? manifest?.homepage;
  const remove = async () => {
    setRemoving(false);
    await attempt(call("uninstall_plugin", { id: plugin.id }));
    go("plugins");
    toast(`${plugin.name} is gone`);
  };
  const [conditions, setConditions] = useDraft(
    plugin.conditions,
    (next) => void attempt(call("set_plugin_conditions", { id: plugin.id, conditions: next })),
  );

  const tabs: [string, string, ReactNode][] = manifest
    ? [
        ...(manifest.settings.length
          ? [
              [
                "settings",
                "Settings",
                <PluginSettings key="settings" plugin={{ ...plugin, manifest }} />,
              ] as [string, string, ReactNode],
            ]
          : []),
        ["looks", "Looks", <Template key="looks" plugin={{ ...plugin, manifest }} view={view} />],
        [
          "rules",
          "Rules",
          <ConditionsEditor key="rules" value={conditions} onChange={setConditions} />,
        ],
        [
          "permissions",
          "Permissions",
          <PermissionList key="permissions" plugin={{ ...plugin, manifest }} />,
        ],
        ["log", "Log", <Log key="log" id={plugin.id} />],
        [
          "about",
          "About",
          <div key="about" className="plugin-about">
            <Markdown text={plugin.readme?.replace(/^\s*# .*\n/, "") ?? manifest.description} />
            <dl>
              <dt>Version</dt>
              <dd>{manifest.version}</dd>
              <dt>Author</dt>
              <dd>{manifest.author.name}</dd>
              <dt>Licence</dt>
              <dd>{manifest.license}</dd>
              <dt>From</dt>
              <dd className="selectable">{describeSource(plugin.source)}</dd>
            </dl>
          </div>,
        ],
      ]
    : [];
  const current = tabs.some(([key]) => key === tab) ? tab : tabs[0]?.[0];

  return (
    <>
      <Button kind="ghost" className="button split-back" onClick={() => go("plugins")}>
        <ArrowLeft /> Plugins
      </Button>
      <div className="detail-head">
        <SourceIcon icon={plugin.icon} name={plugin.name} size={58} />
        <div>
          <h2 className="plugin-name display">{plugin.name}</h2>
          <Status tone={tone}>{text}</Status>
        </div>
        <div className="detail-actions">
          {plugin.enabled &&
            manifest?.actions?.map(({ key, label }) => (
              <Button key={key} onClick={() => call("plugin_action", { id: plugin.id, key })}>
                {label}
              </Button>
            ))}
          {manifest ? (
            <>
              <IconButton
                label="Refresh now"
                disabled={!plugin.enabled}
                onClick={() => call("refresh_plugin", { id: plugin.id })}
              >
                <RefreshCw />
              </IconButton>
              <Switch
                label="Turn this plugin on"
                checked={plugin.enabled}
                onChange={(enabled) =>
                  attempt(call("set_enabled", { source: pluginSource(plugin.id), enabled }))
                }
              />
            </>
          ) : null}
          <Menu
            trigger={
              <IconButton label="More">
                <Ellipsis />
              </IconButton>
            }
            entries={[
              plugin.source.kind !== "file" && {
                label: plugin.source.kind === "folder" ? "Load the folder again" : "Get it again",
                icon: <CloudDownload />,
                run: () => reviewUpdate(plugin.id),
              },
              link
                ? {
                    label: "Open its page",
                    icon: <ExternalLink />,
                    run: () => void attempt(call("open_url", { url: link })),
                  }
                : null,
              "separator",
              {
                label: "Uninstall",
                icon: <Trash2 />,
                danger: true,
                run: () => setRemoving(true),
              },
            ]}
          />
        </div>
      </div>
      <Problem plugin={plugin} view={view} />
      {manifest && current ? (
        <Tabs.Root
          value={current}
          onValueChange={(next) => location.replace(href("plugins", plugin.id, next as string))}
        >
          <Tabs.List className="tabs">
            {tabs.map(([key, name]) => (
              <Tabs.Tab key={key} value={key} className="tab">
                {name}
              </Tabs.Tab>
            ))}
            <Tabs.Indicator className="tab-line" />
          </Tabs.List>
          {tabs.map(([key, , content]) => (
            <Tabs.Panel key={key} value={key} className="tab-panel">
              {content}
            </Tabs.Panel>
          ))}
        </Tabs.Root>
      ) : (
        <Empty
          title="Not here yet"
          actions={
            plugin.source.kind === "file" ? undefined : (
              <Button kind="primary" onClick={() => reviewUpdate(plugin.id)}>
                <CloudDownload /> Install it
              </Button>
            )
          }
        >
          Your backup knows this plugin and its settings, but not its files.
          {plugin.source.kind === "file" ? " It came from a file. Drop that file here again." : ""}
        </Empty>
      )}
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Uninstall ${plugin.name}?`}
        footer={
          <>
            <Button kind="ghost" onClick={() => setRemoving(false)}>
              Keep it
            </Button>
            <Button kind="danger" onClick={remove}>
              Uninstall
            </Button>
          </>
        }
      >
        <p>
          Its settings, the changes you made to its looks, and what it stored go with it.
          {plugin.source.kind === "folder" ? " Your folder stays as it is." : ""}
        </p>
      </Dialog>
    </>
  );
}

export function Plugins() {
  const plugins = useStore((state) => state.snapshot.plugins);
  const live = useStore((state) => state.live);
  const [checking, setChecking] = useState(false);
  const { parts } = useRoute();
  const open = plugins.find(({ id }) => id === parts[0]);
  return (
    <>
      <PageHead
        title="Plugins"
        text="They fill your presence with live values. What becomes of those is up to you."
        actions={
          <>
            {plugins.length ? (
              <Button
                busy={checking}
                onClick={async () => {
                  setChecking(true);
                  await attempt(call("check_plugin_updates", {}));
                  setChecking(false);
                }}
              >
                <RefreshCw /> Updates
              </Button>
            ) : null}
            <AddPlugin />
            <Button kind="primary" onClick={() => go("marketplace")}>
              <Store /> Browse
            </Button>
          </>
        }
      />
      {plugins.length ? (
        <div className="split" data-open={open ? "" : undefined}>
          <ul className="split-list">
            {plugins.map(({ id, name, icon, enabled, manifest, update }) => {
              const state = live.sources.find((source) => source.id === pluginSource(id))?.state;
              const { text, tone } = describeState(state, live.discord);
              return (
                <motion.li
                  key={id}
                  layout="position"
                  className="split-item"
                  data-current={open?.id === id ? "" : undefined}
                >
                  <SourceIcon icon={icon} name={name} size={42} />
                  <a href={href("plugins", id)} aria-current={open?.id === id || undefined}>
                    <strong className="truncate">{name}</strong>
                    <Status tone={update ? "warn" : tone}>
                      {update ? `Update to ${update.version}` : text}
                    </Status>
                  </a>
                  {manifest ? (
                    <Switch
                      label={name}
                      checked={enabled}
                      onChange={(on) =>
                        attempt(call("set_enabled", { source: pluginSource(id), enabled: on }))
                      }
                    />
                  ) : null}
                </motion.li>
              );
            })}
          </ul>
          {open ? (
            <div className="split-detail" key={open.id}>
              <Detail plugin={open} tab={parts[1]} />
            </div>
          ) : null}
        </div>
      ) : (
        <Empty
          title="Let it write itself"
          actions={
            <Button kind="primary" onClick={() => go("marketplace")}>
              <Store /> Browse the marketplace
            </Button>
          }
        >
          Plugins know which song plays, which file you edit or how long your game runs. Each one
          tells you what it wants to see before it runs.
        </Empty>
      )}
    </>
  );
}
