// The audit engine: turn parsed documents + an inferred (or configured) schema
// into findings. The signature checks (key typos, cross-file consistency) are
// frontward's differentiators.

import type { ParsedFrontMatter, ValueKind } from "./parse.js";
import type { InferredSchema } from "./infer.js";
import type { FrontwardConfig } from "./config.js";
import { closest, levenshtein } from "./levenshtein.js";

export type Severity = "error" | "warning" | "info";

export interface Finding {
  rule: string;
  severity: Severity;
  key?: string;
  message: string;
  line?: number;
}

export interface AuditedDoc {
  file: string;
  findings: Finding[];
}

const KIND_LABEL: Record<ValueKind, string> = {
  string: "text",
  number: "a number",
  bool: "a boolean",
  date: "a date",
  list: "a list",
  map: "a map",
  empty: "empty",
  unknown: "unknown",
};

function dateSeparators(schema: InferredSchema): Map<string, Set<string>> {
  // For each date field, collect the separators ("-" or "/") observed.
  const seps = new Map<string, Set<string>>();
  for (const s of schema.fields.values()) {
    if (s.dominantKind !== "date") continue;
    const set = new Set<string>();
    for (const raw of s.values) {
      const m = raw.replace(/^['"]|['"]$/g, "").match(/^\d{4}([-/])/);
      if (m) set.add(m[1]!);
    }
    if (set.size > 0) seps.set(s.key, set);
  }
  return seps;
}

export interface AuditOptions {
  schema: InferredSchema;
  config?: FrontwardConfig;
}

export function auditDocs(
  docs: { file: string; parsed: ParsedFrontMatter }[],
  opts: AuditOptions,
): AuditedDoc[] {
  const { schema, config } = opts;

  const configKeys = config?.fields ? Object.keys(config.fields) : [];
  const configRequired = new Set(config?.required ?? []);
  // "Common" keys = the legit vocabulary used for typo suggestions: keys that
  // recur (present in ≥2 files) or are declared in config. A misspelling that
  // appears in a single file is NOT common, so it can be flagged against these.
  const commonKeys = new Set<string>([...configKeys, ...configRequired]);
  for (const s of schema.fields.values()) if (s.present >= 2) commonKeys.add(s.key);
  // A key is "rare" (typo candidate) if it shows up in very few files.
  const rareThreshold = Math.max(1, Math.floor(schema.docCount * 0.1));
  // Keys we expect every doc to have.
  const requiredKeys = config?.required ?? schema.likelyRequired;
  const requiredFromConfig = !!config?.required;

  const seps = dateSeparators(schema);
  // The "canonical" separator per date field = the majority one.
  const canonicalSep = new Map<string, string>();
  for (const [key, set] of seps) {
    if (set.size > 1) canonicalSep.set(key, "-"); // mixed → recommend ISO "-"
  }

  const results: AuditedDoc[] = [];

  for (const { file, parsed } of docs) {
    const findings: Finding[] = [];

    if (parsed.error) {
      findings.push({ rule: "parse-error", severity: "error", message: parsed.error });
      results.push({ file, findings });
      continue;
    }

    const hasFm = parsed.format !== "none" && parsed.fields.size > 0;

    // Missing front-matter is only an issue when a schema explicitly requires it.
    if (!hasFm) {
      if (requiredFromConfig && requiredKeys.length > 0) {
        findings.push({
          rule: "missing-frontmatter",
          severity: "error",
          message: "no front-matter block, but the config requires fields",
        });
      }
      results.push({ file, findings });
      continue;
    }

    // Duplicate top-level keys.
    for (const key of parsed.duplicateKeys) {
      findings.push({
        rule: "duplicate-key",
        severity: "error",
        key,
        message: `duplicate key "${key}" — only the first value is used`,
      });
    }

    // Required / cross-file consistency.
    for (const key of requiredKeys) {
      if (!parsed.fields.has(key)) {
        if (requiredFromConfig) {
          findings.push({
            rule: "required-missing",
            severity: "error",
            key,
            message: `missing required key "${key}"`,
          });
        } else {
          const stat = schema.fields.get(key);
          const where = stat ? ` (present in ${stat.present}/${schema.docCount} files)` : "";
          findings.push({
            rule: "inconsistent-key",
            severity: "warning",
            key,
            message: `missing "${key}"${where}`,
          });
        }
      }
    }

    for (const [key, fv] of parsed.fields) {
      const rule = config?.fields?.[key];

      // Empty required value.
      if ((configRequired.has(key) || rule?.required) && fv.kind === "empty") {
        findings.push({
          rule: "empty-required",
          severity: "error",
          key,
          message: `required key "${key}" has an empty value`,
          line: fv.line,
        });
      }

      // Rare, unknown key close to a common one → likely a typo. Only on a
      // corpus large enough for "common" to mean something.
      const stat = schema.fields.get(key);
      const isRare = !stat || stat.present <= rareThreshold;
      if (schema.docCount >= 5 && !commonKeys.has(key) && !config?.allowUnknownKeys && isRare) {
        const suggestion = closest(key, commonKeys);
        // Skip singular/plural pairs (image vs images) — those are distinct,
        // legitimate keys, not a typo.
        const pluralPair =
          suggestion !== null &&
          (key.toLowerCase() + "s" === suggestion.toLowerCase() ||
            key.toLowerCase() === suggestion.toLowerCase() + "s");
        if (suggestion && !pluralPair) {
          findings.push({
            rule: "key-typo",
            severity: "warning",
            key,
            message: `unknown key "${key}" — did you mean "${suggestion}"?`,
            line: fv.line,
          });
        }
      }

      // Type mismatch.
      const expectedType = rule?.type ?? confidentKind(schema, key);
      if (
        expectedType &&
        fv.kind !== "empty" &&
        fv.kind !== expectedType &&
        // string is a permissive fallback; don't flag string-vs-date noise unless configured.
        !(expectedType === "string" && fv.kind === "date")
      ) {
        findings.push({
          rule: "type-mismatch",
          severity: "warning",
          key,
          message: `"${key}" is ${KIND_LABEL[fv.kind]}, expected ${KIND_LABEL[expectedType]}`,
          line: fv.line,
        });
      }

      // Enum checks. With a configured enum we enforce it exactly. Without one,
      // we only act in zero-config mode when the field forms a tight closed set
      // (a likely enum) AND the value is a rare 1-edit near-miss of a common
      // value — a conservative "probable typo" signal that avoids false
      // positives on legitimately new enum members.
      if (rule?.enum && fv.kind !== "empty") {
        const value = fv.raw.replace(/^['"]|['"]$/g, "");
        if (!rule.enum.includes(value)) {
          const near = nearMiss(value, rule.enum);
          findings.push({
            rule: near ? "enum-typo" : "enum-violation",
            severity: "warning",
            key,
            message: near
              ? `"${key}" = ${JSON.stringify(value)} looks like a typo of ${JSON.stringify(near)}`
              : `"${key}" = ${JSON.stringify(value)} is not one of the ${rule.enum.length} known values`,
            line: fv.line,
          });
        }
      } else if (!rule && fv.kind !== "empty") {
        const typo = inferredEnumTypo(schema, key, fv.raw);
        if (typo) {
          findings.push({
            rule: "enum-typo",
            severity: "warning",
            key,
            message: `"${key}" = ${JSON.stringify(typo.value)} looks like a typo of ${JSON.stringify(typo.suggestion)} (the value used in ${typo.dominantCount}/${typo.present} files)`,
            line: fv.line,
          });
        }
      }

      // Date separator inconsistency.
      if (fv.kind === "date" && canonicalSep.has(key)) {
        const m = fv.raw.replace(/^['"]|['"]$/g, "").match(/^\d{4}([-/])/);
        if (m && m[1] !== canonicalSep.get(key)) {
          findings.push({
            rule: "date-format",
            severity: "warning",
            key,
            message: `"${key}" uses "${m[1]}" separators; other files use "-". Pick one (ISO "-" recommended).`,
            line: fv.line,
          });
        }
      }
    }

    results.push({ file, findings });
  }

  return results;
}

/** A field's kind is "confident" only if it's consistent across many docs. */
function confidentKind(schema: InferredSchema, key: string): ValueKind | null {
  const s = schema.fields.get(key);
  if (!s || s.present < 3) return null;
  const nonEmpty = Object.entries(s.kinds).filter(([k]) => k !== "empty");
  const total = nonEmpty.reduce((n, [, c]) => n + c, 0);
  const top = nonEmpty.find(([k]) => k === s.dominantKind);
  if (!top || total === 0) return null;
  // Confident when the dominant kind is a strict majority of non-empty values.
  return top[1] * 2 > total ? s.dominantKind : null;
}

/** The closest candidate at exactly edit-distance 1 (case-insensitive), or null. */
function nearMiss(value: string, candidates: Iterable<string>): string | null {
  const lower = value.toLowerCase();
  for (const c of candidates) {
    if (c.toLowerCase() === lower) return null; // exact match (case aside)
    if (levenshtein(lower, c.toLowerCase()) === 1) return c;
  }
  return null;
}

/**
 * Zero-config "probable typo" in an enum-like field. We treat a field as a
 * likely closed enum only when its string values form a tight set: a small
 * number of distinct values dominating many documents. A value qualifies as a
 * typo when it is rare (a minority outlier) AND a 1-edit near-miss of a clearly
 * dominant value. Conservative on purpose — a brand-new, legitimate enum member
 * that isn't a 1-edit neighbour is never flagged.
 */
function inferredEnumTypo(
  schema: InferredSchema,
  key: string,
  raw: string,
): { value: string; suggestion: string; dominantCount: number; present: number } | null {
  const s = schema.fields.get(key);
  if (!s || s.valuesCapped || s.dominantKind !== "string") return null;
  // Need a corpus where repetition is meaningful and the set is small.
  if (s.present < 5) return null;
  const distinct = [...s.valueCounts.keys()];
  if (distinct.length < 2 || distinct.length > 6) return null;
  // Values must clearly repeat (few distinct vs many docs) to look like an enum.
  if (s.present < distinct.length * 2) return null;

  const value = raw.replace(/^['"]|['"]$/g, "");
  const count = s.valueCounts.get(value) ?? 0;
  // The outlier itself must be rare: a small minority of the corpus.
  if (count > Math.max(1, Math.floor(s.present * 0.15))) return null;

  // Candidate "dominant" values: clearly more common than the outlier and a
  // non-trivial share of the corpus. This is the closed set we trust.
  const dominant = distinct.filter(
    (v) => v !== value && (s.valueCounts.get(v) ?? 0) >= Math.max(2, count + 1) && (s.valueCounts.get(v) ?? 0) * 4 >= s.present,
  );
  if (dominant.length === 0) return null;

  const suggestion = nearMiss(value, dominant);
  if (!suggestion) return null;
  return { value, suggestion, dominantCount: s.valueCounts.get(suggestion) ?? 0, present: s.present };
}
