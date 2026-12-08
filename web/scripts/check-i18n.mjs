// Checks that every t("...") text has an English translation and that no
// Chinese text is left outside t(). Run with --keys to print the texts.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const cjk = /[\u4e00-\u9fff]/;
// data and catalogs: mock data, the catalogs themselves, place-name keywords
const skip = [/^src\/mock\//, /^src\/i18n\//, /^src\/components\/ui\/Flag\.tsx$/];

const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tsx?$/.test(e.name)) files.push(p.replaceAll(path.sep, "/"));
  }
};
walk("src");

const catalog = JSON.parse(fs.readFileSync("src/i18n/en-US.json", "utf8"));
const keys = new Map();
const problems = [];

for (const file of files) {
  if (skip.some((r) => r.test(file))) continue;
  const src = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const where = (n) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && (n.expression.text === "t" || n.expression.text === "tx")) {
      const a = n.arguments[0];
      if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) {
        if (!keys.has(a.text)) keys.set(a.text, where(a));
        n.arguments.slice(1).forEach(visit);
        return;
      }
    }
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isJsxText(n)) && cjk.test(n.text)) {
      problems.push(`${where(n)}: text outside t(): ${n.getText(sf).trim().slice(0, 60)}`);
    } else if (ts.isTemplateExpression(n) && [n.head, ...n.templateSpans.map((s) => s.literal)].some((x) => cjk.test(x.text))) {
      problems.push(`${where(n)}: template outside t(): ${n.getText(sf).slice(0, 60)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

if (process.argv.includes("--keys")) {
  console.log(JSON.stringify([...keys.keys()], null, 1));
  process.exit(0);
}
for (const [k, at] of keys) {
  if (!(k in catalog)) problems.push(`${at}: no English text for ${JSON.stringify(k)}`);
}
if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`${problems.length} i18n problem(s)`);
  process.exit(1);
}
console.log(`i18n check passed (${keys.size} texts)`);
