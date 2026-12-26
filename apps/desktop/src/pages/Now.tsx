import "./now.css";
import { MemberRow, PresenceCard } from "@xrpc/preview";
import { GripVertical, Pause, Pencil, Pin, PinOff, Play, Plus, Store } from "lucide-react";
import { motion, Reorder, useDragControls } from "motion/react";
import { useEffect, useState } from "react";
import type { LiveView } from "~/bindings/LiveView";
import type { SourceView } from "~/bindings/SourceView";
import { createPresence } from "~/lib/actions";
import { call } from "~/lib/backend";
import { go, href } from "~/lib/route";
import { describeState, listSources, type Source } from "~/lib/sources";
import { attempt, changeSettings, useStore } from "~/lib/store";
import {
  Button,
  Empty,
  IconButton,
  Menu,
  NumberInput,
  Segmented,
  SourceIcon,
  Status,
  Switch,
} from "~/ui";
import { PageHead } from "~/ui/PageHead";

/** The one thing to know, in a word or two, and what it means. */
function describe(
  live: LiveView,
  paused: boolean,
  sources: number,
  ownId: boolean,
): [string, string] {
  if (paused) return ["Paused", "Nobody sees anything until you go on."];
  switch (live.discord.status) {
    case "invalidId":
      return ownId
        ? ["Unknown application", "Discord does not know the application ID in your settings."]
        : [
            "This version is too old",
            "Discord no longer accepts it. The newest version of xrpc works again.",
          ];
    case "idle":
    case "searching":
      return [
        "Looking for Discord",
        "Start the Discord desktop app. Your presence appears as soon as it is there.",
      ];
    default:
  }
  if (live.hidden) return ["Hidden", "One of your rules hides everything for now."];
  if (live.shown) return ["On air", "This is what others see on your profile."];
  return [
    "Quiet",
    sources ? "Nothing of yours has something to show right now." : "There is nothing to show yet.",
  ];
}

const editor = ({ kind }: Source) => (kind === "plugin" ? "plugins" : "presences");

function Entry({
  source,
  view,
  position,
  pinned,
  move,
}: {
  source: Source;
  view: SourceView | undefined;
  position: number;
  pinned: boolean;
  move: (step: number) => void;
}) {
  const controls = useDragControls();
  const discord = useStore((state) => state.live.discord);
  const { text, tone } = describeState(view?.state, discord);
  const line = view?.presence?.details ?? view?.presence?.state;
  const active = view?.state.state === "shown";
  return (
    <Reorder.Item
      value={source.id}
      className="queue-entry"
      data-active={active ? "" : undefined}
      data-off={source.enabled ? undefined : ""}
      dragListener={false}
      dragControls={controls}
      whileDrag={{ scale: 1.02, zIndex: 5 }}
    >
      <button
        type="button"
        className="queue-grip"
        aria-label={`${source.name}, position ${position + 1}. Move it with the arrow keys.`}
        onPointerDown={(event) => controls.start(event)}
        onKeyDown={(event) => {
          const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
          if (!step) return;
          event.preventDefault();
          move(step);
        }}
      >
        <GripVertical />
      </button>
      <a href={href(editor(source), source.key)} className="queue-link" draggable={false}>
        <SourceIcon icon={source.icon} name={source.name} size={40} />
        <span>
          <strong className="truncate">{source.name}</strong>
          <span className="queue-line">
            <Status tone={tone}>{text}</Status>
            {line && !active ? <span className="muted small truncate">{line}</span> : null}
          </span>
        </span>
      </a>
      <IconButton
        label={pinned ? "Unpin" : "Pin: show it whenever it can be shown"}
        aria-pressed={pinned}
        onClick={() => attempt(call("set_pinned", { source: pinned ? null : source.id }))}
      >
        {pinned ? <PinOff /> : <Pin />}
      </IconButton>
      <Switch
        label={source.name}
        checked={source.enabled}
        onChange={(enabled) => attempt(call("set_enabled", { source: source.id, enabled }))}
      />
    </Reorder.Item>
  );
}

