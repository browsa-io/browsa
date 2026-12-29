// Tool annotations (MCP `annotations`): what a client may assume about a tool
// before it asks the person. One row per tool, in one place, so a new tool
// cannot ship without one (a test compares this table with the tool lists).
//
//   readOnlyHint     the tool changes nothing and spends nothing
//   destructiveHint  the tool can change or remove something that is not undone
//                    by calling it again: an action on a website, a stopped
//                    browser, a deleted webhook
//   idempotentHint   calling it again with the same arguments changes nothing more
//   openWorldHint    false for the tools that run inside this process only
//
// The hints are stated conservatively: a tool that acts on a page (act, flow,
// run_task, run_robot, run_recipe) is marked destructive because the page decides what a
// click does.

export interface ToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

const read = (title: string, extra: Partial<ToolAnnotations> = {}): ToolAnnotations =>
  ({ title, readOnlyHint: true, destructiveHint: false, ...extra });
const write = (title: string, extra: Partial<ToolAnnotations> = {}): ToolAnnotations =>
  ({ title, readOnlyHint: false, destructiveHint: false, ...extra });
const destructive = (title: string, extra: Partial<ToolAnnotations> = {}): ToolAnnotations =>
  ({ title, readOnlyHint: false, destructiveHint: true, ...extra });

export const ANNOTATIONS: Record<string, ToolAnnotations> = {
  // core
  open: write("Open a browser"),
  observe: read("Read the page as text"),
  act: destructive("Act on the page"),
  read: read("Read a container"),
  screenshot: read("Take a screenshot"),
  secrets: read("List saved secrets"),
  handoff: write("Hand over to a person"),
  flow: destructive("Record or replay a flow"),
  close: destructive("Close the browser", { idempotentHint: true }),
  fetch_page: write("Read a page without a browser", { idempotentHint: true }),
  // tasks
  run_task: destructive("Run an agent task"),
  get_job: read("Get a job"),
  cancel_job: destructive("Cancel a job", { idempotentHint: true }),
  respond_to_job: write("Answer a job's question"),
  list_job_files: read("List a job's files"),
  // robots
  list_robots: read("List robots"),
  run_robot: destructive("Run a robot"),
  get_robot_run: read("Get a robot run"),
  robot_sign_in: write("Open a robot's profile to sign in"),
  resume_robot: destructive("Resume a robot"),
  // recipes
  list_recipes: read("List recipes"),
  run_recipe: destructive("Run a recipe"),
  get_recipe_run: read("Get a recipe run"),
  activate_recipe: write("Activate a recorded recipe"),
  // schedules
  create_schedule: write("Create a schedule"),
  list_schedules: read("List schedules"),
  update_schedule: write("Update a schedule", { idempotentHint: true }),
  // webhooks
  list_webhooks: read("List webhooks"),
  create_webhook: write("Create a webhook"),
  delete_webhook: destructive("Delete a webhook", { idempotentHint: true }),
  // cdp
  start_browser: write("Start a browser for CDP"),
  stop_browser: destructive("Stop a browser", { idempotentHint: true }),
  // computer
  computer: destructive("Pixel-coordinate action in a browser"),
  // upload
  upload: write("Upload files to a page"),
  // captcha
  solve_captcha_task: write("Solve a captcha task"),
  list_captcha_types: read("List captcha types"),
  report_captcha_result: write("Report a captcha result"),
  // captcha_page
  detect_captcha: read("Find the captcha in a page", { idempotentHint: true, openWorldHint: false }),
  solve_captcha_on_page: write("Solve a captcha for your browser"),
  captcha_allowance: read("Captcha allowance left", { openWorldHint: false }),
  // admin
  credits: read("Credit balance"),
  list_browsers: read("List browsers"),
  list_identities: read("List profiles"),
  list_profiles: read("List saved profiles"),
  create_profile: write("Create a saved profile"),
  open_profile: write("Open a saved profile"),
  close_profile: destructive("Close a profile's browser", { idempotentHint: true }),
  update_profile: write("Change a saved profile", { idempotentHint: true }),
  clone_profile: write("Clone a saved profile"),
  bulk_profiles: destructive("Act on several profiles"),
  delete_profile: destructive("Delete a saved profile", { idempotentHint: true }),
  profile_runs: read("A profile's sessions"),
  get_profile: read("Read a saved profile"),
  profile_tags: read("Profile tags"),
  bulk_update_profiles: write("Change settings on several profiles", { idempotentHint: true }),
  profile_live: write("A live link to a profile's browser"),
  limits: read("Workspace limits and engine features"),
  fingerprint_checks: read("What the real-device checks measured"),
  generate_fingerprints: read("Generate Linux fingerprints", { idempotentHint: true }),
  verified_fingerprint: read("A verified Linux fingerprint"),
  profile_cookies: read("Read a profile's cookies"),
  import_profile_cookies: write("Set cookies in a profile"),
  list_extensions: read("List extensions"),
  add_extension: write("Add an extension"),
  delete_extension: destructive("Delete an extension", { idempotentHint: true }),
  list_trashed_profiles: read("List profiles in the trash"),
  restore_profile: write("Restore a profile from the trash"),
  network_log: read("A browser's network log"),
  bulk_create_profiles: write("Create several saved profiles"),
  bulk_open_profiles: write("Open several saved profiles"),
  set_profile_status: write("Set a status label on profiles", { idempotentHint: true }),
  export_profile: write("Export a saved profile to a file"),
  import_profile: write("Create a saved profile from a file"),
  rotate_proxy: write("Rotate a saved proxy"),
  workspace_settings: write("Read or change workspace settings", { idempotentHint: true }),
  proxy_network: read("Proxy network"),
  list_llm_keys: read("List saved LLM keys"),
  list_models: read("List models"),
};

/** The tool with its annotations attached. A tool without a row is refused at startup. */
export function annotate<T extends { name: string }>(tool: T): T & { annotations: ToolAnnotations } {
  const a = ANNOTATIONS[tool.name];
  if (!a) throw new Error(`tool ${tool.name} has no annotations (src/annotations.ts)`);
  return { ...tool, annotations: a };
}
