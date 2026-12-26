import "./split.css";
import { ArrowLeft, Copy, Download, Ellipsis, FileUp, Plus, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import type { Presence } from "~/bindings/Presence";
import { ConditionsEditor } from "~/editor/ConditionsEditor";
import { PresenceEditor } from "~/editor/PresenceEditor";
import { builtinValues } from "~/editor/values";
import { createPresence, deletePresence, exportPresence, importFile } from "~/lib/actions";
import { call } from "~/lib/backend";
import { go, href, useRoute } from "~/lib/route";
import { describeState, presenceSource } from "~/lib/sources";
import { attempt, useStore } from "~/lib/store";
import {
  Button,
  Dialog,
  Empty,
  IconButton,
  Menu,
  SourceIcon,
  Status,
  Switch,
  useDraft,
} from "~/ui";
import { PageHead } from "~/ui/PageHead";
import { starters } from "./starters";

function Detail({ presence }: { presence: Presence }) {
  const live = useStore((state) => state.live);
  const [draft, setDraft] = useDraft(
    presence,
    // The switch is not part of the draft, so a late save must not turn it back.
    ({ name, template, conditions }) =>
      void attempt(
        call("save_presence", { presence: { ...presence, name, template, conditions } }),
      ),
  );
  const view = live.sources.find(({ id }) => id === presenceSource(presence.id));
  const { text, tone } = describeState(view?.state, live.discord);
  return (
    <>
      <Button kind="ghost" className="button split-back" onClick={() => go("presences")}>
        <ArrowLeft /> Presences
      </Button>
      <div className="detail-head">
        <input
          className="detail-name display"
          aria-label="Name in this app"
          maxLength={60}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
        <div className="detail-actions">
          <Status tone={tone}>{text}</Status>
          <Switch
            label="Turn this presence on"
            checked={presence.enabled}
            onChange={(enabled) =>
              attempt(call("set_enabled", { source: presenceSource(presence.id), enabled }))
            }
          />
          <Menu
            trigger={
              <IconButton label="More">
                <Ellipsis />
              </IconButton>
            }
            entries={[
              {
                label: "Duplicate",
                icon: <Copy />,
                run: () =>
                  void createPresence({
                    ...draft,
                    id: "",
                    name: `${draft.name} copy`,
                    enabled: false,
                  }),
              },
              { label: "Save to a file", icon: <Download />, run: () => exportPresence(draft) },
              "separator",
              {
                label: "Delete",
                icon: <Trash2 />,
                danger: true,
                run: () => {
                  go("presences");
                  void deletePresence(draft);
                },
              },
            ]}
          />
        </div>
      </div>
      <PresenceEditor
        value={draft.template}
        onChange={(template) => setDraft({ ...draft, template })}
        variables={{}}
        values={builtinValues(live.builtins)}
      >
        <section className="editor-section">
          <h2 className="editor-heading">Rules</h2>
          <ConditionsEditor
            value={draft.conditions}
            onChange={(conditions) => setDraft({ ...draft, conditions })}
          />
        </section>
      </PresenceEditor>
    </>
  );
}

function Starters({ open, close }: { open: boolean; close: () => void }) {
  return (
    <Dialog open={open} onClose={close} title="Start with" width={620}>
      <ul className="starters">
        {starters.map(({ name, text, presence }) => (
          <li key={name}>
            <button
              type="button"
              onClick={() => {
                close();
                void createPresence({ ...presence, name });
              }}
            >
              <SourceIcon icon={null} name={name} />
              <span>
                <strong>{name}</strong>
                <span className="muted small">{text}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export function Presences() {
  const presences = useStore((state) => state.snapshot.presences);
  const live = useStore((state) => state.live);
  const [choosing, setChoosing] = useState(false);
  const { parts } = useRoute();
  const open = presences.find(({ id }) => id === parts[0]);
  return (
    <>
      <PageHead
        title="Presences"
        text="Written by you. Each can have its own rules for when it is shown."
        actions={
          <>
            <Button onClick={importFile}>
              <FileUp /> Import
            </Button>
            <Button kind="primary" onClick={() => setChoosing(true)}>
              <Plus /> New
            </Button>
          </>
        }
      />
      <Starters open={choosing} close={() => setChoosing(false)} />
      {presences.length ? (
        <div className="split" data-open={open ? "" : undefined}>
          <ul className="split-list">
            {presences.map(({ id, name, enabled, template }) => {
              const view = live.sources.find((source) => source.id === presenceSource(id));
              const line = view?.presence?.details ?? template.details ?? template.name;
              return (
                <motion.li
                  key={id}
                  layout="position"
                  className="split-item"
                  data-current={open?.id === id ? "" : undefined}
                >
                  <SourceIcon icon={null} name={name} />
                  <a href={href("presences", id)} aria-current={open?.id === id || undefined}>
                    <strong className="truncate">{name}</strong>
                    <span className="muted small truncate">{line || "Still empty"}</span>
                  </a>
                  <Switch
                    label={name}
                    checked={enabled}
                    onChange={(on) =>
                      attempt(call("set_enabled", { source: presenceSource(id), enabled: on }))
                    }
                  />
                </motion.li>
              );
            })}
          </ul>
          {open ? (
            <div className="split-detail" key={open.id}>
              <Detail presence={open} />
            </div>
          ) : null}
        </div>
      ) : (
        <Empty
          title="Your own words"
          actions={
            <Button kind="primary" onClick={() => setChoosing(true)}>
              <Plus /> Write the first one
            </Button>
          }
        >
          A presence is a few lines, a picture, up to two buttons and a timer. You decide about all
          of it, and see the result while you type.
        </Empty>
      )}
    </>
  );
}
