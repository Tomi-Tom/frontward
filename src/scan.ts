// Recursively find Markdown files, skipping the usual noise.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Note: we deliberately do NOT ignore "public" — some projects keep source
// Markdown there, and silently skipping it would hide files.
const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".cache", "vendor", ".venv",
]);
const MD_RE = /\.(md|mdx|markdown)$/i;

export function findMarkdownFiles(root: string): string[] {
  const out: string[] = [];
  walk(root, out, 0);
  // Case-insensitive sort for stable, cross-platform report ordering.
  return out.sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
}

function walk(dir: string, out: string[], depth: number): void {
  if (depth > 20) return;
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (IGNORE_DIRS.has(e.name) || e.name.startsWith(".")) continue;
      walk(full, out, depth + 1);
    } else if (e.isFile() && !e.name.startsWith(".") && MD_RE.test(e.name)) {
      out.push(full);
    }
  }
}

/** True when the path is a single file rather than a directory. */
export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
