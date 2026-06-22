import { parseArgs } from "node:util";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { audit } from "./index.js";
import { renderTerminal, renderJson, countSeverities } from "./report.js";
import { color as c } from "./color.js";

const VERSION = "0.1.0";

const HELP = `
frontward — audit Markdown front-matter before your build breaks.

Scans a folder of .md/.mdx files, infers the expected front-matter shape, and
flags missing fields, key typos (titel → title), type/enum/date issues, and
cross-file inconsistency. Zero config, framework-agnostic (Astro, Hugo, Jekyll,
Eleventy, Obsidian, Docusaurus).

Usage
  frontward [path]        audit a folder (default: current directory)

Options
  --json          machine-readable JSON output
  --strict        exit non-zero on warnings too, not just errors
  --no-fail       always exit 0
  --version, --help

Config (optional)
  Drop a .frontwardrc.json to enforce an exact schema:
  { "required": ["title", "date"],
    "fields": { "status": { "enum": ["draft", "published"] },
                "date": { "type": "date" } } }

Examples
  frontward content/                 audit a content folder
  frontward . --json > fm.json       export findings for CI
  frontward src/posts --strict       fail the build on warnings too
`;

function main(argv: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: "boolean", default: false },
        strict: { type: "boolean", default: false },
        "no-fail": { type: "boolean", default: false },
        version: { type: "boolean", default: false },
        help: { type: "boolean", default: false },
      },
    });
  } catch (err) {
    process.stderr.write(c.red(`Error: ${(err as Error).message}\n`));
    return 2;
  }

  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`frontward ${VERSION}\n`);
    return 0;
  }

  const root = positionals[0] ?? ".";
  const report = audit(root);

  if (report.fileCount === 0 && !values.json) {
    process.stdout.write(c.gray(`No Markdown files found under "${root}".\n`));
    return 0;
  }

  process.stdout.write((values.json ? renderJson(report) : renderTerminal(report)) + "\n");

  if (values["no-fail"]) return 0;
  const { errors, warnings } = countSeverities(report);
  if (errors > 0) return 1;
  if (values.strict && warnings > 0) return 1;
  return 0;
}

const isMain = (() => {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  process.exit(main(process.argv.slice(2)));
}

export { main };
