import { createInterface } from "node:readline/promises";
import { relative, resolve } from "node:path";
import { DEFAULT_TEMPLATE, listTemplates, scaffold } from "./scaffold.mjs";

const HELP = `Usage: npx create-browsa-app [dir] [--template <name>] [--list]

Creates a small Browsa project you can run with node.

Options:
  -t, --template <name>   template to use (default: ${DEFAULT_TEMPLATE})
  -l, --list              list the templates
  -h, --help              show this help
`;

export function parseArgs(argv) {
  const opts = { dir: undefined, template: undefined, list: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list" || a === "-l") opts.list = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--template" || a === "-t") opts.template = argv[++i];
    else if (a.startsWith("--template=")) opts.template = a.slice("--template=".length);
    else if (a.startsWith("-")) throw new Error(`Unknown option ${a}`);
    else if (opts.dir === undefined) opts.dir = a;
    else throw new Error(`Unexpected argument ${a}`);
  }
  return opts;
}

/** Runs the CLI. Returns the exit code. */
export async function run(argv, { stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, cwd = process.cwd() } = {}) {
  const log = (s = "") => stdout.write(s + "\n");
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    stderr.write(`${e.message}\n\n${HELP}`);
    return 1;
  }
  if (opts.help) { stdout.write(HELP); return 0; }

  const templates = listTemplates();
  if (opts.list) {
    for (const t of templates) log(`${t.name.padEnd(20)}${t.description}`);
    return 0;
  }

  let template = opts.template;
  if (!template) {
    if (stdin.isTTY && stdout.isTTY) {
      templates.forEach((t, i) => log(`  ${String(i + 1).padStart(2)}. ${t.name.padEnd(20)}${t.description}`));
      const rl = createInterface({ input: stdin, output: stdout });
      const answer = (await rl.question(`Template (number or name) [${DEFAULT_TEMPLATE}]: `)).trim();
      rl.close();
      template = /^\d+$/.test(answer) ? templates[Number(answer) - 1]?.name : answer || DEFAULT_TEMPLATE;
      if (!template) { stderr.write("That number is not in the list.\n"); return 1; }
    } else {
      template = DEFAULT_TEMPLATE;
    }
  }

  const target = opts.dir ?? "browsa-app";
  let result;
  try {
    result = scaffold({ target: resolve(cwd, target), template });
  } catch (e) {
    stderr.write(`${e.message}\n`);
    return 1;
  }

  const shown = relative(cwd, result.dir) || ".";
  log(`Created ${shown} from the ${result.template} template.\n`);
  log("Next steps:");
  if (shown !== ".") log(`  1. cd ${shown} && npm install`);
  else log("  1. npm install");
  log("  2. cp .env.example .env, then put your key in .env (https://app.browsa.io/dashboard/keys)");
  log("  3. npm start");
  return 0;
}
