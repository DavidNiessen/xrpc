import { Blocks, Palette, PenLine, Radio, Settings2, Store } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { href, type Page, useRoute } from "~/lib/route";
import { listSources } from "~/lib/sources";
import { useStore } from "~/lib/store";
import { SourceIcon, Tooltip } from "~/ui";

const items: { page: Page; name: string; icon: typeof Radio }[] = [
  { page: "now", name: "Now", icon: Radio },
  { page: "presences", name: "Presences", icon: PenLine },
  { page: "plugins", name: "Plugins", icon: Blocks },
  { page: "marketplace", name: "Marketplace", icon: Store },
  { page: "appearance", name: "Appearance", icon: Palette },
  { page: "settings", name: "Settings", icon: Settings2 },
];

/** What is on the profile right now, visible from every page. */
function OnAir() {
  const shown = useStore(({ live }) => (live.discord.status === "connected" ? live.shown : null));
  const snapshot = useStore((state) => state.snapshot);
  const { page } = useRoute();
  const source = shown && listSources(snapshot).find(({ id }) => id === shown.source);
  return (
    <AnimatePresence>
      {source && page !== "now" ? (
        <motion.a
          key="on-air"
          href={href("now")}
          className="on-air"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 14 }}
        >
          <SourceIcon icon={source.icon} name={source.name} size={32} />
          <span className="on-air-text">
            <span className="truncate">{shown.presence.details ?? source.name}</span>
            <span className="truncate muted small">
              {shown.presence.details ? source.name : "On your profile"}
            </span>
          </span>
        </motion.a>
      ) : null}
    </AnimatePresence>
  );
}

export function Navigation({ rail, inert }: { rail: boolean; inert: boolean }) {
  const { page } = useRoute();
  const updates = useStore(({ snapshot }) => snapshot.plugins.filter((p) => p.update).length);
  const update = useStore((state) => state.update.state !== "none");
  return (
    <nav className="navigation" aria-label="Pages" inert={inert}>
      <ul>
        {items.map(({ page: target, name, icon: Icon }) => {
          const active = target === page;
          const mark = (target === "plugins" && updates > 0) || (target === "settings" && update);
          const link = (
            <a
              href={href(target)}
              className="nav-item"
              aria-current={active ? "page" : undefined}
              aria-label={name}
            >
              {active ? <motion.i layoutId="nav-pill" className="nav-pill" /> : null}
              <span className="nav-icon">
                <Icon aria-hidden="true" />
                {mark ? <i className="nav-mark" /> : null}
              </span>
              <span className="nav-name">{name}</span>
            </a>
          );
          return <li key={target}>{rail ? <Tooltip text={name}>{link}</Tooltip> : link}</li>;
        })}
      </ul>
      <OnAir />
    </nav>
  );
}
