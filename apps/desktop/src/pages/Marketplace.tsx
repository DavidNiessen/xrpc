import "./marketplace.css";
import { examplePresence, PresenceCard } from "@xrpc/preview";
import {
  type Category,
  categoryNames,
  explainPermissions,
  type MarketplaceEntry,
  platformNames,
} from "@xrpc/schema";
import { ArrowLeft, Check, Download, ExternalLink, ListPlus, Search, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MarketplaceView } from "~/bindings/MarketplaceView";
import { reviewPlugin } from "~/lib/actions";
import { backend, call } from "~/lib/backend";
import { go, href, useRoute } from "~/lib/route";
import { attempt, changeSettings, loadMarketplaces, set, toast, useStore } from "~/lib/store";
import { Button, Dialog, Empty, Field, IconButton, SourceIcon, Spinner, SwitchRow } from "~/ui";
import { Markdown } from "~/ui/Markdown";
import { PageHead } from "~/ui/PageHead";
import { AddPlugin } from "./AddPlugin";

interface Item {
  market: MarketplaceView;
  entry: MarketplaceEntry;
}

const { os } = backend.start.platform;
const works = ({ manifest }: MarketplaceEntry) =>
  !manifest.platforms || manifest.platforms.includes(os);

/** The address of the page of a plugin. The official marketplace has an empty name. */
const place = ({ market, entry }: Item) =>
  ["marketplace", market.source || "official", entry.manifest.id] as const;

const list = new Intl.ListFormat("en", { type: "conjunction" });

function countPlugins(content: MarketplaceView["content"]) {
  const count = content?.plugins.length ?? 0;
  const faulty = content?.skipped ? `, ${content.skipped} more with errors` : "";
  return `${count} ${count === 1 ? "plugin" : "plugins"}${faulty}`;
}

function matches({ entry: { manifest } }: Item, query: string) {
  const text = [
    manifest.name,
    manifest.description,
    manifest.author.name,
    ...(manifest.keywords ?? []),
    ...manifest.categories.map((category) => categoryNames[category]),
  ]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

function InstallButton({ item, big }: { item: Item; big?: boolean }) {
  const { market, entry } = item;
  const here = useStore((state) =>
    state.snapshot.plugins.find(({ id }) => id === entry.manifest.id),
  );
  if (here?.manifest) {
    return (
      <Button onClick={() => go("plugins", entry.manifest.id)}>
        <Check /> Installed
      </Button>
    );
  }
  return (
    <Button
      kind={big ? "primary" : "plain"}
      disabled={!works(entry)}
      onClick={() =>
        reviewPlugin({ kind: "marketplace", source: market.source, id: entry.manifest.id })
      }
    >
      <Download /> {works(entry) ? "Install" : `Not for ${platformNames[os]}`}
    </Button>
  );
}

function Card({ item, at }: { item: Item; at: number }) {
  const { manifest, icon } = item.entry;
  return (
    <motion.li
      layout="position"
      className="plugin-card"
      style={{ "--own": manifest.accent ?? "var(--x-accent)" } as CSSProperties}
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0, transition: { delay: Math.min(at, 14) * 0.025 } }}
      exit={{ opacity: 0, scale: 0.96 }}
    >
      <SourceIcon icon={icon} name={manifest.name} size={50} />
      <div className="plugin-card-text">
        <a href={href(...place(item))}>
          <strong>{manifest.name}</strong>
        </a>
        <p className="muted">{manifest.description}</p>
      </div>
      <div className="plugin-card-foot">
        <span className="muted small truncate">
          {item.market.official
            ? manifest.categories.map((category) => categoryNames[category]).join(", ")
            : `${manifest.author.name}, ${item.market.content?.name}`}
        </span>
        <InstallButton item={item} />
      </div>
    </motion.li>
  );
}

