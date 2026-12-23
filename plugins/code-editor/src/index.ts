import { definePlugin } from "@xrpc/sdk";
import { type Editor, findEditor } from "./editors";
import { defaultImage, extensionOf, findLanguage } from "./languages";
import type { Opened } from "./titles";

interface Settings {
  hideFiles: boolean;
  hideProjects: boolean;
  hiddenProjects: string[];
  hiddenAction: "nothing" | "language";
  hiddenEditors: string[];
  keepMinutes: number;
  timer: "session" | "project" | "file";
}

interface Session {
  editor: Editor;
  opened: Opened;
  /** When an editor was last in front. */
  seenAt: number;
  startedAt: number;
  projectSince: number;
  fileSince: number;
}

const MINUTE = 60_000;
/** A longer gap between two updates means that the computer was asleep. */
const LONGEST_GAP = 5 * MINUTE;

let session: Session | null = null;

export function isHidden(opened: Opened, patterns: string[]): boolean {
  const names = [opened.project, ...opened.folders].map((name) => name.toLowerCase());
  return patterns.some((pattern) => {
    const text = pattern.trim().toLowerCase();
    if (!text) return false;
    const source = text.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
    return names.some((name) => new RegExp(`^${source}$`).test(name));
  });
}

function activityOf(file: string, language: string, project: string): string {
  if (file) return `Editing ${file}`;
  if (language) return `Writing ${language}`;
  return project ? "Browsing files" : "No file open";
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    const now = Date.now();
    const window = await ctx.window.active();
    const editor = window && findEditor(window.process, window.title, ctx.app.platform);
    const inFront = Boolean(editor && !settings.hiddenEditors.includes(editor.id));

    if (window && editor && inFront) {
      const gap = Math.max(LONGEST_GAP, settings.keepMinutes * MINUTE);
      const before = session && now - session.seenAt <= gap ? session : null;
      const sameEditor = before?.editor.id === editor.id;
      const opened = editor.parse(window.title) ??
        (sameEditor ? before?.opened : null) ?? { file: "", project: "", folders: [] };
      const sameProject = sameEditor && before?.opened.project === opened.project;
      const sameFile = sameProject && before?.opened.file === opened.file;
      session = {
        editor,
        opened,
        seenAt: now,
        startedAt: before?.startedAt ?? now,
        projectSince: (sameProject && before?.projectSince) || now,
        fileSince: (sameFile && before?.fileSince) || now,
      };
    } else if (session) {
      const kept = now - session.seenAt < settings.keepMinutes * MINUTE;
      const running = kept ? await ctx.processes.running() : [];
      if (!session.editor.processes.some((name) => running.includes(name))) session = null;
    }
    if (!session || settings.hiddenEditors.includes(session.editor.id)) return null;

    const { opened } = session;
    const hidden = isHidden(opened, settings.hiddenProjects);
    if (hidden && settings.hiddenAction !== "language") return null;
    const file = hidden || settings.hideFiles ? "" : opened.file;
    const project = hidden || settings.hideProjects ? "" : opened.project;
    const language = findLanguage(opened.file);
    return {
      variables: {
        activity: activityOf(file, language?.name ?? "", opened.project),
        editor: session.editor.name,
        file,
        fileName: file.replace(/(?<=.)\.[^.]+$/, ""),
        extension: extensionOf(opened.file),
        project,
        language: language?.name,
        languageImage: language?.image ?? defaultImage,
        away: !inFront,
        startedAt: {
          session: session.startedAt,
          project: session.projectSince,
          file: session.fileSince,
        }[settings.timer],
      },
    };
  },
  deactivate() {
    session = null;
  },
});
