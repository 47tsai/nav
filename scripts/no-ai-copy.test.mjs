// Guard against AI-attribution / explanatory filler copy in visible UI.
// Functional AI names are NOT banned: the AI category, product
// descriptions (e.g. ChatGPT「AI 助手」) and search keywords are real
// navigation data, so those files are allowlisted with reasons below.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const FORBIDDEN = /AI\s*生成|AI\s*產生|由\s*AI|AI\s*助手|AI\s*製作|人工智慧/g;

// Allowlisted because the AI wording there is functional data, not copy
// crediting/explaining this site:
// - data/**: category names, product descriptions, search terms
// - js/data/metadata.js: search-keyword mapping （人工智慧/助手/生成）
// - bookmarks/bookmarks.js: bookmark product descriptions (ChatGPT「AI 助手」)
const ALLOWLIST = [/^data\//, /^js\/data\//, /^bookmarks\/bookmarks\.js$/];
// Vendored design system, pinned from chi-system; not site copy.
const SKIP_DIRS = new Set(["chi-system", ".git", "node_modules"]);

function visibleFiles(dir = ROOT) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const rel = relative(ROOT, path);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...visibleFiles(path));
    } else if (/\.(html|js)$/.test(entry.name) && !ALLOWLIST.some((re) => re.test(rel))) {
      out.push(path);
    }
  }
  return out;
}

test("no AI-attribution copy in visible pages", () => {
  const offenders = [];
  for (const path of visibleFiles()) {
    const text = readFileSync(path, "utf8");
    for (const match of text.matchAll(FORBIDDEN)) {
      offenders.push(`${relative(ROOT, path)}: ${match[0]}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("removed explanatory subtitles stay removed", () => {
  const gone = [
    ["bookmarks/index.html", "平常最常用的網站，集中放在這裡"],
    ["admin/index.html", "管理網站資料、分類與內容更新"],
    ["admin/index.html", "檢視目前 NAV 的網站資料"],
    ["admin/index.html", "目前資料集中的連結"],
  ];
  for (const [file, phrase] of gone) {
    assert.ok(!readFileSync(join(ROOT, file), "utf8").includes(phrase), `${file}: ${phrase}`);
  }
});
