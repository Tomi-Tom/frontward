// Minimal, dependency-free front-matter extraction. We deliberately parse only
// what an audit needs reliably: the set of TOP-LEVEL keys and a best-effort
// "kind" for each scalar value. Top-level keys drive the unique checks (typos,
// cross-file consistency, required fields) and are extracted robustly; nested
// or complex values are summarized rather than fully decoded.

export type ValueKind =
  | "string"
  | "number"
  | "bool"
  | "date"
  | "list"
  | "map"
  | "empty"
  | "unknown";

export interface FieldValue {
  kind: ValueKind;
  /** Raw text of the value as written (for scalars). */
  raw: string;
  /** 1-based line within the file. */
  line: number;
}

export type Format = "yaml" | "toml" | "json" | "none";

export interface ParsedFrontMatter {
  format: Format;
  /** Top-level keys in document order. */
  fields: Map<string, FieldValue>;
  /** Keys that appeared more than once at the top level. */
  duplicateKeys: string[];
  /** Set when the front-matter block exists but could not be parsed. */
  error?: string;
}

const DATE_RE = /^\d{4}([-/])\d{2}\1\d{2}([ T]\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/;

function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

export function classifyValue(raw: string): ValueKind {
  const v = raw.trim();
  if (v === "" || v === "~" || v.toLowerCase() === "null") return "empty";
  if (v === "|" || v === ">" || v === "|-" || v === ">-") return "string"; // block scalar
  if (v.startsWith("[")) return "list";
  if (v.startsWith("{")) return "map";
  const lower = v.toLowerCase();
  if (lower === "true" || lower === "false") return "bool";
  if (/^-?\d+(\.\d+)?$/.test(v)) return "number";
  const inner = unquote(v);
  if (DATE_RE.test(inner)) return "date";
  return "string";
}

function parseYamlBlock(lines: string[], startLine: number): {
  fields: Map<string, FieldValue>;
  duplicateKeys: string[];
} {
  const fields = new Map<string, FieldValue>();
  const seen = new Set<string>();
  const duplicateKeys: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    // Only consider indent-0 lines; nested/list/continuation lines belong to a
    // parent key and are not top-level.
    if (/^\s/.test(line)) continue;
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;

    // Support bare and quoted top-level keys.
    const m = line.match(/^(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_][\w.-]*))\s*:\s?(.*)$/);
    if (!m) continue;
    const key = (m[1] ?? m[2] ?? m[3])!;
    let rawValue = m[4]!;
    const trimmedVal = rawValue.trim();
    // Strip trailing inline comments for unquoted scalars only — never for
    // quoted strings, lists or maps (a "#" there can be real content).
    if (!/^['"[{]/.test(trimmedVal)) {
      const hash = rawValue.indexOf(" #");
      if (hash !== -1) rawValue = rawValue.slice(0, hash);
    }
    rawValue = rawValue.trim();

    let kind = classifyValue(rawValue);
    // An empty inline value may be followed by an indented list or map.
    if (kind === "empty") {
      const next = lines[i + 1];
      if (next && /^\s+-\s/.test(next)) kind = "list";
      else if (next && /^\s+\S/.test(next)) kind = "map";
    }

    if (seen.has(key)) {
      if (!duplicateKeys.includes(key)) duplicateKeys.push(key);
    }
    seen.add(key);
    if (!fields.has(key)) {
      fields.set(key, { kind, raw: rawValue, line: startLine + i });
    }
  }

  return { fields, duplicateKeys };
}

function parseTomlBlock(lines: string[], startLine: number): {
  fields: Map<string, FieldValue>;
  duplicateKeys: string[];
} {
  const fields = new Map<string, FieldValue>();
  const seen = new Set<string>();
  const duplicateKeys: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("[")) continue;
    const m = trimmed.match(/^([A-Za-z0-9_][\w.-]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1]!;
    const raw = m[2]!.trim();
    if (seen.has(key) && !duplicateKeys.includes(key)) duplicateKeys.push(key);
    seen.add(key);
    if (!fields.has(key)) fields.set(key, { kind: classifyValue(raw), raw, line: startLine + i });
  }
  return { fields, duplicateKeys };
}

/** Extract and parse the front-matter block of a Markdown document. */
export function parseFrontMatter(content: string): ParsedFrontMatter {
  // Strip a leading UTF-8 BOM so a fence on line 1 is still recognized.
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  const first = lines[0] ?? "";

  // YAML: --- ... ---   TOML: +++ ... +++
  const fence = first === "---" ? "---" : first === "+++" ? "+++" : null;
  if (fence) {
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] === fence) {
        end = i;
        break;
      }
    }
    if (end === -1) {
      return { format: "none", fields: new Map(), duplicateKeys: [], error: "unterminated front-matter block" };
    }
    const block = lines.slice(1, end);
    if (fence === "---") {
      const { fields, duplicateKeys } = parseYamlBlock(block, 2);
      return { format: "yaml", fields, duplicateKeys };
    }
    const { fields, duplicateKeys } = parseTomlBlock(block, 2);
    return { format: "toml", fields, duplicateKeys };
  }

  // JSON front-matter (rare): leading { ... }
  if (first.trim().startsWith("{")) {
    // Find the matching closing brace by brace counting.
    let depth = 0;
    let end = -1;
    let started = false;
    for (let i = 0; i < content.length; i++) {
      const ch = content[i];
      if (ch === "{") { depth++; started = true; }
      else if (ch === "}") { depth--; if (started && depth === 0) { end = i; break; } }
    }
    if (end !== -1) {
      const jsonText = content.slice(0, end + 1);
      try {
        const obj = JSON.parse(jsonText) as Record<string, unknown>;
        const fields = new Map<string, FieldValue>();
        for (const [k, v] of Object.entries(obj)) {
          fields.set(k, { kind: jsonKind(v), raw: JSON.stringify(v), line: 1 });
        }
        return { format: "json", fields, duplicateKeys: [] };
      } catch {
        return { format: "none", fields: new Map(), duplicateKeys: [], error: "invalid JSON front-matter" };
      }
    }
  }

  return { format: "none", fields: new Map(), duplicateKeys: [] };
}

function jsonKind(v: unknown): ValueKind {
  if (v === null) return "empty";
  if (Array.isArray(v)) return "list";
  if (typeof v === "boolean") return "bool";
  if (typeof v === "number") return "number";
  if (typeof v === "object") return "map";
  if (typeof v === "string") return DATE_RE.test(v) ? "date" : "string";
  return "unknown";
}
