# frontward

**Audit your Markdown front-matter before your build breaks.**

`frontward` is a zero-config, framework-agnostic CLI that scans a folder of
`.md` / `.mdx` files, **infers the front-matter shape your content already
follows**, and flags the problems that quietly break static-site builds and SEO:

- 🔤 **Key typos** — `titel` → "did you mean `title`?", `decription` → `description`
- 🧩 **Cross-file inconsistency** — `date` is in 23/24 posts… and missing from one
- 🚫 **Missing required fields** — enforce a schema in CI when you want one
- 🔢 **Type / enum / date issues** — a string where every other post has a number;
  a `2026/01/05` date when the rest use `2026-01-05`
- 🏷️ **Value typos in enum-like fields** — when a field settles into a small,
  closed set (e.g. `status: draft | published`), a rare `status: publishd` is
  flagged as a probable typo of `published`. Zero-config, and conservative: a
  genuinely new value like `status: archived` is left alone
- ♻️ **Duplicate keys**, unterminated blocks, invalid front-matter

Works with **Astro, Hugo, Jekyll, Eleventy, Docusaurus, Obsidian** — anything with
YAML / TOML / JSON front-matter. Zero runtime dependencies.

![frontward auditing a content folder](../media/01-scan.png)

## Why frontward?

`gray-matter` and `remark-frontmatter` *parse* front-matter — they don't tell you
it's wrong. `remark-lint-frontmatter-schema` needs a remark/unified pipeline.
Astro's content collections validate with Zod — but only inside Astro, and only
when the build runs. **None of them are a standalone CLI that catches a key typo
or a field that's missing from one file out of fifty, with no setup.** That's
frontward.

The two things nothing else does:

- **Key-typo detection** — flags a rare, misspelled key against the vocabulary the
  rest of your content uses, and suggests the fix.
- **Cross-file consistency** — learns which keys are effectively universal and
  tells you exactly which files break the pattern (`present in 23/24 files`).
- **Value-typo detection in inferred enums** — when a field's values form a
  tight closed set, a rare 1-edit near-miss is flagged as a probable typo, with
  no config at all.

## Install & run

```sh
npx @tomi_tom/frontward content/      # audit a folder
npx @tomi_tom/frontward .             # audit the whole repo
npx @tomi_tom/frontward . --json      # machine-readable, for CI
```

Or add it: `npm i -D @tomi_tom/frontward`. Requires Node ≥ 18.

### Exit codes

`0` clean (or warnings only) · `1` at least one error (or any warning with
`--strict`) · `2` bad usage. Drop it into CI:

```yaml
- run: npx @tomi_tom/frontward content/ --strict
```

## Zero config — or exact config

Out of the box, frontward **infers** the expected schema from your corpus, so it's
useful immediately. To enforce an exact contract, add `.frontwardrc.json`:

```json
{
  "required": ["title", "date"],
  "fields": {
    "status": { "enum": ["draft", "published"] },
    "date": { "type": "date" }
  }
}
```

With a config, missing required keys become **errors** (build-blocking) and your
enums/types are enforced exactly.

## Free vs Pro

**Free (this build):** the full audit — multi-file scan, schema inference, key
typos, cross-file consistency, type/enum/date checks, terminal + JSON output, CI
exit codes, optional config. 100% local, zero telemetry.

**Pro (planned):** a ready-made GitHub Action, SARIF output for code-scanning,
auto-fix suggestions, and shared org rule-packs. See the report for pricing.

## License

MIT
