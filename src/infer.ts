// Zero-config schema inference: learn the "expected" front-matter shape from the
// corpus itself, so frontward is useful with no config file at all.

import type { ParsedFrontMatter, ValueKind } from "./parse.js";

export interface FieldStats {
  key: string;
  /** How many documents (with front-matter) contain this key. */
  present: number;
  /** Dominant value kind across documents. */
  dominantKind: ValueKind;
  /** Count per kind. */
  kinds: Record<string, number>;
  /** Distinct raw scalar values (capped); used for enum inference. */
  values: Set<string>;
  /** Whether the value set blew past the enum cap (so not an enum). */
  valuesCapped: boolean;
  /** Occurrence count per normalized (unquoted) scalar value. */
  valueCounts: Map<string, number>;
}

export interface InferredSchema {
  /** Number of documents that had a parseable front-matter block. */
  docCount: number;
  fields: Map<string, FieldStats>;
  /** Keys present in at least `requiredThreshold` of documents. */
  likelyRequired: string[];
  /** All keys ever seen (typo-suggestion targets). */
  knownKeys: string[];
}

const ENUM_CAP = 12;

export function inferSchema(docs: ParsedFrontMatter[], requiredThreshold = 0.8): InferredSchema {
  const withFm = docs.filter((d) => d.format !== "none" && d.fields.size > 0);
  const fields = new Map<string, FieldStats>();

  for (const doc of withFm) {
    for (const [key, fv] of doc.fields) {
      let s = fields.get(key);
      if (!s) {
        s = { key, present: 0, dominantKind: fv.kind, kinds: {}, values: new Set(), valuesCapped: false, valueCounts: new Map() };
        fields.set(key, s);
      }
      s.present++;
      s.kinds[fv.kind] = (s.kinds[fv.kind] ?? 0) + 1;
      if (fv.kind === "string" || fv.kind === "date" || fv.kind === "number" || fv.kind === "bool") {
        if (s.values.size < ENUM_CAP) s.values.add(fv.raw);
        else s.valuesCapped = true;
        const norm = fv.raw.replace(/^['"]|['"]$/g, "");
        s.valueCounts.set(norm, (s.valueCounts.get(norm) ?? 0) + 1);
      }
    }
  }

  // Resolve dominant kind per field (ignore "empty" unless it's the only kind).
  for (const s of fields.values()) {
    let best: ValueKind = "unknown";
    let bestCount = -1;
    for (const [kind, count] of Object.entries(s.kinds)) {
      if (kind === "empty") continue;
      if (count > bestCount) {
        bestCount = count;
        best = kind as ValueKind;
      }
    }
    s.dominantKind = bestCount === -1 ? "empty" : best;
  }

  const docCount = withFm.length;
  const likelyRequired = [...fields.values()]
    .filter((s) => docCount > 0 && s.present / docCount >= requiredThreshold && s.present > 1)
    .map((s) => s.key);

  return {
    docCount,
    fields,
    likelyRequired,
    knownKeys: [...fields.keys()],
  };
}
