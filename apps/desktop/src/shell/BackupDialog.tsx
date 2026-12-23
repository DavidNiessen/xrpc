import { restoreBackup } from "~/lib/actions";
import { set, useStore } from "~/lib/store";
import { Button, Dialog } from "~/ui";

export function BackupDialog() {
  const backup = useStore((state) => state.backup);
  const close = () => set({ backup: null });
  return (
    <Dialog
      open={backup !== null}
      onClose={close}
      title="Restore this backup?"
      footer={
        <>
          <Button kind="ghost" onClick={close}>
            Keep what I have
          </Button>
          <Button kind="primary" onClick={() => backup && restoreBackup(backup)}>
            Restore
          </Button>
        </>
      }
    >
      <p>
        Your presences, your settings and your theme are replaced by those in the file. Plugins that
        are installed stay.
      </p>
      <p className="muted small">
        Keys and passwords are never in a backup, so some plugins may ask for them again.
      </p>
    </Dialog>
  );
}
