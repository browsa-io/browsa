import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { basename, join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const TEMPLATES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "templates");
export const DEFAULT_TEMPLATE = "fetch-markdown";
export const SDK_RANGE = "^0.21.0";

export function listTemplates(dir = TEMPLATES_DIR) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const meta = JSON.parse(readFileSync(join(dir, d.name, "template.json"), "utf8"));
      return { name: d.name, description: meta.description ?? "", dependencies: meta.dependencies ?? {} };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function packageName(target) {
  const n = basename(resolve(target)).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-._]+|[-._]+$/g, "");
  return n || "browsa-app";
}

/** Copy a template into `target`. Throws when the folder has files in it. */
export function scaffold({ target, template, dir = TEMPLATES_DIR }) {
  const tpl = listTemplates(dir).find((t) => t.name === template);
  if (!tpl) throw new Error(`Unknown template "${template}". Run with --list to see the choices.`);
  const out = resolve(target);
  if (existsSync(out) && readdirSync(out).length > 0) {
    throw new Error(`${out} is not empty. Pick a new folder or empty this one.`);
  }
  mkdirSync(out, { recursive: true });

  copyFileSync(join(dir, tpl.name, "index.mjs"), join(out, "index.mjs"));
  copyFileSync(join(dir, tpl.name, "README.md"), join(out, "README.md"));

  const pkg = {
    name: packageName(out),
    version: "0.1.0",
    private: true,
    type: "module",
    scripts: { start: "node --env-file=.env index.mjs" },
    dependencies: { browsa: SDK_RANGE, ...tpl.dependencies },
    engines: { node: ">=20.6" },
  };
  writeFileSync(join(out, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  writeFileSync(join(out, ".env.example"), "BROWSA_API_KEY=\n");
  writeFileSync(join(out, ".gitignore"), "node_modules/\n.env\n");
  return { dir: out, template: tpl.name };
}
