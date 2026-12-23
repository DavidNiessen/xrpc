/** Questions about files that change more than one thing. */
import "./import.css";
import { findRequest } from "@xrpc/tokens";
import { useState } from "react";
import { applyTheme, foreignCss, restoreBackup } from "~/lib/actions";
import { type Backup, set, useStore } from "~/lib/store";
import { Button, Dialog, SwitchRow } from "~/ui";

function StyleSheet({ css }: { css: string }) {
  const request = findRequest(css);
  return (
    <>
      <pre className="import-css selectable">
        <code>{css}</code>
      </pre>
      {request ? (
        <p className="field-issue">
          It wants to load something from outside: {request}. xrpc does not apply it like this.
        </p>
      ) : null}
    </>
  );
}

function RestoreBackup({ backup }: { backup: Backup }) {
  const css = foreignCss(backup.config?.theme);
  const [withCss, setWithCss] = useState(false);
  const close = () => set({ backup: null });
  return (
    <Dialog
      open
      onClose={close}
      title="Restore this backup?"
      footer={
        <>
          <Button kind="ghost" onClick={close}>
            Keep what I have
          </Button>
          <Button kind="primary" onClick={() => restoreBackup(backup, withCss || !css)}>
            Restore
          </Button>
        </>
      }
    >
      <p>
        Your presences, your settings and your theme are replaced by those in the file. Plugins that
        are installed stay, and so do the servers they connect to.
      </p>
      <p className="muted small">
        Keys and passwords are never in a backup, so some plugins may ask for them again.
      </p>
      {css ? (
        <>
          <SwitchRow
            title="Take over its CSS"
            text="It can change how everything in the app looks, warnings too. Only if the backup is yours."
            checked={withCss}
            onChange={setWithCss}
          />
          <StyleSheet css={css} />
        </>
      ) : null}
    </Dialog>
  );
}

export function ImportDialogs() {
  const backup = useStore((state) => state.backup);
  const theme = useStore((state) => state.theme);
  if (backup) return <RestoreBackup backup={backup} />;
  if (!theme) return null;
  return (
    <Dialog
      open
      onClose={() => set({ theme: null })}
      title="This theme brings its own CSS"
      footer={
        <>
          <Button kind="ghost" onClick={() => applyTheme(theme, true)}>
            Take all of it
          </Button>
          <Button kind="primary" onClick={() => applyTheme(theme, false)}>
            Without the CSS
          </Button>
        </>
      }
    >
      <p>
        CSS can change how everything in the app looks, warnings too. Take it only from people you
        trust. Colours, fonts and shapes come along either way.
      </p>
      <StyleSheet css={theme.customCss} />
    </Dialog>
  );
}