function Detail({ item }: { item: Item }) {
  const { market, entry } = item;
  const { manifest } = entry;
  const [readme, setReadme] = useState<string | null | undefined>(undefined);
  const [now] = useState(() => Date.now());
  const permissions = explainPermissions(manifest);
  const link = manifest.repository ?? manifest.homepage;
  useEffect(() => {
    let active = true;
    void call("marketplace_readme", { source: market.source, id: manifest.id }).then(
      (text) => active && setReadme(text),
      () => active && setReadme(null),
    );
    return () => {
      active = false;
    };
  }, [market.source, manifest.id]);
  return (
    <article
      className="plugin-page"
      style={{ "--own": manifest.accent ?? "var(--x-accent)" } as CSSProperties}
    >
      <Button kind="ghost" className="button plugin-back" onClick={() => go("marketplace")}>
        <ArrowLeft /> Marketplace
      </Button>
      <header>
        <SourceIcon icon={entry.icon} name={manifest.name} size={84} />
        <div>
          <h1 className="page-title display">
            <span>{manifest.name}</span>
          </h1>
          <p className="muted">
            {manifest.version} by {manifest.author.name}
            {market.official ? "" : `, from ${market.content?.name}`}
          </p>
        </div>
        <div className="page-actions">
          <InstallButton item={item} big />
          {link ? (
            <IconButton
              label="Open its page"
              onClick={() => attempt(call("open_url", { url: link }))}
            >
              <ExternalLink />
            </IconButton>
          ) : null}
        </div>
      </header>
      <div className="plugin-columns">
        <div>
          <p className="plugin-lead">{manifest.description}</p>
          {readme === undefined ? (
            <Spinner />
          ) : readme ? (
            <Markdown text={readme.replace(/^\s*# .*\n/, "")} />
          ) : null}
        </div>
        <aside>
          <PresenceCard presence={examplePresence(manifest, now)} />
          <section>
            <h2>{permissions.length ? "What it wants" : "It wants nothing"}</h2>
            <ul>
              {permissions.map(({ title, text }) => (
                <li key={title}>
                  <strong>{title}</strong>
                  <span className="muted small">{text}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </article>
  );
}

function Sources({ open, close }: { open: boolean; close: () => void }) {
  const markets = useStore((state) => state.marketplaces);
  const official = useStore((state) => state.snapshot.settings.showOfficial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const others = markets?.filter((market) => !market.official) ?? [];
  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setIssue(null);
    try {
      const market = await call("add_marketplace", { source: text.trim() });
      setText("");
      toast(`${market.content?.name ?? text} is added`, { kind: "success" });
      await loadMarketplaces();
    } catch (error) {
      setIssue(String(error));
    }
    setBusy(false);
  };
  return (
    <Dialog open={open} onClose={close} title="Marketplaces" width={540}>
      <form className="market-add" onSubmit={add}>
        <Field
          label="Add one"
          hint="owner/repo on GitHub, or the address of its index. Only add marketplaces of people you trust."
          issue={issue}
        >
          {({ id, describedBy }) => (
            <span className="market-field">
              <input
                id={id}
                className="input"
                aria-describedby={describedBy}
                aria-invalid={issue ? true : undefined}
                placeholder="owner/repo"
                spellCheck={false}
                autoCapitalize="off"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <Button type="submit" kind="primary" busy={busy} disabled={!text.trim()}>
                Add
              </Button>
            </span>
          )}
        </Field>
      </form>
      <div>
        <SwitchRow
          title="Official"
          text="Every plugin in it was read before it was let in."
          checked={official}
          onChange={async (showOfficial) => {
            await changeSettings({ showOfficial });
            await loadMarketplaces();
          }}
        />
        {others.map(({ source, content, error }) => (
          <div key={source} className="row">
            <div className="row-text">
              <span className="truncate">{content?.name ?? source}</span>
              <span className="muted small">{error ?? `${source}, ${countPlugins(content)}`}</span>
            </div>
            <IconButton
              label={`Remove ${content?.name ?? source}`}
              onClick={async () => {
                await attempt(call("remove_marketplace", { source }));
                await loadMarketplaces();
              }}
            >
              <Trash2 />
            </IconButton>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

export function Marketplace() {
  const markets = useStore((state) => state.marketplaces);
  const { parts } = useRoute();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | null>(null);
  const [managing, setManaging] = useState(false);
  const [loading, setLoading] = useState(false);

  // Old lists are read again. The window can stay open here for days.
  useEffect(() => {
    const load = () => void loadMarketplaces();
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);

  const items = useMemo(
    () =>
      (markets ?? []).flatMap((market) =>
        (market.content?.plugins ?? []).map((entry): Item => ({ market, entry })),
      ),
    [markets],
  );
  const categories = [...new Set(items.flatMap(({ entry }) => entry.manifest.categories))].sort(
    (a, b) => categoryNames[a].localeCompare(categoryNames[b]),
  );
  const found = items
    .filter((item) => !category || item.entry.manifest.categories.includes(category))
    .filter((item) => matches(item, query))
    // What cannot run here comes last, everything else keeps the order of its marketplace.
    .sort((a, b) => Number(works(b.entry)) - Number(works(a.entry)));
  const broken = markets?.filter(({ error }) => error) ?? [];
  const newer = markets?.flatMap(({ content }) => content?.newer ?? []) ?? [];
  const retry = async () => {
    setLoading(true);
    await loadMarketplaces(true);
    setLoading(false);
  };

  const [source, id] = parts;
  const open = items.find((item) => place(item)[1] === source && item.entry.manifest.id === id);
  const reading = Boolean(open);
  const scrolled = useRef(0);
  // A plugin opens at its top, and the way back leads to where the list was.
  useLayoutEffect(() => {
    const main = document.querySelector(".main");
    if (!main) return;
    main.scrollTop = reading ? 0 : scrolled.current;
    if (reading) return;
    const remember = () => {
      scrolled.current = main.scrollTop;
    };
    main.addEventListener("scroll", remember);
    return () => main.removeEventListener("scroll", remember);
  }, [reading]);
  if (open) return <Detail item={open} />;

  return (
    <>
      <PageHead
        title="Marketplace"
        text="Everything here is open source and free."
        actions={
          <>
            <Button onClick={() => setManaging(true)}>
              <ListPlus /> Sources
            </Button>
            <AddPlugin />
          </>
        }
      />
      <Sources open={managing} close={() => setManaging(false)} />
      <div className="market-bar">
        <label className="input input-with">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label="Search plugins"
            placeholder="Music, code, weather"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="choices">
          {categories.map((name) => (
            <button
              key={name}
              type="button"
              className="choice"
              aria-pressed={category === name}
              onClick={() => setCategory(category === name ? null : name)}
            >
              {categoryNames[name]}
            </button>
          ))}
        </div>
      </div>
      {broken.map(({ source: broke, error }) => (
        <div key={broke} className="notice market-broken" data-tone="danger">
          <span>
            <strong>{broke || "The official marketplace"} is out of reach.</strong> {error}
          </span>
          <Button busy={loading} onClick={retry}>
            Try again
          </Button>
        </div>
      ))}
      {newer.length ? (
        <div className="notice market-broken">
          <span>
            {list.format(newer)} {newer.length > 1 ? "need" : "needs"} a newer version of xrpc.
          </span>
          <Button onClick={() => go("settings")}>Look for updates</Button>
        </div>
      ) : null}
      {markets === null ? (
        <div className="market-loading">
          <Spinner />
        </div>
      ) : found.length ? (
        <ul className="market-grid">
          {found.map((item, at) => (
            <Card key={place(item).join()} item={item} at={at} />
          ))}
        </ul>
      ) : broken.length && !items.length ? null : (
        <Empty
          title="No such plugin"
          actions={
            <>
              <Button
                onClick={() => {
                  setQuery("");
                  setCategory(null);
                }}
              >
                Show all
              </Button>
              <Button
                kind="primary"
                onClick={() =>
                  attempt(call("open_url", { url: "https://xrpc.niessen.dev/docs/plugins/" }))
                }
              >
                Write it
              </Button>
            </>
          }
        >
          Nobody has written that one yet. A plugin is one small file, and the guide gets you there
          in an evening.
        </Empty>
      )}
      <p className="market-hint muted small">
        Looking for more?{" "}
        <button type="button" className="link" onClick={() => set({ palette: true })}>
          Search everything
        </button>{" "}
        or drop an .xrpcplugin file on this window.
      </p>
    </>
  );
}
