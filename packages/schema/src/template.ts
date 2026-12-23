/**
 * The template language of presence fields. crates/xrpc-core/src/template.rs is
 * the same language in Rust; both run the cases in testdata/template.json.
 */
export type Value = string | number | boolean | null | undefined;
export type Variables = Record<string, Value>;

export interface FilterCall {
  name: string;
  args: string[];
}

export type TemplateNode =
  | { kind: "text"; text: string }
  | { kind: "variable"; name: string; filters: FilterCall[]; start: number; end: number }
  | { kind: "optional"; nodes: TemplateNode[]; start: number; end: number };

export interface TemplateIssue {
  message: string;
  start: number;
  end: number;
}

export interface ParsedTemplate {
  nodes: TemplateNode[];
  issues: TemplateIssue[];
}

const namePattern = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)*$/;

export const filterDocs: Record<string, { args: number; hint: string }> = {
  upper: { args: 0, hint: "UPPERCASE" },
  lower: { args: 0, hint: "lowercase" },
  capitalize: { args: 0, hint: "First letter in uppercase" },
  trim: { args: 0, hint: "Remove spaces at both ends" },
  truncate: { args: 1, hint: "Shorten to a number of characters" },
  default: { args: 1, hint: "Text to use when there is no value" },
  // biome-ignore lint/suspicious/noThenProperty: a filter name of the template language
  then: { args: 2, hint: "One text when there is a value, another when there is none" },
  replace: { args: 2, hint: "Replace one text with another" },
  round: { args: 1, hint: "Round to a number of decimals" },
  number: { args: 0, hint: "Group thousands" },
  duration: { args: 0, hint: "Milliseconds as 3:05" },
  bytes: { args: 0, hint: "Bytes as 1.5 GB" },
  urlencode: { args: 0, hint: "Escape for use in a link" },
};

/** Splits on a separator that is not escaped, then removes the escapes. */
function splitEscaped(input: string, separator: string): string[] {
  const parts = [""];
  for (let i = 0; i < input.length; i++) {
    const char = input[i] as string;
    if (char === "\\" && i + 1 < input.length) {
      parts[parts.length - 1] += char + input[++i];
    } else if (char === separator) {
      parts.push("");
    } else {
      parts[parts.length - 1] += char;
    }
  }
  return parts;
}

const removeEscapes = (input: string) => input.replace(/\\(.)/gsu, "$1");

function parseVariable(
  body: string,
  start: number,
  end: number,
  issues: TemplateIssue[],
): TemplateNode | null {
  const [rawName = "", ...rawFilters] = splitEscaped(body, "|");
  const name = rawName.trim();
  if (!namePattern.test(name)) {
    issues.push({ message: `"${name}" is not a variable name`, start, end });
    return null;
  }
  const filters = rawFilters.map((raw) => {
    const [filter = "", ...args] = splitEscaped(raw, ":").map(removeEscapes);
    const call = { name: filter.trim(), args };
    const doc = Object.hasOwn(filterDocs, call.name) ? filterDocs[call.name] : undefined;
    if (!doc) issues.push({ message: `Unknown filter "${call.name}"`, start, end });
    return call;
  });
  return { kind: "variable", name, filters, start, end };
}

export function parseTemplate(source: string): ParsedTemplate {
  const issues: TemplateIssue[] = [];
  const root: TemplateNode[] = [];
  let nodes = root;
  let optionalStart = -1;
  let text = "";
  const flush = () => {
    if (text) nodes.push({ kind: "text", text });
    text = "";
  };
  let i = 0;
  while (i < source.length) {
    const char = source[i] as string;
    if (char === "\\" && i + 1 < source.length) {
      text += source[i + 1];
      i += 2;
    } else if (char === "{") {
      let end = i + 1;
      while (end < source.length && source[end] !== "}") end += source[end] === "\\" ? 2 : 1;
      if (end >= source.length) {
        issues.push({ message: 'Missing "}"', start: i, end: source.length });
        text += source.slice(i);
        break;
      }
      const node = parseVariable(source.slice(i + 1, end), i, end + 1, issues);
      if (node) {
        flush();
        nodes.push(node);
      } else {
        text += source.slice(i, end + 1);
      }
      i = end + 1;
    } else if (source.startsWith("[[", i) && optionalStart < 0) {
      flush();
      optionalStart = i;
      nodes = [];
      i += 2;
    } else if (source.startsWith("]]", i) && optionalStart >= 0) {
      flush();
      root.push({ kind: "optional", nodes, start: optionalStart, end: i + 2 });
      nodes = root;
      optionalStart = -1;
      i += 2;
    } else {
      text += char;
      i++;
    }
  }
  flush();
  if (optionalStart >= 0) {
    issues.push({ message: 'Missing "]]"', start: optionalStart, end: source.length });
    root.push({ kind: "text", text: "[[" }, ...nodes);
  }
  return { nodes: root, issues };
}

