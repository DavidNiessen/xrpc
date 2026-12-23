import type { Presence } from "~/bindings/Presence";

interface Starter {
  name: string;
  text: string;
  presence: Pick<Presence, "template" | "conditions">;
}

const always = { processes: [], schedule: null };

/** Filled forms are easier to change than an empty one. */
export const starters: Starter[] = [
  {
    name: "Blank",
    text: "Nothing but the timer",
    presence: {
      template: { type: "playing", timestamps: { mode: "session" } },
      conditions: always,
    },
  },
  {
    name: "Focus",
    text: "On workdays from nine to five",
    presence: {
      template: {
        type: "competing",
        name: "deep work",
        details: "Answers take a while",
        state: "Back after five",
        timestamps: { mode: "session" },
      },
      conditions: {
        processes: [],
        schedule: { days: [0, 1, 2, 3, 4], from: "09:00", to: "17:00" },
      },
    },
  },
  {
    name: "Reading",
    text: "The book you are in",
    presence: {
      template: {
        type: "watching",
        name: "a book",
        details: "Title of the book",
        state: "by its author",
        timestamps: { mode: "session" },
      },
      conditions: always,
    },
  },
  {
    name: "Local time",
    text: "Tells friends far away what time it is for you",
    presence: {
      template: {
        type: "playing",
        name: "It is {time} here",
        details: "{weekday}",
        timestamps: { mode: "clock" },
      },
      conditions: always,
    },
  },
  {
    name: "Sleeping",
    text: "Every night from eleven to seven",
    presence: {
      template: {
        type: "watching",
        name: "the inside of my eyelids",
        details: "Asleep",
        state: "Write, I answer tomorrow",
      },
      conditions: { processes: [], schedule: { days: [], from: "23:00", to: "07:00" } },
    },
  },
  {
    name: "Creative work",
    text: "While Blender, Figma or Photoshop runs",
    presence: {
      template: {
        type: "playing",
        name: "with pixels",
        details: "Making something",
        state: "Not ready to show it yet",
        timestamps: { mode: "session" },
      },
      conditions: { processes: ["blender", "figma", "photoshop"], schedule: null },
    },
  },
];
