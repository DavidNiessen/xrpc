import "./install.css";
import { explainPermissions, type PluginPermissions, platformNames } from "@xrpc/schema";
import { ShieldCheck, ShieldQuestion } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import type { InstallPreview } from "~/bindings/InstallPreview";
import type { PluginSource } from "~/bindings/PluginSource";
import { call } from "~/lib/backend";
import { splitPermissions } from "~/lib/permissions";
import { go } from "~/lib/route";
import { attempt, set, toast, useStore } from "~/lib/store";
import { Button, Dialog, SourceIcon, Spinner, Switch } from "~/ui";

export function describeSource(source: PluginSource): string {
  switch (source.kind) {
    case "marketplace":
      return source.source ? `Marketplace ${source.source}` : "Official marketplace";
    case "direct":
      return source.source;
    case "file":
      return "A file";
    case "folder":
      return source.path;
  }
}

const reviewed = (source: PluginSource) => source.kind === "marketplace" && !source.source;

function Review({ preview }: { preview: InstallPreview }) {
  const { manifest, installed, asksFor, source } = preview;
  const parts = splitPermissions(manifest.permissions);
  const fresh = new Set(splitPermissions(asksFor).map(({ key }) => key));
  const [refused, setRefused] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const change =
    manifest.version === installed ? "Install again" : installed ? "Update" : "Install";

  const confirm = async () => {
    setBusy(true);
    const granted = parts
      .filter(({ key }) => !refused.includes(key))
      .reduce<PluginPermissions>((all, { add }) => add(all), {});
    const id = await attempt(call("confirm_install", { token: preview.token, granted }));
    setBusy(false);
    if (!id) return;
    set({ install: null });
    toast(installed ? `${manifest.name} is up to date` : `${manifest.name} is installed`, {
      kind: "success",
    });
    go("plugins", id);
  };

  return (
    <Dialog
      open
      width={520}
      onClose={() => {
        void call("cancel_install", { token: preview.token });
        set({ install: null });
      }}
      title={installed ? "Update" : "Install"}
      footer={
        <>
          <Button
            kind="ghost"
            onClick={() => {
              void call("cancel_install", { token: preview.token });
              set({ install: null });
            }}
          >
            Cancel
          </Button>
          <Button kind="primary" busy={busy} onClick={confirm}>
            {change}
          </Button>
        </>
      }
    >
      <div className="install-head">
        <SourceIcon icon={preview.icon} name={manifest.name} size={64} />
        <div>
          <strong>{manifest.name}</strong>
          <p className="muted small">
            {installed && installed !== manifest.version
              ? `${installed} to ${manifest.version}`
              : manifest.version}{" "}
            by {manifest.author.name}
          </p>
          <p className="muted small truncate">{describeSource(source)}</p>
        </div>
      </div>
      <p>{manifest.description}</p>
      {manifest.platforms ? (
        <p className="muted small">
          Works on {manifest.platforms.map((name) => platformNames[name]).join(", ")}
        </p>
      ) : null}
      <section className="install-permissions">
        <h3>{parts.length ? "What it wants" : "It wants nothing"}</h3>
        {parts.length ? (
          <ul>
            {parts.map(({ key, permissions }) => {
              const [words] = explainPermissions({ permissions, settings: manifest.settings });
              const on = !refused.includes(key);
              return (
                <li key={key} data-off={on ? undefined : ""}>
                  <div>
                    <strong>
                      {words?.title}
                      {installed && fresh.has(key) ? <em>New</em> : null}
                    </strong>
                    <span className="muted small">{words?.text}</span>
                  </div>
                  <Switch
                    label={words?.title}
                    checked={on}
                    onChange={(next) =>
                      setRefused((all) => (next ? all.filter((k) => k !== key) : [...all, key]))
                    }
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted small">
            No network, no media, no programs. It only sees its settings.
          </p>
        )}
      </section>
      <AnimatePresence initial={false}>
        {refused.length ? (
          <motion.p
            className="muted small"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
          >
            It will run without these. Parts of it may not work.
          </motion.p>
        ) : null}
      </AnimatePresence>
      <p className="install-origin muted small">
        {reviewed(source) ? (
          <ShieldCheck aria-hidden="true" />
        ) : (
          <ShieldQuestion aria-hidden="true" />
        )}
        {reviewed(source)
          ? "Its code was read before it came into the official marketplace."
          : "Nobody at xrpc has looked at this plugin. The sandbox and this list still hold."}
      </p>
    </Dialog>
  );
}

export function InstallDialog() {
  const install = useStore((state) => state.install);
  const [slow, setSlow] = useState(false);
  const loading = install === "loading";
  useEffect(() => {
    // A dialog that flashes by is worse than a short wait.
    const timer = setTimeout(() => setSlow(loading), loading ? 250 : 0);
    return () => clearTimeout(timer);
  }, [loading]);
  if (loading) {
    return (
      <Dialog open={slow} onClose={() => set({ install: null })} title="One moment" width={360}>
        <p className="install-loading">
          <Spinner /> Getting the plugin
        </p>
      </Dialog>
    );
  }
  return install ? <Review key={install.token} preview={install} /> : null;
}
