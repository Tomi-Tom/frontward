// Public API for frontward.

import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { parseFrontMatter, type ParsedFrontMatter } from "./parse.js";
import { inferSchema, type InferredSchema } from "./infer.js";
import { auditDocs, type AuditedDoc } from "./rules.js";
import { findMarkdownFiles, isFile } from "./scan.js";
import { loadConfig, type FrontwardConfig } from "./config.js";

export { parseFrontMatter } from "./parse.js";
export { inferSchema } from "./infer.js";
export { auditDocs } from "./rules.js";
export { findMarkdownFiles } from "./scan.js";
export { loadConfig } from "./config.js";
export type { ParsedFrontMatter, FieldValue, ValueKind, Format } from "./parse.js";
export type { InferredSchema, FieldStats } from "./infer.js";
export type { Finding, Severity, AuditedDoc } from "./rules.js";
export type { FrontwardConfig, FieldRule } from "./config.js";

export interface AuditReport {
  root: string;
  schema: InferredSchema;
  config?: FrontwardConfig;
  docs: AuditedDoc[];
  fileCount: number;
}

/** End-to-end: discover files, parse, infer/load schema, and audit. */
export function audit(root: string, config?: FrontwardConfig): AuditReport {
  const files = isFile(root) ? [root] : findMarkdownFiles(root);
  const cfg = config ?? loadConfig(root);

  const parsedDocs: { file: string; parsed: ParsedFrontMatter }[] = files.map((file) => {
    let parsed: ParsedFrontMatter;
    try {
      parsed = parseFrontMatter(readFileSync(file, "utf8"));
    } catch (err) {
      parsed = {
        format: "none",
        fields: new Map(),
        duplicateKeys: [],
        error: `could not read file: ${(err as Error).message}`,
      };
    }
    return { file: relative(process.cwd(), file) || file, parsed };
  });

  const schema = inferSchema(
    parsedDocs.map((d) => d.parsed),
    cfg?.requiredThreshold,
  );
  const docs = auditDocs(parsedDocs, { schema, config: cfg });

  return { root, schema, config: cfg, docs, fileCount: files.length };
}
