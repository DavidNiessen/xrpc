import "./settings.css";
import {
  ClipboardCopy,
  Download,
  ExternalLink,
  FileUp,
  FolderOpen,
  ScrollText,
} from "lucide-react";
import { useState } from "react";
import { ProgramInput } from "~/editor/ConditionsEditor";
import { exportBackup, importFile } from "~/lib/actions";
import { backend, call } from "~/lib/backend";
import { attempt, changeSettings, get, set, toast, useStore } from "~/lib/store";
import { Mark } from "~/shell/Mark";
import { Button, Group, NumberInput, Row, SwitchRow, useDraft } from "~/ui";
import { Markdown } from "~/ui/Markdown";
import { PageHead } from "~/ui/PageHead";

const REPOSITORY = "https://github.com/DavidNiessen/xrpc";
const { platform } = backend.start;
const open = (url: string) => attempt(call("open_url", { url }));

async function changeAutostart(enabled: boolean) {
  set({ autostart: enabled });
  await attempt(call("set_autostart", { enabled }));
  // The system has the last word.
  const autostart = await attempt(call("autostart", {}));
  if (autostart !== undefined) set({ autostart });
}

function ApplicationId() {
  const saved = useStore((state) => state.snapshot.settings.clientId);
  const [id, setId] = useDraft(
    saved,
    (clientId) => {
      if (/^\d{0,22}$/.test(clientId)) void changeSettings({ clientId });
    },
    700,
  );
  const wrong = !/^(\d{15,22})?$/.test(id);
  return (
    <Row
      title="Your own Discord application"
      text={
        wrong
          ? "An application ID has 17 to 20 digits."
          : "For pictures that you uploaded there. Empty for the one of xrpc."
      }
      htmlFor="client-id"
      stack
    >
      <input
        id="client-id"
        className="input settings-id"
        inputMode="numeric"
        placeholder="Application ID"
        spellCheck={false}
        aria-invalid={wrong || undefined}
        value={id}
        onChange={(event) => setId(event.target.value.trim())}
      />
    </Row>
  );
}

/** The state of the app itself, from "nothing new" to a download that runs. */
function AppUpdate() {
  const update = useStore((state) => state.update);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    const found = await attempt(call("check_for_update", {}));
    setBusy(false);
    if (found?.state === "none") toast("This is the newest version", { kind: "success" });
  };
  if (update.state === "none") {
    return (
      <Row
        title={`xrpc ${platform.version}`}
        text="Updates are signed, and checked before they run."
      >
        <Button busy={busy} onClick={check}>
          Look for a new version
        </Button>
      </Row>
    );
  }
  const loading = update.state === "downloading";
  const progress = loading ? update.progress : null;
  return (
    <div className="update">
      <div className="update-head">
        <strong>xrpc {update.version} is here</strong>
        {update.state === "failed" ? (
          <Button onClick={() => open("https://xrpc.niessen.dev/download/")}>
            <ExternalLink /> Download it yourself
          </Button>
        ) : (
          <Button
            kind="primary"
            disabled={loading}
            onClick={() => attempt(call("install_update", {}))}
          >
            {loading
              ? progress === null
                ? "Downloading"
                : `${Math.round(progress * 100)} %`
              : "Install and restart"}
          </Button>
        )}
      </div>
      {loading ? (
        <div className="update-bar" role="progressbar" aria-valuenow={(progress ?? 0) * 100}>
          <i style={{ scale: `${progress ?? 0.05} 1` }} />
        </div>
      ) : null}
      {update.state === "failed" ? <p className="field-issue">{update.message}</p> : null}
      {update.state === "available" && update.notes ? <Markdown text={update.notes} /> : null}
    </div>
  );
}

/** What helps in a bug report, without anything private in it. */
async function copyDiagnostics() {
  const { snapshot, live } = get();
  const state = (id: string) => live.sources.find((source) => source.id === `plugin:${id}`)?.state;
  const lines = [
    `xrpc ${platform.version} on ${platform.os} ${platform.arch}`,
    platform.desktop ? `Desktop: ${platform.desktop}` : null,
    `Discord: ${live.discord.status}${"problem" in live.discord && live.discord.problem ? `, ${live.discord.problem}` : ""}`,
    `Own application: ${snapshot.settings.clientId ? "yes" : "no"}`,
    `Keychain: ${snapshot.secretsProtected ? "yes" : "no"}`,
    `Presences: ${snapshot.presences.length}`,
    ...snapshot.plugins.map(
      ({ id, manifest }) => `${id} ${manifest?.version ?? "missing"}: ${state(id)?.state}`,
    ),
  ];
  await attempt(navigator.clipboard.writeText(lines.filter(Boolean).join("\n")));
  toast("Copied, ready for a bug report");
}