function Queue({ sources }: { sources: Source[] }) {
  const live = useStore((state) => state.live);
  const pinned = useStore((state) => state.snapshot.pinned);
  const selection = useStore((state) => state.snapshot.settings.selection);
  const saved = sources.map(({ id }) => id);
  const [order, setOrder] = useState(saved);
  const joined = saved.join();
  useEffect(() => {
    setOrder(joined.split(","));
  }, [joined]);

  const commit = (next: string[]) => {
    setOrder(next);
    void attempt(call("set_order", { order: next }));
  };
  const rotating = selection.mode === "rotate";
  return (
    <section className="queue" aria-labelledby="queue-title">
      <header>
        <h2 id="queue-title">What comes first</h2>
        <Menu
          trigger={
            <Button kind="ghost">
              <Plus /> Add
            </Button>
          }
          entries={[
            { label: "Write a presence", icon: <Pencil />, run: () => void createPresence() },
            { label: "Find a plugin", icon: <Store />, run: () => go("marketplace") },
          ]}
        />
      </header>
      <div className="queue-mode">
        <Segmented
          label="Which one is shown"
          value={selection.mode}
          onChange={(mode) =>
            changeSettings({ selection: mode === "rotate" ? { mode, seconds: 60 } : { mode } })
          }
          options={[
            { value: "priority", label: "The first that can" },
            { value: "rotate", label: "Take turns" },
          ]}
        />
        {rotating ? (
          <motion.div initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>
            <NumberInput
              aria-label="Seconds until the next one"
              value={selection.seconds}
              min={15}
              max={3600}
              step={5}
              unit="seconds"
              onChange={(seconds) => changeSettings({ selection: { mode: "rotate", seconds } })}
            />
          </motion.div>
        ) : null}
      </div>
      <Reorder.Group
        axis="y"
        values={order}
        onReorder={setOrder}
        onPointerUp={() => order.join() !== joined && commit(order)}
        className="queue-list"
      >
        {order.flatMap((id, position) => {
          const source = sources.find((candidate) => candidate.id === id);
          if (!source) return [];
          return [
            <Entry
              key={id}
              source={source}
              position={position}
              view={live.sources.find((view) => view.id === id)}
              pinned={pinned === id}
              move={(step) => {
                const to = position + step;
                if (to < 0 || to >= order.length) return;
                const next = order.filter((other) => other !== id);
                next.splice(to, 0, id);
                commit(next);
              }}
            />,
          ];
        })}
      </Reorder.Group>
    </section>
  );
}

export function Now() {
  const live = useStore((state) => state.live);
  const snapshot = useStore((state) => state.snapshot);
  const sources = listSources(snapshot);
  const { paused } = snapshot;
  const { discord, shown } = live;
  const ownId = snapshot.settings.clientId.trim() !== "";
  const [title, text] = describe(live, paused, sources.length, ownId);
  const problem = discord.status === "connected" ? discord.problem : null;
  const user =
    discord.status === "connected"
      ? {
          name: discord.user.displayName,
          handle: discord.user.username,
          avatar: discord.user.avatarUrl,
        }
      : { name: "You" };
  const source = shown && sources.find(({ id }) => id === shown.source);

  return (
    <>
      <PageHead
        title={title}
        text={text}
        actions={
          <>
            {discord.status === "invalidId" ? (
              <Button kind="primary" onClick={() => go("settings")}>
                {ownId ? "Open settings" : "Look for a new version"}
              </Button>
            ) : null}
            {source ? (
              <Button onClick={() => go(editor(source), source.key)}>
                <Pencil /> Edit
              </Button>
            ) : null}
            {sources.length ? (
              <Button
                kind={paused ? "primary" : "plain"}
                onClick={() => attempt(call("set_paused", { paused: !paused }))}
              >
                {paused ? <Play /> : <Pause />}
                {paused ? "Go on" : "Pause"}
              </Button>
            ) : null}
          </>
        }
      />
      {problem ? (
        <div className="notice now-problem" data-tone="danger">
          <span>
            Discord refused the last presence: <span className="selectable">{problem}</span>
          </span>
        </div>
      ) : null}
      <div className="now">
        <div className="now-stage" data-live={shown && !paused ? "" : undefined}>
          <PresenceCard presence={shown?.presence ?? null} user={user} />
          <div className="now-member">
            <MemberRow presence={shown?.presence ?? null} user={user} />
          </div>
        </div>
        {sources.length ? (
          <Queue sources={sources} />
        ) : (
          <Empty
            title="Say something"
            actions={
              <>
                <Button kind="primary" onClick={() => createPresence()}>
                  <Pencil /> Write a presence
                </Button>
                <Button onClick={() => go("marketplace")}>
                  <Store /> Browse plugins
                </Button>
              </>
            }
          >
            Write what your profile shows yourself, or let a plugin fill it with the song you play,
            the code you write or the weather outside.
          </Empty>
        )}
      </div>
    </>
  );
}
