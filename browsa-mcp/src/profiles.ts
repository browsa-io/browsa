// Saved profiles (the optional `profiles` group): a profile keeps its cookies,
// logins and fingerprint between browsers. They call /v1/profiles directly.
// list_identities (admin group) is the older name for list_profiles and stays.

import { apiDelete, apiGet, apiPatch, apiPost, BrowsaError } from "./api.js";

const ID = { type: "string", description: "The profile id (agt_..., from list_profiles or create_profile)." } as const;

export const PROFILE_TOOLS = [
  "list_profiles", "create_profile", "open_profile", "close_profile", "update_profile", "delete_profile", "profile_runs",
];

export const profileTools = [
  {
    name: "list_profiles",
    description:
      "List saved profiles: browsers that keep cookies, logins and a fingerprint between sessions. Each row has id, " +
      "name, notes, status and open_session (null when no browser is open on it). Pass the id to open_profile, or to " +
      "run_task as profile_id. Free.",
    inputSchema: {
      type: "object",
      properties: {
        include_deleted: { type: "boolean", description: "Also list deleted profiles. Default false." },
        limit: { type: "integer", description: "1 to 200. Default 50." },
      },
    },
  },
  {
    name: "create_profile",
    description:
      "Create a saved profile and open its first browser. It is charged when created and again every 30 days to keep it: cost_usd in the answer says what was charged. " +
      "Returns profile_id and the browser's cdp_http, cdp_url and live_url. Log in once in it, and every later open_profile " +
      "starts already logged in. Call close_profile when you are done with the browser.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "A name for the profile, up to 80 characters." },
        notes: { type: "string", description: "Free text about it, up to 1500 characters." },
        country: { type: "string", description: "ISO-2 country, e.g. \"us\". Takes effect only with a proxy." },
        os_type: { type: "string", description: "Operating system the browser presents, e.g. \"linux\", \"macos\", \"windows\"." },
        captcha: { type: "string", enum: ["auto", "off"], description: "\"auto\" (default): Browsa solves captcha widgets in this browser by itself, charged per solve. \"off\": it never touches the browser." },
        proxy: {
          type: "object",
          description:
            "Your own proxy (host and port, or server) or a tier of Browsa's built-in network: {\"network\": \"datacenter\"} or " +
            "{\"network\": \"residential\", \"country\": \"us\"}. The profile keeps it for every later session.",
        },
      },
    },
  },
  {
    name: "open_profile",
    description:
      "Open a new browser on a saved profile, with its cookies and logins. Billed per started hour. Returns the browser's " +
      "cdp_http, cdp_url and live_url. Call close_profile when you are done.",
    inputSchema: {
      type: "object",
      required: ["profile_id"],
      properties: {
        profile_id: ID,
        start_url: { type: "string", description: "The page the browser opens on." },
        ttl: { type: "string", description: "How long to keep it, e.g. \"30m\", \"8h\" (up to 24h). Default 1h." },
        idle_timeout: { type: "string", description: "Stop after this long with nothing connected, e.g. \"10m\"; \"off\" = never." },
        country: { type: "string", description: "ISO-2 country, e.g. \"us\"." },
      },
    },
  },
  {
    name: "close_profile",
    description:
      "Close the open browser of a saved profile and save its cookies. The profile stays and open_profile opens it again. " +
      "Closing when nothing is open is not an error. To remove the profile itself use delete_profile.",
    inputSchema: { type: "object", required: ["profile_id"], properties: { profile_id: ID } },
  },
  {
    name: "update_profile",
    description:
      "Rename a saved profile or change its notes. Send name, notes or both: a field you leave out stays as it is, and an " +
      "empty string clears it. Free.",
    inputSchema: {
      type: "object",
      required: ["profile_id"],
      properties: {
        profile_id: ID,
        name: { type: "string", description: "New name, up to 80 characters." },
        notes: { type: "string", description: "New notes, up to 1500 characters." },
      },
    },
  },
  {
    name: "delete_profile",
    description:
      "Delete a saved profile for good: any open browser is stopped and its cookies and logins are removed. This cannot be undone. " +
      "To stop only the browser, use close_profile.",
    inputSchema: { type: "object", required: ["profile_id"], properties: { profile_id: ID } },
  },
  {
    name: "profile_runs",
    description:
      "The browser sessions a saved profile has had, newest first: id, started_at, closed_at (null while open), seconds, " +
      "cost_usd and status. Free.",
    inputSchema: {
      type: "object",
      required: ["profile_id"],
      properties: { profile_id: ID, limit: { type: "integer", description: "1 to 200. Default 50." } },
    },
  },
];