export function Settings() {
  const settings = useStore((state) => state.snapshot.settings);
  const autostart = useStore((state) => state.autostart);
  const mac = platform.os === "macos";
  return (
    <>
      <PageHead title="Settings" />
      <div className="settings">
        <Group title="Presence">
          <SwitchRow
            title="“Get xrpc” on presences without buttons"
            text="The only advertising the project does. Discord shows it to others, but not to you."
            checked={settings.promote}
            onChange={(promote) => changeSettings({ promote })}
          />
          <SwitchRow
            title="Hide it while I am away"
            text="When neither mouse nor keyboard was touched for a while"
            checked={settings.idleMinutes !== null}
            onChange={(on) => changeSettings({ idleMinutes: on ? 15 : null })}
          />
          {settings.idleMinutes === null ? null : (
            <Row title="After">
              <NumberInput
                aria-label="Minutes until it is hidden"
                value={settings.idleMinutes}
                min={1}
                max={600}
                step={1}
                unit="minutes"
                onChange={(idleMinutes) => changeSettings({ idleMinutes: Math.round(idleMinutes) })}
              />
            </Row>
          )}
          <div className="settings-field">
            <ProgramInput
              label="Hide it while one of these programs runs"
              hint="For example a game that talks to Discord itself."
              values={settings.hiddenWhile}
              onChange={(hiddenWhile) => changeSettings({ hiddenWhile })}
            />
          </div>
          <ApplicationId />
        </Group>
        <Group title="Window">
          <SwitchRow
            title={mac ? "Start at login" : "Start with the system"}
            checked={autostart}
            onChange={changeAutostart}
          />
          <SwitchRow
            title={mac ? "Without a window" : "Straight into the tray"}
            text="When the system starts it. When you do, the window always opens."
            checked={settings.startMinimized}
            disabled={!autostart}
            onChange={(startMinimized) => changeSettings({ startMinimized })}
          />
          <SwitchRow
            title={mac ? "Stay in the menu bar when closed" : "Stay in the tray when closed"}
            text="Without this, closing the window quits xrpc and your presence goes away."
            checked={settings.closeToTray}
            onChange={(closeToTray) => changeSettings({ closeToTray })}
          />
          {mac ? null : (
            <SwitchRow
              title="Title bar of the system"
              text="In place of the one that wears your theme"
              checked={settings.nativeFrame}
              onChange={(nativeFrame) => changeSettings({ nativeFrame })}
            />
          )}
        </Group>
        <Group title="Updates">
          <AppUpdate />
          <SwitchRow
            title="Look for updates by itself"
            text="Of xrpc and of plugins, every six hours. It never installs a new xrpc without asking."
            checked={settings.checkUpdates}
            onChange={(checkUpdates) => changeSettings({ checkUpdates })}
          />
          <SwitchRow
            title="Update plugins by itself"
            text="Only if the new version wants nothing that you have not approved."
            checked={settings.updatePlugins}
            disabled={!settings.checkUpdates}
            onChange={(updatePlugins) => changeSettings({ updatePlugins })}
          />
        </Group>
        <Group title="Your data">
          <Row
            title="Backup"
            text="Presences, settings, theme and the list of your plugins. Never keys or passwords."
            stack
          >
            <Button onClick={exportBackup}>
              <Download /> Save
            </Button>
            <Button onClick={importFile}>
              <FileUp /> Restore
            </Button>
          </Row>
          <Row title="Folder with everything xrpc stores">
            <Button onClick={() => attempt(call("open_data", {}))}>
              <FolderOpen /> Open
            </Button>
          </Row>
        </Group>
        <Group title="When something is wrong">
          <Row
            title="Log files"
            text="They can hold names of files or songs. Read before you share."
          >
            <Button onClick={() => attempt(call("open_logs", {}))}>
              <ScrollText /> Open
            </Button>
          </Row>
          <Row title="Details for a bug report" text="Versions and states, nothing about you">
            <Button onClick={copyDiagnostics}>
              <ClipboardCopy /> Copy
            </Button>
          </Row>
          <SwitchRow
            title="I write plugins"
            text="Adds a way to load a plugin from a folder. It is loaded again whenever you save."
            checked={settings.developer}
            onChange={(developer) => changeSettings({ developer })}
          />
        </Group>
        <footer className="about">
          <Mark />
          <div>
            <p>
              xrpc {platform.version}. Open source under the MIT licence. Not affiliated with
              Discord.
            </p>
            <p className="about-links">
              <button type="button" className="link" onClick={() => open(REPOSITORY)}>
                Source code
              </button>
              <button
                type="button"
                className="link"
                onClick={() => open("https://xrpc.niessen.dev/docs/")}
              >
                Guide
              </button>
              <button
                type="button"
                className="link"
                onClick={() => open(`${REPOSITORY}/issues/new/choose`)}
              >
                Report a problem
              </button>
              <button type="button" className="link" onClick={() => open(`${REPOSITORY}/releases`)}>
                What is new
              </button>
              <button
                type="button"
                className="link"
                onClick={() => changeSettings({ onboarded: false })}
              >
                Show the introduction
              </button>
            </p>
          </div>
        </footer>
      </div>
    </>
  );
}
