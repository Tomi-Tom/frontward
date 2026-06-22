// Optional .frontwardrc.json — frontward works with zero config, but a schema
// lets teams enforce an exact contract.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ValueKind } from "./parse.js";

export interface FieldRule {
  type?: ValueKind;
  enum?: string[];
  required?: boolean;
}

export interface FrontwardConfig {
  /** Keys that every document must define. */
  required?: string[];
  /** Per-field rules. */
  fields?: Record<string, FieldRule>;
  /** Fraction of docs a key must appear in to be "likely required" (0–1). */
  requiredThreshold?: number;
  /** When true, unknown keys are never flagged as possible typos. */
  allowUnknownKeys?: boolean;
}

const NAMES = [".frontwardrc.json", "frontward.config.json"];

export function loadConfig(root: string): FrontwardConfig | undefined {
  const dirs = [...new Set([root, process.cwd()])];
  for (const dir of dirs) {
    for (const name of NAMES) {
      const path = join(dir, name);
      if (!existsSync(path)) continue;
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(path, "utf8"));
      } catch {
        // A broken config that's silently ignored is a CI footgun — say so.
        process.stderr.write(`Warning: ${name} is not valid JSON — config ignored.\n`);
        return undefined;
      }
      return validate(raw, name);
    }
  }
  return undefined;
}

function validate(raw: unknown, name: string): FrontwardConfig | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const cfg = raw as FrontwardConfig;
  if (cfg.required !== undefined && !Array.isArray(cfg.required)) {
    process.stderr.write(`Warning: ${name} "required" must be an array — ignoring it.\n`);
    delete cfg.required;
  }
  if (
    cfg.requiredThreshold !== undefined &&
    (typeof cfg.requiredThreshold !== "number" ||
      cfg.requiredThreshold < 0 ||
      cfg.requiredThreshold > 1)
  ) {
    process.stderr.write(`Warning: ${name} "requiredThreshold" must be in [0, 1] — ignoring it.\n`);
    delete cfg.requiredThreshold;
  }
  if (cfg.fields !== undefined && (typeof cfg.fields !== "object" || cfg.fields === null)) {
    delete cfg.fields;
  }
  return cfg;
}