function ok(payload: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
}

function fail(message: string, extra?: Record<string, unknown>) {
  return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(extra ? { error: message, ...extra } : { error: message }, null, 2) }] };
}

const seg = (id: unknown) => encodeURIComponent(String(id));

function profileView(a: any) {
  return {
    profile_id: a.id,
    name: a.name ?? a.persona ?? "",
    notes: a.notes ?? "",
    status: a.status,
    open_session: a.open_session ?? null,
    created_at: a.created_at,
  };
}

/** The fields of a freshly opened browser: where to connect and what it cost. */
function browserView(a: any) {
  return {
    ...profileView(a),
    cdp_http: a.cdp_http,
    cdp_url: a.cdp_url,
    live_url: a.live_url,
    expires_at: a.expires_at,
    ...(a.cost_credits != null ? { credits_charged: a.cost_credits } : {}),
    ...(typeof a.cost_usd === "string" ? { cost_usd: a.cost_usd } : {}),
    note: "Call close_profile with this profile_id when you are done.",
  };
}

export async function callProfiles(name: string, args: Record<string, any>) {
  try {
    if (name !== "list_profiles" && name !== "create_profile" && !args.profile_id) return fail("profile_id is required");
    switch (name) {
      case "list_profiles": {
        const q = new URLSearchParams();
        if (Number(args.limit) > 0) q.set("limit", String(Math.floor(Number(args.limit))));
        if (args.include_deleted === true) q.set("include_deleted", "true");
        const s = q.toString();
        const body = await apiGet(`/v1/profiles${s ? `?${s}` : ""}`);
        return ok({ profiles: (body?.agents ?? []).map(profileView) });
      }
      case "create_profile": {
        const body: Record<string, unknown> = {};
        for (const k of ["name", "notes", "country", "os_type", "captcha", "proxy"]) if (args[k] != null) body[k] = args[k];
        return ok(browserView(await apiPost("/v1/profiles", body)));
      }
      case "open_profile": {
        const body: Record<string, unknown> = {};
        if (args.start_url != null) body.initial_url = args.start_url;
        for (const k of ["ttl", "idle_timeout", "country"]) if (args[k] != null) body[k] = args[k];
        return ok(browserView(await apiPost(`/v1/profiles/${seg(args.profile_id)}/sessions`, body)));
      }
      case "close_profile": {
        const r = await apiDelete(`/v1/profiles/${seg(args.profile_id)}/sessions`);
        return ok({
          closed: args.profile_id,
          closed_sessions: r?.closed_sessions ?? [],
          ...(r?.closed_sessions?.length === 0 ? { note: "nothing was open" } : {}),
        });
      }
      case "update_profile": {
        const body: Record<string, string> = {};
        if (typeof args.name === "string") body.name = args.name;
        if (typeof args.notes === "string") body.notes = args.notes;
        if (!Object.keys(body).length) return fail("send name, notes or both");
        return ok(profileView(await apiPatch(`/v1/profiles/${seg(args.profile_id)}`, body)));
      }
      case "delete_profile":
        await apiDelete(`/v1/profiles/${seg(args.profile_id)}`);
        return ok({ deleted: args.profile_id });
      case "profile_runs": {
        const lim = Number(args.limit) > 0 ? `?limit=${Math.floor(Number(args.limit))}` : "";
        const r = await apiGet(`/v1/profiles/${seg(args.profile_id)}/sessions${lim}`);
        return ok({ sessions: r?.sessions ?? [], total: r?.total ?? (r?.sessions ?? []).length });
      }
      default:
        return fail(`unknown tool: ${name}`);
    }
  } catch (e) {
    if (e instanceof BrowsaError) return fail(e.message, { code: e.code, status: e.status, request_id: e.requestId });
    return fail((e as Error).message || String(e));
  }
}
