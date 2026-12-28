// Saved profiles (the optional `profiles` group): a profile keeps its cookies,
// logins and fingerprint between browsers. They call /v1/profiles directly.
// list_identities (admin group) is the older name for list_profiles and stays.

import { randomUUID } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { apiDelete, apiGet, apiPatch, apiPost, apiPostFile, BrowsaError } from "./api.js";

const ID = { type: "string", description: "The profile id (agt_..., from list_profiles or create_profile)." } as const;

export const PROFILE_TOOLS = [
  "list_profiles", "create_profile", "open_profile", "close_profile", "update_profile", "delete_profile", "profile_runs",
  "clone_profile", "bulk_profiles", "profile_cookies", "import_profile_cookies", "list_extensions", "add_extension", "delete_extension",
  "list_trashed_profiles", "restore_profile", "network_log",
  "bulk_create_profiles", "bulk_open_profiles", "set_profile_status", "export_profile", "import_profile", "rotate_proxy", "workspace_settings",
  "get_profile", "profile_tags", "bulk_update_profiles", "profile_live", "limits",
  "fingerprint_checks", "generate_fingerprints", "verified_fingerprint",
];

const TIMEZONE = {
  type: "string",
  description: "An IANA timezone such as \"Europe/Berlin\", or \"auto\" (default) to follow the exit country. One that does not match the exit country can look unusual to a site.",
} as const;

const MATCH_EXIT = {
  type: "boolean",
  description: "true: timezone and languages stay automatic and follow the exit at every launch. Do not send timezone or languages with it (400).",
} as const;

const LANGUAGES = {
  type: "array", items: { type: "string" }, maxItems: 6,
  description: "1 to 6 language tags, most preferred first, e.g. [\"de-DE\", \"de\", \"en\"]. [] (default) follows the exit country; a mismatch can look unusual to a site.",
} as const;

const STARTUP = {
  type: "string", enum: ["start_page", "restore"],
  description: "\"start_page\" (default) or \"restore\": reopen the tabs of the last session (up to 10).",
} as const;

const EXTENSIONS = {
  type: "array", items: { type: "string" }, maxItems: 5,
  description: "Extension ids from list_extensions, loaded at the next open. Replaces the list; [] removes them all. Sites that look for extensions can see them.",
} as const;

const TAGS = {
  type: "array", items: { type: "string" }, maxItems: 10,
  description: "Tags: at most 10, each 1 to 24 characters, no commas.",
} as const;

const STATUS_LABEL = { type: "string", description: "A status label (a lower-case slug such as \"active\", \"warming_up\", \"banned\"); \"\" or null clears it." } as const;

const STORAGE_MODE = { type: "string", description: "How the profile's saved data is kept; applies from the next open." } as const;

/** Fingerprint and privacy settings the create and update calls share. */
const SETTING_FIELDS = {
  screen_resolution: { type: "string", description: "\"1366x768\", \"mobile-iphone\" or \"mobile-android-pixel\"; \"\" for the default." },
  webrtc_mode: { type: "string", enum: ["masked", "real", "disabled", ""] },
  geolocation_mode: { type: "string", enum: ["prompt", "allow", "block", ""] },
  geolocation_data: { type: "string", description: "\"lat,lng\", e.g. \"52.52,13.40\"; \"\" for the default." },
  media_devices_mode: { type: "string", enum: ["masked", "real", ""] },
  port_scan_protection: { type: "string", enum: ["masked", "real", ""] },
  cores: { type: "integer", description: "CPU cores the browser reports; 0 = automatic." },
  device_memory: { type: "integer", description: "Device memory in GB the browser reports; 0 = automatic." },
} as const;

const SETTING_KEYS = ["screen_resolution", "webrtc_mode", "geolocation_mode", "geolocation_data", "media_devices_mode", "port_scan_protection"];

const LOCATION = {
  type: "object",
  description:
    "Where the profile's next browser leaves from. One of: {\"network\": \"datacenter\" or \"residential\", \"country\": \"de\"} (Browsa's proxy network), " +
    "{\"proxy_id\": \"px_...\"} (a saved proxy), {\"none\": true} (no proxy), or {\"country\": \"de\"} alone (a new country on the proxy network). " +
    "Only while no browser is open on the profile (409 SESSION_OPEN otherwise: close_profile first); it applies from the next open_profile.",
  properties: {
    network: { type: "string", enum: ["datacenter", "residential"] },
    country: { type: "string", description: "ISO-2, e.g. \"de\"." },
    proxy_id: { type: "string" },
    none: { type: "boolean", description: "true: no proxy." },
  },
} as const;

