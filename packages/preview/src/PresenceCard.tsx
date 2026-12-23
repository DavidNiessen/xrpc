import type { RenderedPresence } from "@xrpc/schema";
import { AnimatePresence, MotionConfig, motion, type Transition } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";
import { formatTimer, headline } from "./text";

export interface PreviewUser {
  name: string;
  handle?: string;
  avatar?: string | null;
}

export interface PresenceCardProps {
  presence: RenderedPresence | null;
  /** Name of the Discord application, shown if the presence has none of its own. */
  appName?: string;
  /** Shows the head of a profile above the activity. */
  user?: PreviewUser;
  /** What stands in the card while nothing is shown. */
  empty?: ReactNode;
  className?: string;
  /** Turns all movement off, for screenshots and reduced motion. */
  still?: boolean;
  /** Marks the part of the card that is being edited. */
  highlight?: string | null;
  /** Called with the name of the part that was clicked. */
  onSelect?: (part: string) => void;
}

const spring: Transition = { type: "spring", stiffness: 380, damping: 34 };

/** The current time, renewed every second as long as something counts. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function Line({
  part,
  text,
  url,
  className,
}: {
  part: string;
  text: string | undefined;
  url?: string | undefined;
  className: string;
}) {
  return (
    <AnimatePresence initial={false} mode="popLayout">
      {text ? (
        <motion.div
          key={text}
          layout="position"
          className={`xp-line ${className}`}
          data-part={part}
          data-link={url ? "" : undefined}
          title={text}
          initial={{ opacity: 0, y: 10, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -8, filter: "blur(4px)" }}
          transition={spring}
        >
          {text}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function Picture({
  part,
  source,
  label,
  className,
}: {
  part: string;
  source: string;
  label: string;
  className: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  // Asset keys only exist on Discord's servers, so they cannot be shown here.
  const shown = source.startsWith("http") && failed !== source;
  return (
    <motion.div
      key={source}
      className={className}
      data-part={part}
      initial={{ opacity: 0, scale: 0.86, rotate: -3 }}
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      exit={{ opacity: 0, scale: 1.06 }}
      transition={spring}
    >
      {shown ? (
        <img
          src={source}
          alt={label}
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setFailed(source)}
        />
      ) : (
        <span className="xp-asset">{source.startsWith("http") ? "?" : source}</span>
      )}
    </motion.div>
  );
}

function Progress({ start, end, now }: { start: number; end: number; now: number }) {
  const length = end - start;
  const position = Math.min(length, Math.max(0, now - start));
  return (
    <div className="xp-progress" data-part="timestamps">
      <span>{formatTimer(position)}</span>
      <div className="xp-track">
        <div style={{ transform: `scaleX(${length ? position / length : 0})` }} />
      </div>
      <span>{formatTimer(length)}</span>
    </div>
  );
}

function Timer({ presence, now }: { presence: RenderedPresence; now: number }) {
  const { start, end, type } = presence;
  if (start && end && (type === "listening" || type === "watching")) {
    return <Progress start={start} end={end} now={now} />;
  }
  if (!start && !end) return null;
  return (
    <div className="xp-timer" data-part="timestamps">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="currentColor"
          d="M7.6 6h8.8a5 5 0 0 1 4.9 4l1.2 5.6a3 3 0 0 1-5.2 2.6L15.5 16h-7l-1.8 2.2a3 3 0 0 1-5.2-2.6L2.7 10a5 5 0 0 1 4.9-4ZM8 9v1.5H6.5v1.5H8v1.5h1.5V12H11v-1.5H9.5V9H8Zm8.2 3.5a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Z"
        />
      </svg>
      {end ? formatTimer(end - now) : formatTimer(now - (start ?? now))}
    </div>
  );
}

function Activity({ presence, appName }: { presence: RenderedPresence; appName: string }) {
  const now = useNow(Boolean(presence.start || presence.end));
  const { largeImage, smallImage, party } = presence;
  const state = party
    ? [presence.state, `(${party[0]} of ${party[1]})`].filter(Boolean).join(" ")
    : presence.state;
  return (
    <>
      <motion.div layout="position" className="xp-head" data-part="type">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={headline(presence, appName)}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={spring}
          >
            {headline(presence, appName)}
          </motion.span>
        </AnimatePresence>
      </motion.div>
      <motion.div layout className="xp-body">
        <AnimatePresence initial={false} mode="popLayout">
          {largeImage || smallImage ? (
            <motion.div
              key="art"
              layout
              className="xp-art"
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={spring}
            >
              <AnimatePresence initial={false}>
                <Picture
                  key={largeImage ?? smallImage}
                  part={largeImage ? "largeImage" : "smallImage"}
                  source={largeImage ?? smallImage ?? ""}
                  label={(largeImage ? presence.largeText : presence.smallText) ?? ""}
                  className="xp-large"
                />
              </AnimatePresence>
              <AnimatePresence initial={false}>
                {largeImage && smallImage ? (
                  <Picture
                    key={smallImage}
                    part="smallImage"
                    source={smallImage}
                    label={presence.smallText ?? ""}
                    className="xp-small"
                  />
                ) : null}
              </AnimatePresence>
            </motion.div>
          ) : null}
        </AnimatePresence>
        <motion.div layout="position" className="xp-lines">
          {presence.type === "playing" ? (
            <Line part="name" text={presence.name ?? appName} className="xp-strong" />
          ) : null}
          <Line
            part="details"
            text={presence.details}
            url={presence.detailsUrl}
            className={presence.type === "playing" ? "" : "xp-strong"}
          />
          <Line part="state" text={state} url={presence.stateUrl} className="" />
          {presence.type === "playing" ? null : (
            <Line part="largeText" text={presence.largeText} className="xp-dim" />
          )}
          <Timer presence={presence} now={now} />
        </motion.div>
      </motion.div>
      <AnimatePresence initial={false} mode="popLayout">
        {presence.buttons.map((button, index) => (
          <motion.div
            // biome-ignore lint/suspicious/noArrayIndexKey: the position is what identifies a button
            key={index}
            layout
            className="xp-button"
            data-part="buttons"
            title={button.url}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={spring}
          >
            {button.label}
          </motion.div>
        ))}
      </AnimatePresence>
    </>
  );
}

function Avatar({ user }: { user: PreviewUser }) {
  return (
    <div className="xp-avatar">
      {user.avatar ? (
        <img src={user.avatar} alt="" draggable={false} />
      ) : (
        <span aria-hidden="true">{[...user.name][0]?.toUpperCase()}</span>
      )}
      <i />
    </div>
  );
}

/** What other people see on the profile in Discord. */
export function PresenceCard({
  presence,
  appName = "xrpc",
  user,
  empty = "Nothing is shown right now",
  className = "",
  still = false,
  highlight,
  onSelect,
}: PresenceCardProps) {
  return (
    <MotionConfig reducedMotion={still ? "always" : "user"}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the pointer, the form next to the card does the same */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
      <div
        className={`xp-card ${className}`}
        data-selectable={onSelect ? "" : undefined}
        data-highlight={highlight ?? undefined}
        onClick={(event) => {
          const part = (event.target as HTMLElement).closest<HTMLElement>("[data-part]");
          if (part?.dataset.part) onSelect?.(part.dataset.part);
        }}
      >
        {user ? (
          <div className="xp-user">
            <div className="xp-banner" />
            <Avatar user={user} />
            <div className="xp-name">{user.name}</div>
            {user.handle ? <div className="xp-handle">{user.handle}</div> : null}
          </div>
        ) : null}
        <motion.div layout className="xp-activity" transition={spring}>
          <AnimatePresence initial={false} mode="popLayout">
            {presence ? (
              <motion.div
                key="activity"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <Activity presence={presence} appName={appName} />
              </motion.div>
            ) : (
              <motion.div
                key="empty"
                className="xp-empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                {empty}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>
    </MotionConfig>
  );
}

/** The single line in the member list of a server. */
export function MemberRow({
  presence,
  user,
  appName = "xrpc",
}: {
  presence: RenderedPresence | null;
  user: PreviewUser;
  appName?: string;
}) {
  const name = presence?.name ?? appName;
  const text =
    (presence?.statusDisplay === "details" && presence.details) ||
    (presence?.statusDisplay === "state" && presence.state) ||
    name;
  const verb = presence
    ? headline({ ...presence, name: "\0" }, name)
        .replace("\0", "")
        .trim()
    : "";
  return (
    <div className="xp-member">
      <Avatar user={user} />
      <div>
        <div className="xp-name">{user.name}</div>
        {presence ? (
          <div className="xp-status">
            {verb} <b>{text}</b>
          </div>
        ) : null}
      </div>
    </div>
  );
}
