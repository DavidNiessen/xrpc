import { FileUp, FolderCode, Link2, Plus } from "lucide-react";
import { useState } from "react";
import { chooseFile, chooseFolder, reviewPlugin } from "~/lib/actions";
import { useStore } from "~/lib/store";
import { Button, Dialog, Field, Menu } from "~/ui";

/** Every way to a plugin that is not in a marketplace. */
export function AddPlugin() {
  const developer = useStore((state) => state.snapshot.settings.developer);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("");
  return (
    <>
      <Menu
        trigger={
          <Button>
            <Plus /> Add
          </Button>
        }
        entries={[
          { label: "From GitHub or an address", icon: <Link2 />, run: () => setOpen(true) },
          { label: "From a file", icon: <FileUp />, run: chooseFile },
          developer && {
            label: "Load a folder while you work on it",
            icon: <FolderCode />,
            run: chooseFolder,
          },
        ]}
      />
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Where is it?"
        footer={
          <Button kind="primary" type="submit" form="add-plugin" disabled={!source.trim()}>
            Have a look
          </Button>
        }
      >
        <form
          id="add-plugin"
          onSubmit={(event) => {
            event.preventDefault();
            setOpen(false);
            void reviewPlugin({ kind: "direct", source: source.trim() });
          }}
        >
          <Field
            label="Repository or address"
            hint="With owner/repo, xrpc takes the newest release. Add @v1.2.0 for a certain one. The address of an .xrpcplugin file works too."
          >
            {({ id, describedBy }) => (
              <input
                id={id}
                className="input"
                aria-describedby={describedBy}
                placeholder="owner/repo"
                spellCheck={false}
                autoCapitalize="off"
                value={source}
                onChange={(event) => setSource(event.target.value)}
              />
            )}
          </Field>
        </form>
      </Dialog>
    </>
  );
}