export const profileTools = [
  {
    name: "list_profiles",
    description:
      "List saved profiles: browsers that keep cookies, logins and a fingerprint between sessions. Each row has id, " +
      "name, notes, tags, favorite, exit_setting, status and open_session (null when no browser is open on it). Pass the id to open_profile, or to " +
      "run_task as profile_id. Free.",
    inputSchema: {
      type: "object",
      properties: {
        include_deleted: { type: "boolean", description: "Also list deleted profiles. Default false." },
        limit: { type: "integer", description: "1 to 200. Default 50." },
        tag: { type: "string", description: "Only profiles carrying this tag." },
        favorite: { type: "boolean", description: "true: only favorites; false: only the others." },
        status_label: { type: "string", description: "Only profiles with this status label." },
        q: { type: "string", description: "Search name, notes and tags." },
        status: { type: "string", description: "Only profiles in this status (queued, running, destroyed, failed); several joined by commas." },
        state: { type: "string", enum: ["trashed"], description: "\"trashed\": the trash (the same as list_trashed_profiles)." },
        include_data_used: { type: "boolean", description: "Add the saved-data size to each row." },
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
        tags: TAGS,
        favorite: { type: "boolean", description: "Star the profile." },
        country: { type: "string", description: "ISO-2 country, e.g. \"us\". Takes effect only with a proxy." },
        os_type: { type: "string", description: "Operating system the browser presents, e.g. \"linux\", \"macos\", \"windows\", \"android\" (Chrome on a real Android phone, one of 9 models, kept by a saved profile; Chrome family only, ignores screen resolution, no Android apps)." },
        engine: { type: "string", enum: ["chrome", "firefox"], description: "\"chrome\" (default): the Chrome family, driven over CDP. \"firefox\": the Firefox family, no CDP: the answer has one socket address for the matching automation client instead of cdp_http. Which operating systems it can present is in limits (engine_features). Fixed when the profile is created." },
        captcha: { type: "string", enum: ["auto", "off"], description: "\"auto\" (default): Browsa solves captcha widgets in this browser by itself, charged per solve. \"off\": it never touches the browser." },
        timezone: TIMEZONE,
        languages: LANGUAGES,
        match_exit: MATCH_EXIT,
        startup: STARTUP,
        extensions: EXTENSIONS,
        ...SETTING_FIELDS,
        fingerprint_seed: { type: "integer", minimum: 1, description: "A seed from generate_fingerprints or verified_fingerprint: the browser wears that fingerprint's graphics card, screen, CPU cores and memory. Linux, Chrome family only; not with screen resolution, cores or device memory." },
        initial_url: { type: "string", description: "The page the first browser opens on." },
        status_label: STATUS_LABEL,
        storage_mode: STORAGE_MODE,
        proxy_id: { type: "string", description: "A saved proxy (px_...) to use instead of proxy." },
        ttl: { type: "string", description: "How long to keep the first browser, e.g. \"30m\", \"8h\" (up to 24h)." },
        until_stopped: { type: "boolean", description: "true: the first browser runs until close_profile." },
        idle_timeout: { type: "string", description: "Stop after this long with nothing connected, e.g. \"10m\"; \"off\" = never." },
        record: { type: "boolean", description: "Record the first session's screen (Chrome family)." },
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
      "Open a browser on a saved profile, with its cookies and logins. Billed per minute; unused time is refunded when it closes. " +
      "If a browser is already open on the profile, that browser is returned as it is and nothing is charged (restart: true closes it and opens a new one). " +
      "Returns the browser's cdp_http (the address to connect a CDP client to), cdp_url and live_url. If the profile's location is being changed, " +
      "it answers EXIT_CHANGING: retry in a few seconds. Call close_profile when you are done.",
    inputSchema: {
      type: "object",
      required: ["profile_id"],
      properties: {
        profile_id: ID,
        start_url: { type: "string", description: "The page the browser opens on." },
        ttl: { type: "string", description: "How long to keep it, e.g. \"30m\", \"8h\" (up to 24h). Default 1h." },
        idle_timeout: { type: "string", description: "Stop after this long with nothing connected, e.g. \"10m\"; \"off\" = never." },
        until_stopped: { type: "boolean", description: "true: keep it until close_profile." },
        record: { type: "boolean", description: "Record the session's screen (Chrome family)." },
        country: { type: "string", description: "ISO-2 country, e.g. \"us\"." },
        restart: { type: "boolean", description: "Close the browser already open on the profile and open a new one (charged). Default false." },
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
      "Change a saved profile: name, notes, tags (replaces the whole list; [] clears it), favorite, location (where its next browser leaves from), " +
      "or its settings: start_page, screen, webrtc, geolocation, media devices, port scan protection, captcha, timezone, languages, startup, extensions. " +
      "A field you leave out stays as it is, and an empty string clears name or notes. Location and settings need no open browser (409 SESSION_OPEN otherwise) " +
      "and apply from the next open_profile. The operating system can't be changed (SETTING_FIXED). Free.",
    inputSchema: {
      type: "object",
      required: ["profile_id"],
      properties: {
        profile_id: ID,
        name: { type: "string", description: "New name, up to 80 characters." },
        notes: { type: "string", description: "New notes, up to 1500 characters." },
        tags: TAGS,
        favorite: { type: "boolean", description: "Star or unstar the profile." },
        location: LOCATION,
        start_page: { type: "string", description: "The page a new browser opens on; \"\" clears it." },
        ...SETTING_FIELDS,
        status_label: STATUS_LABEL,
        storage_mode: STORAGE_MODE,
        captcha: { type: "string", enum: ["auto", "off"] },
        timezone: TIMEZONE,
        languages: LANGUAGES,
        match_exit: { type: "boolean", description: "true: clear the pinned timezone and languages so both follow the exit again. Use it when exit_check says \"mismatch\" after a location change. Do not send timezone or languages with it (400)." },
        reset_location: { type: "boolean", description: "The same as match_exit here: true clears the pinned timezone and languages." },
        startup: STARTUP,
        extensions: EXTENSIONS,
      },
    },
  },
  {
    name: "delete_profile",
    description:
      "Delete a saved profile: any open browser is stopped. Where the trash is on, the profile moves to the trash and the answer has " +
      "purge_after: until then restore_profile brings it back. Otherwise, and always with permanent: true, it is deleted for good " +
      "with its cookies and logins and this cannot be undone. To stop only the browser, use close_profile.",
    inputSchema: {
      type: "object", required: ["profile_id"],
      properties: { profile_id: ID, permanent: { type: "boolean", description: "true: delete for good, skipping the trash. Default false." } },
    },
  },
  {
    name: "list_trashed_profiles",
    description: "List the saved profiles in the trash, each with trashed_at and purge_after (restore_profile works until then). Free.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", description: "1 to 200. Default 50." } } },
  },
  {
    name: "restore_profile",
    description:
      "Take a saved profile back out of the trash. The answer's renewal_usd and storage_usd say what the restore charged. " +
      "409 PROFILE_NOT_TRASHED when it is not in the trash, 410 TRASH_EXPIRED after purge_after.",
    inputSchema: { type: "object", required: ["profile_id"], properties: { profile_id: ID } },
  },
  {
    name: "network_log",
    description:
      "The requests a running browser's pages made, oldest first: method, masked url, status, resource_type, duration_ms and header names " +
      "(no header values, bodies or cookies). It records after an observe or act call on the browser. Pass the answer's next_cursor as since " +
      "to read on. Free.",
    inputSchema: {
      type: "object", required: ["browser_id"],
      properties: {
        browser_id: { type: "string", description: "The id of a running browser (agt_...); a saved profile's id while its browser is open." },
        since: { type: "string", description: "next_cursor of the answer before. Omit for the oldest entries kept." },
        limit: { type: "integer", description: "1 to 200. Default 100." },
      },
    },
  },
  {
    name: "bulk_create_profiles",
    description:
      "Create 1 to 50 saved profiles from one template: from_profile_id (a saved profile, copied without its cookies) or settings (the body of a " +
      "single create, without name). Send one of the two. Each costs what create_profile costs and is left closed. Everything is checked before " +
      "anything is created or charged. complete: false means it stopped early; next_start is the start for a follow-up call.",
    inputSchema: {
      type: "object", required: ["count"],
      properties: {
        count: { type: "integer", description: "1 to 50." },
        from_profile_id: { type: "string", description: "The profile to copy settings from. Not with settings." },
        settings: { type: "object", description: "Create options as the API names them, without name; {} for the defaults. Not with from_profile_id." },
        proxy_ids: { type: "array", items: { type: "string" }, description: "Saved proxy ids, one per profile, in order: at least count, none twice." },
        name_pattern: { type: "string", description: "Default \"profile-{n}\". Must contain {n} when count is above 1." },
        start: { type: "integer", description: "The first {n}. Default 1." },
        idempotency_key: { type: "string", description: "Pass the same key to retry a call safely. Default: a new random key." },
      },
    },
  },
  {
    name: "bulk_open_profiles",
    description:
      "Open a browser on each of several saved profiles, at the price of open_profile; one already open is answered as it is, free. " +
      "max_browsers is the most browsers this call may open (at most the workspace's browser limit); more ids than that opens nothing " +
      "(TOO_MANY_PROFILES). Close each with close_profile when done.",
    inputSchema: {
      type: "object", required: ["ids", "max_browsers"],
      properties: {
        ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50, description: "Profile ids." },
        max_browsers: { type: "integer", description: "The most browsers this call may open." },
        idempotency_key: { type: "string", description: "Pass the same key to retry a call safely. Default: a new random key." },
      },
    },
  },
  {
    name: "set_profile_status",
    description:
      "Set the status label of 1 to 50 saved profiles: a label of your own such as active, warming_up or banned (a lower-case slug, at most 32 " +
      "characters); null clears it. One result per id. Free.",
    inputSchema: {
      type: "object", required: ["ids", "status_label"],
      properties: {
        ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50, description: "Profile ids." },
        status_label: { type: ["string", "null"], description: "The label, or null to clear it." },
      },
    },
  },
  {
    name: "export_profile",
    description:
      "Save a profile as one JSON file on this machine: name, settings, tags, notes and the cookies of its open browser. The file contains live " +
      "sign-ins: whoever holds it can use the accounts the profile is signed in to, so keep it private. The cookies are written to the file " +
      "and are not shown here. Needs an open browser (NO_OPEN_SESSION) unless cookies is false. Free.",
    inputSchema: {
      type: "object", required: ["profile_id", "path"],
      properties: {
        profile_id: ID,
        path: { type: "string", description: "Where to write the file on this machine, e.g. \"./shop.profile.json\". An existing file is not overwritten." },
        cookies: { type: "boolean", description: "false: export without cookies. Default true." },
      },
    },
  },
  {
    name: "import_profile",
    description:
      "Create a new saved profile from a file written by export_profile (path). Costs what create_profile costs; the new profile has a new id " +
      "and fingerprint, its first browser is open and the file's cookies are set in it. A file from a profile on a saved proxy or a proxy of your " +
      "own needs proxy_id or proxy here (PROXY_NOT_COPYABLE).",
    inputSchema: {
      type: "object", required: ["path"],
      properties: {
        path: { type: "string", description: "Path of the profile file on this machine (at most 5 MB)." },
        name: { type: "string", description: "A name for the new profile. Default: the file's." },
        proxy_id: { type: "string", description: "A saved proxy as the new profile's exit." },
        proxy: { type: ["object", "null"], description: "The exit as on create_profile; null for no proxy." },
        persist_session: { type: "boolean", description: "true: keep cookies without an expiry for 30 days." },
        idempotency_key: { type: "string", description: "A retry with the same key does not charge twice." },
      },
    },
  },
  {
    name: "rotate_proxy",
    description:
      "Give a saved proxy a new exit address: requests the proxy's saved rotation link once, then checks the proxy again. rotated: true means " +
      "the link answered; compare check.exit.ip with the address before. Once a minute per proxy. NO_ROTATE_URL when the proxy has no link.",
    inputSchema: { type: "object", required: ["proxy_id"], properties: { proxy_id: { type: "string", description: "The saved proxy's id." } } },
  },
  {
    name: "workspace_settings",
    description:
      "Read the workspace's settings, or change them when require_proxy is sent. require_proxy true: a browser or profile created or opened " +
      "without a proxy is refused (PROXY_REQUIRED) and nothing is charged.",
    inputSchema: { type: "object", properties: { require_proxy: { type: "boolean", description: "Send to change the setting; leave out to read it." } } },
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
  {
    name: "clone_profile",
    description:
      "Make a new saved profile with the settings of another (OS, browser, screen, country, proxy network and country, and its tags unless you send tags). " +
      "It gets a new fingerprint and starts empty: no cookies, logins or notes. It opens its first browser and is charged like create_profile. " +
      "A source on your own inline proxy cannot be copied (PROXY_NOT_COPYABLE): send proxy or proxy_id. Call close_profile when you are done with the browser.",
    inputSchema: {
      type: "object",
      required: ["profile_id"],
      properties: {
        profile_id: ID,
        name: { type: "string", description: "Name of the copy, up to 80 characters. Default: the source's name plus \" (copy)\"." },
        tags: TAGS,
        proxy: { type: "object", nullable: true, description: "Only for a source whose exit cannot be copied: the copy's proxy, as on create_profile; null for none." },
        proxy_id: { type: "string", description: "Only for a source whose exit cannot be copied: a saved proxy." },
      },
    },
  },
  {
    name: "bulk_profiles",
    description:
      "One action on 1 to 50 saved profiles: close (their open browsers), delete (to the trash where it is on; permanent: true deletes for good), tag or untag (need tags), favorite or unfavorite. " +
      "Each id is handled on its own; the answer has one result per id (ok, or an error code such as NOT_FOUND). To open several use bulk_open_profiles; to label several, set_profile_status.",
    inputSchema: {
      type: "object",
      required: ["ids", "action"],
      properties: {
        ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50, description: "Profile ids." },
        action: { type: "string", enum: ["close", "delete", "tag", "untag", "favorite", "unfavorite"] },
        tags: TAGS,
        permanent: { type: "boolean", description: "With delete: true deletes for good and skips the trash. Default false." },
      },
    },
  },
  {
    name: "get_profile",
    description:
      "Read one saved profile: its settings, state (open, closed, creating, failed, deleted or trashed), open_session, used_by and the tabs of the last session. Free.",
    inputSchema: {
      type: "object", required: ["profile_id"],
      properties: { profile_id: ID, include_deleted: { type: "boolean", description: "Also read a deleted profile. Default false." } },
    },
  },
  {
    name: "profile_tags",
    description: "The workspace's profile tags with how many profiles carry each. Free.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "bulk_update_profiles",
    description:
      "Change the same settings on 1 to 50 saved profiles: settings is an object with the fields update_profile takes (not name). " +
      "Each id is handled on its own; the answer has one result per id. Free.",
    inputSchema: {
      type: "object",
      required: ["ids", "settings"],
      properties: {
        ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50, description: "Profile ids." },
        settings: { type: "object", description: "The settings to set on every profile, e.g. {\"timezone\": \"auto\", \"webrtc_mode\": \"masked\"}." },
      },
    },
  },
  {
    name: "profile_live",
    description:
      "A single-use Phantom Live link for a person to watch or control a profile's open browser. Needs an open browser; 404 when Live is not on for the workspace. Free.",
    inputSchema: {
      type: "object", required: ["profile_id"],
      properties: {
        profile_id: ID,
        scope: { type: "string", enum: ["view", "control"], description: "Default view." },
        ttl_seconds: { type: "integer", description: "60 to 86400." },
        job_id: { type: "string", description: "A task running on this browser, to watch it." },
      },
    },
  },
  {
    name: "limits",
    description: "The workspace's limits and what each engine supports (engine_features: operating systems, extensions, live view, recording). Free.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "fingerprint_checks",
    description: "What real-device checks measured on the live browser engine, per system (linux, windows, macos, android), detector and exit (home or datacenter): runs, passed, highest scores. Empty until measured. Free.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "generate_fingerprints",
    description: "1 to 20 Linux fingerprints (count, default 1). The same seed gives the same fingerprint. Linux only: Windows, Mac and Android phone identities are applied when a browser launches. Free.",
    inputSchema: {
      type: "object",
      properties: {
        count: { type: "integer", minimum: 1, maximum: 20, description: "Default 1." },
        seed: { type: "integer", minimum: 0, description: "Optional; the n-th fingerprint uses seed + n." },
        timezone: { type: "string", description: "An IANA name such as \"Europe/Berlin\"." },
        languages: { type: "array", maxItems: 8, items: { type: "string" }, description: "At most 8, e.g. [\"de-DE\", \"de\"]." },
      },
    },
  },
  {
    name: "verified_fingerprint",
    description: "One Linux fingerprint that passed checks in a real browser on the live engine, with those checks. 404 NO_VERIFIED_FINGERPRINT while none is available. Free.",
    inputSchema: {
      type: "object",
      properties: {
        timezone: { type: "string", description: "An IANA name such as \"Europe/Berlin\"." },
        languages: { type: "array", maxItems: 8, items: { type: "string" }, description: "At most 8." },
      },
    },
  },
  {
    name: "profile_cookies",
    description:
      "Read the cookies of the browser open on a saved profile (name, value, domain, path, expires, http_only, secure, same_site). " +
      "Needs an open browser (NO_OPEN_SESSION: open_profile first). The values are secrets: do not repeat them. Free.",
    inputSchema: {
      type: "object",
      required: ["profile_id"],
      properties: { profile_id: ID, domain: { type: "string", description: "Only this domain and its subdomains, e.g. \"example.com\"." } },
    },
  },
  {
    name: "import_profile_cookies",
    description:
      "Set cookies in the browser open on a saved profile. Send cookies (a list: this API's shape or a browser cookie export) or netscape (the text of a cookies.txt file). " +
      "At most 5000 cookies and 4 MB. Unusable cookies are skipped and listed with a reason; the rest are set. They are saved with the profile when its browser closes. " +
      "Needs an open browser (NO_OPEN_SESSION). Free.",
    inputSchema: {
      type: "object",
      required: ["profile_id"],
      properties: {
        profile_id: ID,
        cookies: { type: "array", items: { type: "object" }, maxItems: 5000, description: "Cookies to set." },
        netscape: { type: "string", description: "The content of a cookies.txt file. Use this or cookies." },
      },
    },
  },
  {
    name: "list_extensions",
    description:
      "List the workspace's extension library (id, name, version): Chrome extensions a saved profile can load. Attach them with update_profile (extensions). Free.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "add_extension",
    description:
      "Add a Chrome extension to the workspace library, from a Chrome Web Store address (store_url) or a local .zip file (zip_path, at most 20 MB). At most 20. Attach it with update_profile (extensions); " +
      "it loads at the next open_profile. Sites that look for extensions can see it, and it may open its own welcome tab when the browser starts. Free.",
    inputSchema: {
      type: "object",
      properties: {
        store_url: { type: "string", description: "The extension's Chrome Web Store address (.../detail/<name>/<id>)." },
        zip_path: { type: "string", description: "Path of a .zip of the extension on this machine. Use this or store_url." },
      },
    },
  },
  {
    name: "delete_extension",
    description: "Delete an extension from the workspace library by id (from list_extensions). It leaves every profile it was on. Free.",
    inputSchema: { type: "object", required: ["extension_id"], properties: { extension_id: { type: "string", description: "The extension id from list_extensions." } } },
  },
];

