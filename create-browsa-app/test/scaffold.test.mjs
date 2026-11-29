import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Writable } from "node:stream";
import { listTemplates, scaffold } from "../src/scaffold.mjs";
import { run } from "../src/cli.mjs";

const EXPECTED = [
  "agent-task", "captcha", "fetch-markdown", "human-in-the-loop", "parallel-browsers",
  "persistent-login", "playwright-connect", "replay", "screenshot", "webpage-to-json",
];

function sink() {
  const chunks = [];
  const w = new Writable({ write(c, _e, cb) { chunks.push(String(c)); cb(); } });
  w.text = () => chunks.join("");
  return w;
}

test("every expected template exists", () => {
  assert.deepEqual(listTemplates().map((t) => t.name), EXPECTED);
});

for (const name of EXPECTED) {
  test(`scaffold ${name}`, () => {
    const root = mkdtempSync(join(tmpdir(), "cba-"));
    const out = join(root, "app");
    scaffold({ target: out, template: name });
    for (const f of ["index.mjs", "README.md", "package.json", ".env.example", ".gitignore"]) {
      assert.ok(existsSync(join(out, f)), `${f} missing`);
    }
    const pkg = JSON.parse(readFileSync(join(out, "package.json"), "utf8"));
    assert.ok(pkg.dependencies.browsa);
    assert.equal(readFileSync(join(out, ".env.example"), "utf8").trim(), "BROWSA_API_KEY=");
    assert.match(readFileSync(join(out, ".gitignore"), "utf8"), /^\.env$/m);
    const readme = readFileSync(join(out, "README.md"), "utf8");
    assert.ok(readme.split("\n").length < 25, "README too long");
    assert.equal(spawnSync(process.execPath, ["--check", join(out, "index.mjs")]).status, 0);
    assert.ok(!/chromium/i.test(readFileSync(join(out, "index.mjs"), "utf8").replace(/import \{ chromium \} from "playwright";|chromium\.connectOverCDP/g, "")));
  });
}

test("refuses a non-empty directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "cba-"));
  writeFileSync(join(dir, "keep.txt"), "x");
  assert.throws(() => scaffold({ target: dir, template: "screenshot" }), /not empty/);
  assert.deepEqual(readdirSync(dir), ["keep.txt"]);
});

test("--list prints all templates", async () => {
  const out = sink();
  const code = await run(["--list"], { stdout: out, stderr: sink() });
  assert.equal(code, 0);
  for (const n of EXPECTED) assert.ok(out.text().includes(n), n);
});

test("non-TTY without a template uses fetch-markdown and prints three steps", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "cba-"));
  const out = sink();
  const code = await run(["demo"], { stdout: out, stderr: sink(), stdin: { isTTY: false }, cwd });
  assert.equal(code, 0);
  assert.ok(existsSync(join(cwd, "demo", "index.mjs")));
  assert.match(out.text(), /1\. .*npm install/);
  assert.match(out.text(), /2\. /);
  assert.match(out.text(), /3\. npm start/);
});

test("unknown template fails", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "cba-"));
  const err = sink();
  const code = await run(["x", "--template", "nope"], { stdout: sink(), stderr: err, cwd });
  assert.equal(code, 1);
  assert.match(err.text(), /Unknown template/);
});
