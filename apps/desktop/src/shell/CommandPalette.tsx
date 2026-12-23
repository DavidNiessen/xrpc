import { Dialog } from "@base-ui/react/dialog";
import {
  Blocks,
  Download,
  FileUp,
  Moon,
  Palette,
  Pause,
  PenLine,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Store,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { chooseFile, createPresence, exportBackup, importFile } from "~/lib/actions";
import { backend, call } from "~/lib/backend";
import { go, pages } from "~/lib/route";
import { listSources } from "~/lib/sources";
import { attempt, get, loadMarketplaces, set, toast, useStore } from "~/lib/store";
import { revealTheme, useTheme } from "~/lib/theme";
import { SourceIcon } from "~/ui";

interface Command {
  id: string;
  name: string;
  /** Further words that find it. */
  words?: string;
  group: string;
  icon: ReactNode;
  run: () => void;
}

const icons = {
  now: <Play />,
  presences: <PenLine />,
  plugins: <Blocks />,
  marketplace: <Store />,
  appearance: <Palette />,
  settings: <Settings2 />,
};

function useCommands(): Command[] {
  const snapshot = useStore((state) => state.snapshot);
  const marketplaces = useStore((state) => state.marketplaces);
  const mode = useTheme((state) => state.theme.mode);
  return useMemo(() => {
    const sources = listSources(snapshot);
    const installed = new Set(snapshot.plugins.map(({ id }) => id));
    const { paused, pinned } = snapshot;
    return [
      {
        id: "pause",
        name: paused ? "Show my presence again" : "Pause my presence",
        words: "hide stop resume",
        group: "Do",
        icon: paused ? <Play /> : <Pause />,
        run: () => attempt(call("set_paused", { paused: !paused })),
      },
      {
        id: "new",
        name: "Write a new presence",
        words: "create add",
        group: "Do",
        icon: <Plus />,
        run: () => createPresence(),
      },
      {
        id: "mode",
        name: mode === "light" ? "Switch to dark" : "Switch to light",
        words: "theme mode appearance",
        group: "Do",
        icon: <Moon />,
        run: () => revealTheme({ mode: mode === "light" ? "dark" : "light" }),
      },
      {
        id: "updates",
        name: "Look for updates of plugins",
        group: "Do",
        icon: <RefreshCw />,
        run: async () => {
          await attempt(call("check_plugin_updates", {}));
          const { length } = get().snapshot.plugins.filter((plugin) => plugin.update);
          toast(length ? `${length} waiting for you` : "Everything is up to date");
        },
      },
      {
        id: "file",
        name: "Install a plugin from a file",
        group: "Do",
        icon: <FileUp />,
        run: chooseFile,
      },
      {
        id: "import",
        name: "Import a presence, theme or backup",
        words: "open restore",
        group: "Do",
        icon: <FileUp />,
        run: importFile,
      },
      { id: "backup", name: "Save a backup", group: "Do", icon: <Download />, run: exportBackup },
      ...(pinned
        ? [
            {
              id: "unpin",
              name: "Unpin the pinned source",
              group: "Do",
              icon: <Pin />,
              run: () => attempt(call("set_pinned", { source: null })),
            },
          ]
        : []),
      ...pages.map((page) => ({
        id: page,
        name: `${page[0]?.toUpperCase()}${page.slice(1)}`,
        group: "Go to",
        icon: icons[page],
        run: () => go(page),
      })),
      ...sources.map(({ id, kind, key, name, icon }) => ({
        id,
        name,
        words: kind,
        group: "Yours",
        icon: <SourceIcon icon={icon} name={name} size={24} />,
        run: () => go(kind === "plugin" ? "plugins" : "presences", key),
      })),
      ...(marketplaces ?? []).flatMap(({ source, content }) =>
        (content?.plugins ?? [])
          .filter(({ manifest }) => !installed.has(manifest.id))
          .map(({ manifest, icon }) => ({
            id: `market:${source}:${manifest.id}`,
            name: manifest.name,
            words: `${manifest.description} ${manifest.keywords?.join(" ") ?? ""}`,
            group: "Marketplace",
            icon: <SourceIcon icon={icon} name={manifest.name} size={24} />,
            run: () => go("marketplace", source || "official", manifest.id),
          })),
      ),
    ];
  }, [snapshot, marketplaces, mode]);
}

/** All words have to occur. Names count more than other words, beginnings more than the rest. */
function search(commands: Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return commands.filter(({ group }) => group !== "Marketplace");
  return commands
    .map((command) => {
      const name = command.name.toLowerCase();
      const all = `${name} ${command.words ?? ""} ${command.group}`.toLowerCase();
      if (!words.every((word) => all.includes(word))) return { command, score: 0 };
      const first = words[0] as string;
      return { command, score: name.startsWith(first) ? 3 : name.includes(first) ? 2 : 1 };
    })
    .filter(({ score }) => score)
    .sort((a, b) => b.score - a.score)
    .map(({ command }) => command);
}

function List({ close }: { close: () => void }) {
  const commands = useCommands();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const found = search(commands, query);
  const current = found[Math.min(at, found.length - 1)];

  useEffect(() => {
    if (!get().marketplaces) void loadMarketplaces();
  }, []);

  const run = (command: Command | undefined) => {
    if (!command) return;
    close();
    command.run();
  };
  const move = (step: number) => {
    const next = (Math.min(at, found.length - 1) + step + found.length) % found.length;
    setAt(next);
    list.current?.querySelectorAll("[role=option]")[next]?.scrollIntoView({ block: "nearest" });
  };

  return (
    <>
      <input
        // biome-ignore lint/a11y/noAutofocus: opened to type right away
        autoFocus
        className="palette-input"
        role="combobox"
        aria-expanded="true"
        aria-controls={id}
        aria-activedescendant={current ? `${id}-${current.id}` : undefined}
        aria-label="Search and commands"
        placeholder="What do you want to do?"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setAt(0);
          list.current?.scrollTo(0, 0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") move(1);
          else if (event.key === "ArrowUp") move(-1);
          else if (event.key === "Enter") run(current);
          else return;
          event.preventDefault();
        }}
      />
      <div className="palette-list" role="listbox" aria-label="Results" id={id} ref={list}>
        {found.map((command, index) => (
          <div key={command.id}>
            {!query && command.group !== found[index - 1]?.group ? (
              <p className="palette-group">{command.group}</p>
            ) : null}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: the input above handles the keys */}
            {/* biome-ignore lint/a11y/useFocusableInteractive: focus stays in the input */}
            <div
              id={`${id}-${command.id}`}
              role="option"
              aria-selected={command === current}
              className="item"
              data-highlighted={command === current ? "" : undefined}
              onPointerMove={() => setAt(index)}
              onClick={() => run(command)}
            >
              {command.icon}
              <span className="truncate">{command.name}</span>
              {query ? <span className="palette-kind">{command.group}</span> : null}
            </div>
          </div>
        ))}
        {found.length ? null : <p className="palette-none muted">Nothing goes by that name.</p>}
      </div>
    </>
  );
}

export function CommandPalette() {
  const open = useStore((state) => state.palette);
  const close = () => set({ palette: false });
  // Before the first paint, so that the keys work as soon as something can be seen.
  useLayoutEffect(() => {
    const mac = backend.start.platform.os === "macos";
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(mac ? event.metaKey : event.ctrlKey)) return;
      event.preventDefault();
      set(({ palette }) => ({ palette: !palette }));
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);
  return (
    <Dialog.Root modal="trap-focus" open={open} onOpenChange={(next) => set({ palette: next })}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog palette" aria-label="Search and commands">
          <List close={close} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