function ok(payload: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
}

function fail(message: string, extra?: Record<string, unknown>) {
  return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(extra ? { error: message, ...extra } : { error: message }, null, 2) }] };
}

const MAX_EXTENSION_ZIP = 20 * 1024 * 1024;
// A bulk create or open runs its items one after another on the server.
const BULK_TIMEOUT_MS = 300_000;
const seg = (id: unknown) => encodeURIComponent(String(id));

function profileView(a: any) {
  return {
    profile_id: a.id,
    name: a.name ?? a.persona ?? "",
    notes: a.notes ?? "",
    ...(a.tags != null ? { tags: a.tags } : {}),
    ...(a.favorite != null ? { favorite: a.favorite } : {}),
    ...(a.exit_setting != null ? { exit_setting: a.exit_setting } : {}),
    ...(a.timezone != null ? { timezone: a.timezone } : {}),
    ...(a.languages != null ? { languages: a.languages } : {}),
    ...(a.startup != null ? { startup: a.startup } : {}),
    ...(a.extensions != null ? { extensions: a.extensions } : {}),
    ...(a.last_tabs != null ? { last_tabs: a.last_tabs } : {}),
    ...(a.state != null ? { state: a.state } : {}),
    ...(a.trashed_at != null ? { trashed_at: a.trashed_at } : {}),
    ...(a.purge_after != null ? { purge_after: a.purge_after } : {}),
    ...(a.control != null ? { control: a.control } : {}),
    ...(a.status_label != null ? { status_label: a.status_label } : {}),
    ...(a.storage_mode != null ? { storage_mode: a.storage_mode } : {}),
    ...(a.data_used != null ? { data_used: a.data_used } : {}),
    ...(a.storage_bytes !== undefined ? { storage_bytes: a.storage_bytes } : {}),
    ...(a.storage_measured_at !== undefined ? { storage_measured_at: a.storage_measured_at } : {}),
    ...(a.storage_included_bytes != null ? { storage_included_bytes: a.storage_included_bytes } : {}),
    ...(a.storage_extra_usd_per_30d != null ? { storage_extra_usd_per_30d: a.storage_extra_usd_per_30d } : {}),
    ...(a.storage_over_limit != null ? { storage_over_limit: a.storage_over_limit } : {}),
    ...(a.used_by != null ? { used_by: a.used_by } : {}),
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
    // A Firefox family browser: no CDP, one Playwright socket.
    ...(a.playwright_ws ? { playwright_ws: a.playwright_ws } : {}),
    live_url: a.live_url,
    expires_at: a.expires_at,
    ...(a.cost_credits != null ? { credits_charged: a.cost_credits } : {}),
    ...(typeof a.cost_usd === "string" ? { cost_usd: a.cost_usd } : {}),
    ...(a.exit_check != null ? { exit_check: a.exit_check } : {}),
    note: "Call close_profile with this profile_id when you are done.",
  };
}

