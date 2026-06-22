// Terminal and JSON rendering. Pure formatting.

import { color as c } from "./color.js";
import type { AuditReport } from "./index.js";
import type { Severity } from "./rules.js";

const SEV: Record<Severity, (s: string) => string> = {
  error: (s) => c.red(s),
  warning: (s) => c.yellow(s),
  info: (s) => c.cyan(s),
};
const ICON: Record<Severity, string> = { error: "✗", warning: "▲", info: "•" };

export function countSeverities(report: AuditReport): { errors: number; warnings: number; infos: number } {
  let errors = 0, warnings = 0, infos = 0;
  for (const d of report.docs) {
    for (const f of d.findings) {
      if (f.severity === "error") errors++;
      else if (f.severity === "warning") warnings++;
      else infos++;
    }
  }
  return { errors, warnings, infos };
}

export function renderTerminal(report: AuditReport): string {
  const out: string[] = [];
  const withFindings = report.docs.filter((d) => d.findings.length > 0);

  for (const d of withFindings) {
    out.push("");
    out.push(c.bold(c.magenta(d.file)));
    for (const f of d.findings) {
      const icon = SEV[f.severity](ICON[f.severity]);
      const loc = f.line ? c.gray(`:${f.line}`) : "";
      out.push(`  ${icon} ${SEV[f.severity](f.rule)}${loc} ${f.message}`);
    }
  }

  const { errors, warnings, infos } = countSeverities(report);
  out.push("");
  if (report.schema.docCount > 0 && report.schema.likelyRequired.length > 0 && !report.config) {
    out.push(
      c.gray(`Inferred expected keys: ${report.schema.likelyRequired.join(", ")}`),
    );
  }
  const parts = [
    c.bold(`${report.fileCount} file${report.fileCount === 1 ? "" : "s"}`),
    `${report.schema.docCount} with front-matter`,
    errors ? c.red(`${errors} error${errors === 1 ? "" : "s"}`) : c.green("0 errors"),
    warnings ? c.yellow(`${warnings} warning${warnings === 1 ? "" : "s"}`) : c.gray("0 warnings"),
  ];
  if (infos) parts.push(c.cyan(`${infos} info`));
  out.push(parts.join(c.gray(" · ")));
  return out.join("\n");
}

export function renderJson(report: AuditReport): string {
  const data = {
    root: report.root,
    fileCount: report.fileCount,
    docsWithFrontMatter: report.schema.docCount,
    inferredRequired: report.schema.likelyRequired,
    files: report.docs
      .filter((d) => d.findings.length > 0)
      .map((d) => ({ file: d.file, findings: d.findings })),
    summary: countSeverities(report),
  };
  return JSON.stringify(data, null, 2);
}
