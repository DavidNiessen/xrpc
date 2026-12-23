import { useState } from "react";
import type { Conditions } from "~/bindings/Conditions";
import { call } from "~/lib/backend";
import { attempt } from "~/lib/store";
import { Field, SwitchRow, TagInput } from "~/ui";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const longDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Asks for the programs only when somebody wants to choose one. */
export function ProgramInput({
  values,
  onChange,
  label,
  hint,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  label: string;
  hint?: string;
}) {
  const [running, setRunning] = useState<string[]>([]);
  return (
    <Field label={label} hint={hint}>
      {({ id, describedBy }) => (
        <TagInput
          id={id}
          describedBy={describedBy}
          values={values}
          onChange={onChange}
          placeholder="Name of a program"
          suggestions={running}
          onFocus={() => {
            void attempt(call("running_programs", {})).then((names) => names && setRunning(names));
          }}
        />
      )}
    </Field>
  );
}

export function ConditionsEditor({
  value,
  onChange,
}: {
  value: Conditions;
  onChange: (value: Conditions) => void;
}) {
  const { schedule, processes } = value;
  const night = schedule && schedule.to <= schedule.from;
  return (
    <div className="conditions">
      <ProgramInput
        label="Only while one of these programs runs"
        hint="Leave it empty to show it no matter what runs."
        values={processes}
        onChange={(next) => onChange({ ...value, processes: next })}
      />
      <SwitchRow
        title="Only at certain times"
        text={night ? "Runs past midnight, into the next day." : undefined}
        checked={Boolean(schedule)}
        onChange={(on) =>
          onChange({ ...value, schedule: on ? { days: [], from: "09:00", to: "17:00" } : null })
        }
      />
      {schedule ? (
        <div className="schedule">
          <fieldset className="days">
            <legend className="visually-hidden">Days. None means every day.</legend>
            {days.map((name, day) => {
              const on = schedule.days.includes(day);
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={on}
                  aria-label={longDays[day]}
                  data-all={schedule.days.length ? undefined : ""}
                  onClick={() => {
                    const next = on
                      ? schedule.days.filter((other) => other !== day)
                      : [...schedule.days, day].sort();
                    onChange({
                      ...value,
                      schedule: { ...schedule, days: next.length === 7 ? [] : next },
                    });
                  }}
                >
                  {name}
                </button>
              );
            })}
          </fieldset>
          <div className="times">
            {(["from", "to"] as const).map((key) => (
              <label key={key}>
                <span className="muted">{key}</span>
                <input
                  type="time"
                  className="input"
                  required
                  value={schedule[key]}
                  onChange={(event) =>
                    event.target.value &&
                    onChange({ ...value, schedule: { ...schedule, [key]: event.target.value } })
                  }
                />
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
