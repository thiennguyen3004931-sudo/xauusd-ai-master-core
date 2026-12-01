// Windows: dynamic import() of an absolute path like C:\...\dist\index.js fails with
// ERR_UNSUPPORTED_ESM_URL_SCHEME. Package modules must be imported through file:// URLs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageModuleUrl } from "./phase7c-replay-data.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

test("package modules are imported by file:// URL, never by a raw absolute path", () => {
  const url = packageModuleUrl("analysis-engine");
  assert.match(url, /^file:\/\//);
  assert.ok(fileURLToPath(url).endsWith(path.join("packages", "analysis-engine", "dist", "index.js")));
  const src = fs.readFileSync(path.join(here, "phase7c-replay-data.mjs"), "utf8");
  assert.doesNotMatch(src, /await import\(pkg\(/, "raw-path dynamic import breaks on Windows");
});