export async function callProfiles(name: string, args: Record<string, any>) {
  try {
    if (!["list_profiles", "create_profile", "bulk_profiles", "list_extensions", "add_extension", "delete_extension", "list_trashed_profiles", "network_log", "bulk_create_profiles", "bulk_open_profiles", "set_profile_status", "import_profile", "rotate_proxy", "workspace_settings", "profile_tags", "bulk_update_profiles", "limits", "fingerprint_checks", "generate_fingerprints", "verified_fingerprint"].includes(name) && !args.profile_id) return fail("profile_id is required");
    switch (name) {
      case "list_profiles": {
        const q = new URLSearchParams();
        if (Number(args.limit) > 0) q.set("limit", String(Math.floor(Number(args.limit))));
        if (args.include_deleted === true) q.set("include_deleted", "true");
        for (const k of ["tag", "status_label", "q", "status", "state"]) if (typeof args[k] === "string" && args[k]) q.set(k, args[k]);
        if (args.include_data_used === true) q.set("include", "data_used");
        if (typeof args.favorite === "boolean") q.set("favorite", String(args.favorite));
        const s = q.toString();
        const body = await apiGet(`/v1/profiles${s ? `?${s}` : ""}`);
        return ok({ profiles: (body?.agents ?? []).map(profileView) });
      }
      case "create_profile": {
        const body: Record<string, unknown> = {};
        for (const k of ["name", "notes", "tags", "favorite", "country", "os_type", "engine", "captcha", "proxy", "timezone", "languages", "match_exit", "startup", "extensions", ...SETTING_KEYS, "cores", "device_memory", "fingerprint_seed", "initial_url", "status_label", "storage_mode", "proxy_id", "ttl", "until_stopped", "idle_timeout", "record"]) if (args[k] != null) body[k] = args[k];
        return ok(browserView(await apiPost("/v1/profiles", body)));
      }
      case "open_profile": {
        const body: Record<string, unknown> = {};
        if (args.start_url != null) body.initial_url = args.start_url;
        for (const k of ["ttl", "idle_timeout", "country", "until_stopped", "record"]) if (args[k] != null) body[k] = args[k];
        if (args.restart === true) body.restart = true;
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
        const body: Record<string, unknown> = {};
        if (typeof args.name === "string") body.name = args.name;
        if (typeof args.notes === "string") body.notes = args.notes;
        if (Array.isArray(args.tags)) body.tags = args.tags;
        if (typeof args.favorite === "boolean") body.favorite = args.favorite;
        const loc = args.location;
        if (loc && typeof loc === "object") {
          if (loc.none === true) body.proxy = null;
          else if (typeof loc.proxy_id === "string") body.proxy_id = loc.proxy_id;
          else if (typeof loc.network === "string") body.proxy = { network: loc.network, ...(typeof loc.country === "string" ? { country: loc.country } : {}) };
          else if (typeof loc.country === "string") body.country = loc.country;
          else return fail("location needs network, proxy_id, none or country");
        }
        if (typeof args.start_page === "string") body.initial_url = args.start_page;
        for (const k of [...SETTING_KEYS, "captcha", "timezone", "startup", "storage_mode"]) {
          if (typeof args[k] === "string") body[k] = args[k];
        }
        for (const k of ["cores", "device_memory"]) if (Number.isInteger(args[k])) body[k] = args[k];
        if (args.status_label !== undefined) body.status_label = args.status_label;
        if (Array.isArray(args.languages)) body.languages = args.languages;
        if (Array.isArray(args.extensions)) body.extensions = args.extensions;
        for (const k of ["match_exit", "reset_location"]) if (typeof args[k] === "boolean") body[k] = args[k];
        if (!Object.keys(body).length) return fail("send name, notes, tags, favorite or location, or a setting");
        return ok(profileView(await apiPatch(`/v1/profiles/${seg(args.profile_id)}`, body)));
      }
      case "clone_profile": {
        const body: Record<string, unknown> = {};
        for (const k of ["name", "tags", "proxy", "proxy_id"]) if (args[k] !== undefined) body[k] = args[k];
        return ok(browserView(await apiPost(`/v1/profiles/${seg(args.profile_id)}/clone`, body)));
      }
      case "bulk_profiles": {
        if (!Array.isArray(args.ids) || !args.ids.length) return fail("ids is required (1 to 50 profile ids)");
        if (!args.action) return fail("action is required");
        const body: Record<string, unknown> = { ids: args.ids, action: args.action };
        if (Array.isArray(args.tags)) body.tags = args.tags;
        if (args.permanent === true) body.permanent = true;
        const r = await apiPost("/v1/profiles/bulk", body);
        return ok({ results: r?.results ?? [] });
      }
      case "get_profile":
        return ok(profileView(await apiGet(`/v1/profiles/${seg(args.profile_id)}${args.include_deleted === true ? "?include_deleted=true" : ""}`)));
      case "profile_tags":
        return ok(await apiGet("/v1/profiles/tags"));
      case "bulk_update_profiles": {
        if (!Array.isArray(args.ids) || !args.ids.length) return fail("ids is required (1 to 50 profile ids)");
        if (!args.settings || typeof args.settings !== "object") return fail("settings is required: an object of the fields to set");
        const r = await apiPost("/v1/profiles/bulk", { ids: args.ids, action: "update", settings: args.settings });
        return ok({ results: r?.results ?? [] });
      }
      case "profile_live": {
        const body: Record<string, unknown> = {};
        for (const k of ["scope", "ttl_seconds", "job_id"]) if (args[k] != null) body[k] = args[k];
        return ok(await apiPost(`/v1/profiles/${seg(args.profile_id)}/live`, body));
      }
      case "limits":
        return ok(await apiGet("/v1/limits"));
      case "fingerprint_checks":
        return ok(await apiGet("/v1/fingerprints/checks"));
      case "generate_fingerprints":
      case "verified_fingerprint": {
        const body: Record<string, unknown> = {};
        for (const k of name === "generate_fingerprints" ? ["count", "seed", "timezone", "languages"] : ["timezone", "languages"]) if (args[k] != null) body[k] = args[k];
        return ok(await apiPost(name === "generate_fingerprints" ? "/v1/fingerprints/generate" : "/v1/fingerprints/verified", body));
      }
      case "profile_cookies": {
        const q = typeof args.domain === "string" && args.domain ? `?domain=${encodeURIComponent(args.domain)}` : "";
        const r = await apiGet(`/v1/profiles/${seg(args.profile_id)}/cookies${q}`);
        return ok({ cookies: r?.cookies ?? [], count: r?.count ?? (r?.cookies ?? []).length });
      }
      case "import_profile_cookies": {
        const hasList = Array.isArray(args.cookies);
        const hasText = typeof args.netscape === "string" && args.netscape !== "";
        if (hasList === hasText) return fail("send cookies (a list) or netscape (cookies.txt text), not both");
        const body = hasList ? { cookies: args.cookies } : { format: "netscape", text: args.netscape };
        const r = await apiPost(`/v1/profiles/${seg(args.profile_id)}/cookies`, body);
        return ok({ imported: r?.imported ?? 0, skipped: r?.skipped ?? [] });
      }
      case "list_extensions": {
        const r = await apiGet("/v1/extensions");
        return ok({ extensions: r?.extensions ?? [] });
      }
      case "add_extension": {
        const hasUrl = typeof args.store_url === "string" && args.store_url !== "";
        const hasZip = typeof args.zip_path === "string" && args.zip_path !== "";
        if (hasUrl === hasZip) return fail("send store_url or zip_path, not both and not neither");
        if (hasUrl) return ok(await apiPost("/v1/extensions", { store_url: args.store_url }));
        const path = args.zip_path as string;
        if (!path.toLowerCase().endsWith(".zip")) return fail("zip_path must be a .zip file");
        let size: number;
        try {
          const st = await stat(path);
          if (!st.isFile()) return fail(`zip_path is not a file: ${path}`);
          size = st.size;
        } catch {
          return fail(`cannot read zip_path: ${path}`);
        }
        if (size === 0) return fail("the zip file is empty");
        if (size > MAX_EXTENSION_ZIP) return fail("an extension file is at most 20 MB");
        let data: Uint8Array;
        try { data = await readFile(path); } catch { return fail(`cannot read zip_path: ${path}`); }
        return ok(await apiPostFile("/v1/extensions", "file", data, basename(path)));
      }
      case "delete_extension": {
        if (typeof args.extension_id !== "string" || !args.extension_id) return fail("extension_id is required");
        await apiDelete(`/v1/extensions/${seg(args.extension_id)}`);
        return ok({ deleted: args.extension_id });
      }
      case "delete_profile": {
        const r = await apiDelete(`/v1/profiles/${seg(args.profile_id)}${args.permanent === true ? "?permanent=true" : ""}`);
        if (r?.state === "trashed") return ok({ trashed: args.profile_id, trashed_at: r.trashed_at, purge_after: r.purge_after, note: "restore_profile brings it back until purge_after." });
        return ok({ deleted: args.profile_id });
      }
      case "list_trashed_profiles": {
        const lim = Number(args.limit) > 0 ? `&limit=${Math.floor(Number(args.limit))}` : "";
        const body = await apiGet(`/v1/profiles?state=trashed${lim}`);
        return ok({ profiles: (body?.agents ?? []).map(profileView) });
      }
      case "restore_profile": {
        const r = await apiPost(`/v1/profiles/${seg(args.profile_id)}/restore`, {});
        return ok({ restored: r?.restored === true, renewal_usd: r?.renewal_usd, storage_usd: r?.storage_usd, profile: profileView(r?.profile ?? {}) });
      }
      case "network_log": {
        if (typeof args.browser_id !== "string" || !args.browser_id) return fail("browser_id is required");
        const q = new URLSearchParams();
        if (typeof args.since === "string" && args.since) q.set("since", args.since);
        if (Number(args.limit) > 0) q.set("limit", String(Math.floor(Number(args.limit))));
        const s = q.toString();
        return ok(await apiGet(`/v1/agents/${seg(args.browser_id)}/network${s ? `?${s}` : ""}`));
      }
      case "bulk_create_profiles": {
        const body: Record<string, unknown> = { count: args.count };
        for (const k of ["from_profile_id", "settings", "proxy_ids", "name_pattern", "start"]) if (args[k] != null) body[k] = args[k];
        return ok(await apiPost("/v1/profiles/bulk-create", body, BULK_TIMEOUT_MS, { "Idempotency-Key": args.idempotency_key || randomUUID() }));
      }
      case "bulk_open_profiles": {
        if (!Array.isArray(args.ids) || !args.ids.length) return fail("ids is required (1 to 50 profile ids)");
        if (!(Number(args.max_browsers) >= 1)) return fail("max_browsers is required: the most browsers this call may open");
        const r = await apiPost("/v1/profiles/bulk", { ids: args.ids, action: "open", max_browsers: Math.floor(Number(args.max_browsers)) },
          BULK_TIMEOUT_MS, { "Idempotency-Key": args.idempotency_key || randomUUID() });
        return ok({
          opened: r?.opened ?? 0, already_open: r?.already_open ?? 0, failed: r?.failed ?? 0,
          results: (r?.results ?? []).map((x: any) => (x?.browser ? { ...x, browser: browserView(x.browser) } : x)),
        });
      }
      case "set_profile_status": {
        if (!Array.isArray(args.ids) || !args.ids.length) return fail("ids is required (1 to 50 profile ids)");
        if (args.status_label === undefined) return fail("status_label is required: a label, or null to clear it");
        const r = await apiPost("/v1/profiles/bulk", { ids: args.ids, action: "set_status", status_label: args.status_label });
        return ok({ results: r?.results ?? [] });
      }
      case "export_profile": {
        if (typeof args.path !== "string" || !args.path) return fail("path is required: where to write the profile file");
        const doc = await apiGet(`/v1/profiles/${seg(args.profile_id)}/export${args.cookies === false ? "?cookies=skip" : ""}`);
        // The file holds live sign-ins: owner-only, and never over a file that is already there.
        try { await writeFile(args.path, JSON.stringify(doc), { mode: 0o600, flag: "wx" }); } catch (e) {
          return fail(`cannot write ${args.path}: ${(e as NodeJS.ErrnoException).code === "EEXIST" ? "the file already exists" : (e as Error).message}`);
        }
        return ok({
          saved_to: args.path, name: doc?.name, cookies: Array.isArray(doc?.cookies) ? doc.cookies.length : null,
          ...(doc?.cookies_reason ? { cookies_reason: doc.cookies_reason } : {}),
          note: "The file contains live sign-ins. Keep it private; import_profile makes a new profile from it.",
        });
      }
      case "import_profile": {
        if (typeof args.path !== "string" || !args.path) return fail("path is required: the profile file to import");
        let document: unknown;
        try { document = JSON.parse(await readFile(args.path, "utf8")); } catch { return fail(`cannot read a profile file at ${args.path}`); }
        const body: Record<string, unknown> = { document };
        for (const k of ["name", "proxy_id", "persist_session"]) if (args[k] != null) body[k] = args[k];
        if (args.proxy !== undefined) body.proxy = args.proxy;
        const r = await apiPost("/v1/profiles/import", body, 90_000, args.idempotency_key ? { "Idempotency-Key": args.idempotency_key } : {});
        return ok({ ...browserView(r), ...(r?.import ? { import: r.import } : {}) });
      }
      case "rotate_proxy": {
        if (typeof args.proxy_id !== "string" || !args.proxy_id) return fail("proxy_id is required");
        return ok(await apiPost(`/v1/proxies/${seg(args.proxy_id)}/rotate`, {}));
      }
      case "workspace_settings":
        if (typeof args.require_proxy === "boolean") return ok(await apiPost("/v1/workspace/settings", { require_proxy: args.require_proxy }));
        return ok(await apiGet("/v1/workspace/settings"));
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