function stringify(value: Value): string {
  if (value === null || value === undefined || value === false) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  return String(value);
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function toNumber(value: string): number | null {
  if (!/^-?\d+(\.\d+)?$/.test(value.trim())) return null;
  return Number(value);
}

function applyFilter(value: string, { name, args }: FilterCall): string {
  const number = toNumber(value);
  switch (name) {
    case "upper":
      return value.toUpperCase();
    case "lower":
      return value.toLowerCase();
    case "capitalize": {
      const [first = "", ...rest] = [...value];
      return first.toUpperCase() + rest.join("");
    }
    case "trim":
      return value.trim();
    case "truncate": {
      const limit = Number.parseInt(args[0] ?? "", 10);
      const chars = [...value];
      if (!(limit > 0) || chars.length <= limit) return value;
      return `${chars
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`;
    }
    case "default":
      return value || (args[0] ?? "");
    case "then":
      return (value ? args[0] : args[1]) ?? "";
    case "replace":
      return args[0] ? value.replaceAll(args[0], () => args[1] ?? "") : value;
    case "round": {
      if (number === null) return value;
      const decimals = Math.min(6, Math.max(0, Number.parseInt(args[0] ?? "0", 10) || 0));
      const factor = 10 ** decimals;
      const rounded = (Math.sign(number) * Math.round(Math.abs(number) * factor)) / factor;
      return (rounded === 0 ? 0 : rounded).toFixed(decimals);
    }
    case "number": {
      if (number === null) return value;
      const [whole = "", fraction] = value.trim().replace("-", "").split(".");
      return `${number < 0 ? "-" : ""}${group(whole)}${fraction ? `.${fraction}` : ""}`;
    }
    case "duration": {
      if (number === null) return value;
      const total = Math.floor(Math.max(0, number) / 1000);
      const pad = (n: number) => String(n).padStart(2, "0");
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor((total % 3600) / 60);
      const seconds = pad(total % 60);
      return hours ? `${hours}:${pad(minutes)}:${seconds}` : `${minutes}:${seconds}`;
    }
    case "bytes": {
      if (number === null) return value;
      const units = ["B", "KB", "MB", "GB", "TB", "PB"];
      let amount = Math.max(0, number);
      let unit = 0;
      while (amount >= 1024 && unit < units.length - 1) {
        amount /= 1024;
        unit++;
      }
      const tenths = Math.round(amount * 10) / 10;
      return `${unit === 0 ? Math.round(amount) : tenths} ${units[unit]}`;
    }
    case "urlencode":
      return encodeURIComponent(value.toWellFormed()).replace(
        /[!'()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
      );
    default:
      return value;
  }
}

function renderNodes(nodes: TemplateNode[], variables: Variables): { text: string; full: boolean } {
  let text = "";
  let full = true;
  for (const node of nodes) {
    if (node.kind === "text") {
      text += node.text;
    } else if (node.kind === "variable") {
      const raw = Object.hasOwn(variables, node.name) ? variables[node.name] : undefined;
      const value = node.filters.reduce(applyFilter, stringify(raw));
      if (!value) full = false;
      text += value;
    } else {
      const inner = renderNodes(node.nodes, variables);
      if (inner.full) text += inner.text;
    }
  }
  return { text, full };
}

export function renderTemplate(source: string, variables: Variables): string {
  return renderNodes(parseTemplate(source).nodes, variables).text.trim();
}

/** Names of all variables a template uses, in order of appearance. */
export function templateVariables(source: string): string[] {
  const names = new Set<string>();
  const visit = (nodes: TemplateNode[]) => {
    for (const node of nodes) {
      if (node.kind === "variable") names.add(node.name);
      if (node.kind === "optional") visit(node.nodes);
    }
  };
  visit(parseTemplate(source).nodes);
  return [...names];
}
