import { describe, it, expect } from "vitest";
import { parseFrontMatter } from "../src/parse.js";
import { inferSchema } from "../src/infer.js";
import { auditDocs } from "../src/rules.js";
import type { FrontwardConfig } from "../src/config.js";

function post(fm: string): string {
  return `---\n${fm}\n---\nbody\n`;
}

function run(files: Record<string, string>, config?: FrontwardConfig) {
  const docs = Object.entries(files).map(([file, content]) => ({
    file,
    parsed: parseFrontMatter(content),
  }));
  const schema = inferSchema(docs.map((d) => d.parsed), config?.requiredThreshold);
  return auditDocs(docs, { schema, config });
}

const rulesOf = (res: ReturnType<typeof run>, file: string) =>
  res.find((r) => r.file === file)!.findings.map((f) => f.rule);

describe("inter-file consistency (zero-config)", () => {
  it("flags a key missing from one file when most files have it", () => {
    const res = run({
      "a.md": post("title: A\ndate: 2021-01-01"),
      "b.md": post("title: B\ndate: 2021-01-02"),
      "c.md": post("title: C\ndate: 2021-01-03"),
      "d.md": post("title: D\ndate: 2021-01-04"),
      "e.md": post("title: E"), // missing date
    });
    expect(rulesOf(res, "e.md")).toContain("inconsistent-key");
    expect(rulesOf(res, "a.md")).not.toContain("inconsistent-key");
  });
});

describe("key typo detection", () => {
  it("suggests the right key for a misspelling", () => {
    const res = run({
      "a.md": post("title: A\ndate: 2021-01-01"),
      "b.md": post("title: B\ndate: 2021-01-02"),
      "c.md": post("title: C\ndate: 2021-01-03"),
      "e.md": post("title: E\ndate: 2021-01-05"),
      "d.md": post("titel: D\ndate: 2021-01-04"), // typo
    });
    const f = res.find((r) => r.file === "d.md")!.findings.find((x) => x.rule === "key-typo");
    expect(f).toBeTruthy();
    expect(f!.message).toContain('"title"');
  });

  it("does NOT flag a legitimate singular/plural key as a typo", () => {
    const res = run({
      "a.md": post("tag: a\ntags: [x]"),
      "b.md": post("tag: b\ntags: [y]"),
      "c.md": post("tag: c\ntags: [z]"),
      "d.md": post("tag: d\ntags: [w]"),
      "e.md": post("tags: [q]"), // only 'tags' here; 'tag' is its own key
    });
    const typos = res.flatMap((r) => r.findings).filter((f) => f.rule === "key-typo");
    expect(typos).toHaveLength(0);
  });
});

describe("enum typo detection (zero-config)", () => {
  it("flags a 1-edit near-miss of a dominant enum value as a probable typo", () => {
    const res = run({
      "a.md": post("title: A\nstatus: published"),
      "b.md": post("title: B\nstatus: published"),
      "c.md": post("title: C\nstatus: draft"),
      "d.md": post("title: D\nstatus: published"),
      "e.md": post("title: E\nstatus: draft"),
      "f.md": post("title: F\nstatus: publishd"), // typo of "published"
    });
    const f = res
      .find((r) => r.file === "f.md")!
      .findings.find((x) => x.rule === "enum-typo");
    expect(f).toBeTruthy();
    expect(f!.message).toContain('"published"');
    expect(f!.severity).toBe("warning");
  });

  it("does NOT flag a legitimate new enum value that is not a near-miss", () => {
    const res = run({
      "a.md": post("title: A\nstatus: published"),
      "b.md": post("title: B\nstatus: published"),
      "c.md": post("title: C\nstatus: draft"),
      "d.md": post("title: D\nstatus: published"),
      "e.md": post("title: E\nstatus: draft"),
      "f.md": post("title: F\nstatus: archived"), // new value, far from the set
    });
    const typos = res.flatMap((r) => r.findings).filter((f) => f.rule === "enum-typo");
    expect(typos).toHaveLength(0);
  });

  it("does NOT flag when there is no dominant value (free-form field)", () => {
    const res = run({
      "a.md": post("title: A\nslug: alpha"),
      "b.md": post("title: B\nslug: beta"),
      "c.md": post("title: C\nslug: gamma"),
      "d.md": post("title: D\nslug: delta"),
      "e.md": post("title: E\nslug: epsilon"),
      "f.md": post("title: F\nslug: alpha2"), // 1 edit from "alpha" but no dominant value
    });
    const typos = res.flatMap((r) => r.findings).filter((f) => f.rule === "enum-typo");
    expect(typos).toHaveLength(0);
  });
});

describe("type mismatch", () => {
  it("flags a value whose kind differs from the consistent corpus kind", () => {
    const res = run({
      "a.md": post("title: A\nweight: 1"),
      "b.md": post("title: B\nweight: 2"),
      "c.md": post("title: C\nweight: 3"),
      "d.md": post("title: D\nweight: heavy"), // string where number expected
    });
    expect(rulesOf(res, "d.md")).toContain("type-mismatch");
  });
});

describe("date format consistency", () => {
  it("flags a slash date when the corpus uses dashes", () => {
    const res = run({
      "a.md": post("date: 2021-01-01"),
      "b.md": post("date: 2021-02-01"),
      "c.md": post("date: 2021-03-01"),
      "d.md": post("date: 2021/04/01"),
    });
    expect(rulesOf(res, "d.md")).toContain("date-format");
  });
});

describe("config-driven rules", () => {
  it("enforces required keys as errors and enums", () => {
    const config: FrontwardConfig = {
      required: ["title", "status"],
      fields: { status: { enum: ["draft", "published"] } },
    };
    const res = run(
      {
        "a.md": post("title: A\nstatus: published"),
        "b.md": post("title: B"), // missing status
        "c.md": post("title: C\nstatus: wip"), // bad enum
      },
      config,
    );
    expect(rulesOf(res, "b.md")).toContain("required-missing");
    expect(rulesOf(res, "c.md")).toContain("enum-violation");
  });

  it("errors on missing front-matter when config requires fields", () => {
    const res = run({ "a.md": "# no front matter\n" }, { required: ["title"] });
    expect(rulesOf(res, "a.md")).toContain("missing-frontmatter");
  });
});

describe("duplicate keys and parse errors", () => {
  it("flags duplicate keys", () => {
    const res = run({ "a.md": post("title: A\ntitle: B") });
    expect(rulesOf(res, "a.md")).toContain("duplicate-key");
  });

  it("flags an unterminated block as a parse error", () => {
    const res = run({ "a.md": "---\ntitle: x\nno close" });
    expect(rulesOf(res, "a.md")).toContain("parse-error");
  });
});

describe("clean corpus", () => {
  it("produces no findings when everything is consistent", () => {
    const res = run({
      "a.md": post("title: A\ndate: 2021-01-01"),
      "b.md": post("title: B\ndate: 2021-01-02"),
      "c.md": post("title: C\ndate: 2021-01-03"),
    });
    expect(res.every((r) => r.findings.length === 0)).toBe(true);
  });
});
