// Relais PhoneDash (Supabase Edge Function « dash »)
// Anniversaires et tâches (Google), état de la Freebox. Protégé par la clé du foyer.
// Secrets (Edge Functions > Secrets) : GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
// GOOGLE_REFRESH_TOKEN, FREEBOX_APP_TOKEN, GUEST_WIFI_PASSWORD. Rien de secret dans ce fichier.

import QRCode from "npm:qrcode@1.5.4";

const FREEBOX = "https://o8qefu0a.fbxos.fr:19807/api/v16";
const FREEBOX_APP_ID = "fr.kez0x.phonedash";
// Autorité intermédiaire de la Freebox (certificat public, pas un secret)
const FREEBOX_CA = "-----BEGIN CERTIFICATE-----\nMIICTjCCAdOgAwIBAgICEzgwCgYIKoZIzj0EAwIwYTELMAkGA1UEBhMCRlIxDzAN\nBgNVBAgMBkZyYW5jZTEOMAwGA1UEBwwFUGFyaXMxEzARBgNVBAoMCkZyZWVib3gg\nU0ExHDAaBgNVBAMME0ZyZWVib3ggRUNDIFJvb3QgQ0EwHhcNMjQwOTExMTY1NzMw\nWhcNMzQwOTA5MTY1NzMwWjBZMQswCQYDVQQGEwJGUjEPMA0GA1UECAwGRnJhbmNl\nMRMwEQYDVQQKDApGcmVlYm94IFNBMSQwIgYDVQQDDBtGcmVlYm94IEVDQyBJbnRl\ncm1lZGlhdGUgQ0EwdjAQBgcqhkjOPQIBBgUrgQQAIgNiAASZh/Apn56RulcNKDqV\ngVqTDusvVQK9kIgJD39MzpnbsxMWv16RKs5JXGNb21z5QsmDnKcjZt9TE+BPh4l0\nKDmMtAL5q+I/r0lFuJE7JohWN47rPWb7hOl2N9RDY+6HqQyjZjBkMB0GA1UdDgQW\nBBT6m56/7eLixv5eBCT7XHDeHaItXTAfBgNVHSMEGDAWgBTIB3c2GlbV6EIh2ErE\nMJvFxMz/QTASBgNVHRMBAf8ECDAGAQH/AgEAMA4GA1UdDwEB/wQEAwIBhjAKBggq\nhkjOPQQDAgNpADBmAjEAxxMePcul3xoJAWMai6KPFNSV+MJnNxJ1dxpcWxE04E4a\nry3KEvz2sAAtrf44kR3KAjEAjRTZoi4ZHKlOML1XBo20FGkVZjWmNxVWncYiFvg8\nVFlUKziUxvOt/CVZaq0j7mJS\n-----END CERTIFICATE-----";
const env = (k: string) => Deno.env.get(k) ?? "";
const cors = {
  "Access-Control-Allow-Origin": "https://kez0x.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function keyOk(key: string) {
  if (!key) return false;
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/dash_check_key`, {
    method: "POST",
    headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: `Bearer ${env("SUPABASE_ANON_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_key: key }),
  });
  return r.ok && (await r.json()) === true;
}

// ---------- Google ----------
let gTok = { token: "", exp: 0 };
async function google(path: string, init: RequestInit = {}) {
  if (Date.now() > gTok.exp) {
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"),
        refresh_token: env("GOOGLE_REFRESH_TOKEN"), grant_type: "refresh_token",
      }),
    });
    const t = await r.json();
    if (!t.access_token) throw new Error("Google : jeton refusé");
    gTok = { token: t.access_token, exp: Date.now() + (t.expires_in - 60) * 1000 };
  }
  const r = await fetch(`https://www.googleapis.com${path}`, {
    ...init, headers: { Authorization: `Bearer ${gTok.token}`, "Content-Type": "application/json" },
  });
  if (!r.ok) { const e = await r.text().catch(() => ""); console.log("google", r.status, path, e.slice(0, 300)); throw new Error(`Google ${r.status} ${e.slice(0, 200)}`); }
  return r.status === 204 ? null : r.json();
}

async function birthdays() {
  const now = new Date();
  const max = new Date(now.getTime() + 366 * 864e5);
  const items: any[] = [];
  let page = "";
  do {
    const q = new URLSearchParams({
      timeMin: new Date(now.getTime() - 864e5).toISOString(), timeMax: max.toISOString(),
      singleEvents: "true", orderBy: "startTime", maxResults: "2500",
      fields: "nextPageToken,items(summary,start,eventType)",
    });
    if (page) q.set("pageToken", page);
    const r = await google(`/calendar/v3/calendars/primary/events?${q}`);
    items.push(...(r.items ?? []));
    page = r.nextPageToken ?? "";
  } while (page);
  const seen = new Set<string>();
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  return items
    .filter((e) => e.start?.date && e.start.date >= today &&
      (e.eventType === "birthday" || /anniv|birthday|🎂/i.test(e.summary ?? "")))
    .map((e) => ({ date: e.start.date, title: String(e.summary ?? "").replace(/^(🎂\s*)?(anniversaire|anniv\.?)\s*(de\s+|d['’]\s*)?/i, "").trim() || e.summary }))
    .filter((e) => { const k = e.date + e.title; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((x, y) => x.date.localeCompare(y.date))
    .slice(0, 5);
}

async function events() {
  const cals = ((await google("/calendar/v3/users/me/calendarList?fields=items(id,summary,summaryOverride,backgroundColor,selected)")).items ?? [])
    .filter((c: any) => c.selected !== false && !/#weeknum@/.test(c.id));
  const start = new Date(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }) + "T00:00:00+01:00");
  const end = new Date(start.getTime() + 7 * 864e5);
  const lists = await Promise.all(cals.map(async (c: any) => {
    const q = new URLSearchParams({
      timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: "true", orderBy: "startTime",
      maxResults: "100", fields: "items(summary,start,end,eventType,status)",
    });
    const r = await google(`/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${q}`);
    return (r.items ?? []).filter((e: any) => e.status !== "cancelled").map((e: any) => ({
      title: e.summary ?? "(sans titre)",
      allDay: !!e.start?.date,
      start: e.start?.date ?? e.start?.dateTime,
      end: e.end?.date ?? e.end?.dateTime,
      birthday: e.eventType === "birthday" || /anniv|birthday|🎂/i.test(e.summary ?? ""),
      color: c.backgroundColor ?? null,
      calendar: c.summaryOverride ?? c.summary,
    }));
  }));
  return lists.flat().sort((a, b) => String(a.start).localeCompare(String(b.start)));
}

async function tasks() {
  const lists = (await google("/tasks/v1/users/@me/lists")).items ?? [];
  const out: unknown[] = [];
  for (const l of lists) {
    const t = await google(`/tasks/v1/lists/${l.id}/tasks?showCompleted=false&maxResults=50`);
    for (const x of t.items ?? []) {
      if (!x.title?.trim()) continue;
      out.push({ list: l.id, listTitle: l.title, id: x.id, title: x.title, due: x.due?.slice(0, 10) ?? null });
    }
  }
  return out.sort((a: any, b: any) => (a.due ?? "9999").localeCompare(b.due ?? "9999")).slice(0, 12);
}

// ---------- Freebox ----------
let fbxClient: Deno.HttpClient | undefined;
async function fbx(path: string, init: RequestInit = {}, session?: string) {
  fbxClient ??= Deno.createHttpClient({ caCerts: [FREEBOX_CA] });
  const r = await fetch(FREEBOX + path, {
    ...init, client: fbxClient,
    headers: { "Content-Type": "application/json", ...(session ? { "X-Fbx-App-Auth": session } : {}) },
  } as RequestInit);
  const txt = await r.text();
  let d: any;
  try { d = JSON.parse(txt); } catch { throw new Error(`Freebox HTTP ${r.status} ${path.slice(0, 60)} : ${txt.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 120)}`); }
  if (!d.success) throw new Error(`Freebox : ${d.error_code ?? r.status}`);
  // (les erreurs de session sont « auth_required » / « invalid_session » : seules celles-là justifient une reconnexion)
  return d.result;
}
async function hmacSha1(key: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
let fbxSession = "";
let fbxLogin: Promise<void> | null = null;
// Reconnexion SEULEMENT si la session a expiré (sinon la Freebox bloque : « Limite de connexion dépassée »)
const AUTH_ERR = /auth_required|invalid_session|invalid_token|HTTP 403/;
async function ensureFbx(force = false) {
  if (fbxSession && !force) return;
  fbxLogin ??= (async () => {
    const { challenge } = await fbx("/login/");
    const s = await fbx("/login/session/", {
      method: "POST",
      body: JSON.stringify({ app_id: FREEBOX_APP_ID, password: await hmacSha1(env("FREEBOX_APP_TOKEN"), challenge) }),
    });
    fbxSession = s.session_token;
  })().finally(() => { fbxLogin = null; });
  await fbxLogin;
}
async function fbxPost(path: string, body: unknown) {
  await ensureFbx();
  const go = () => fbx(path, { method: "POST", body: JSON.stringify(body) }, fbxSession);
  try { return await go(); } catch (e) { if (!AUTH_ERR.test((e as Error).message)) throw e; await ensureFbx(true); return go(); }
}
// Appel avec session ; reconnexion une fois si la session a expiré
async function fbxAuth(path: string) {
  await ensureFbx();
  try { return await fbx(path, {}, fbxSession); }
  catch (e) { if (!AUTH_ERR.test((e as Error).message)) throw e; await ensureFbx(true); return fbx(path, {}, fbxSession); }
}
async function box() {
  const [c, hosts, aps] = await Promise.all([fbxAuth("/connection/"), fbxAuth("/lan/browser/pub/"), fbxAuth("/wifi/ap/")]);
  // Stations Wi-Fi de chaque point d'accès : indiquent la clé utilisée (principale ou invité)
  const stations = (await Promise.all((aps ?? []).map((a: any) => fbxAuth(`/wifi/ap/${a.id}/stations/`).catch(() => []))))
    .flat().filter(Boolean);
  const guestMacs = new Set(stations
    .filter((st: any) => st.custom_key_id > 0 || st.access_type === "net_only")
    .map((st: any) => String(st.mac).toUpperCase()));
  const active = (hosts ?? []).filter((h: any) => h.active && h.host_type !== "freebox_wifi");
  const devices = active.map((h: any) => {
    const wi = h.access_point?.wifi_information ?? {};
    return {
      id: String(h.id ?? h.l2ident?.id ?? ""),          // identifiant stable (adresse MAC) pour la surveillance
      first: h.first_activity ?? null,                   // première fois vu par la Freebox (secondes)
      name: h.primary_name || h.default_name || h.vendor_name || "Appareil inconnu",
      named: !!h.primary_name_manual,
      type: h.host_type,
      vendor: h.vendor_name || null,
      link: h.access_point?.connectivity_type ?? "ethernet",
      band: wi.band ?? null,
      signal: wi.signal ?? null,
      via: h.access_point?.type === "repeater" ? "répéteur" : null,
      guest: guestMacs.has(String(h.l2ident?.id).toUpperCase()),
    };
  }).sort((a: any, b: any) => (b.named - a.named) || a.name.localeCompare(b.name, "fr"));
  return {
    state: c.state, media: c.media,
    down: c.rate_down, up: c.rate_up, maxDown: c.bandwidth_down, maxUp: c.bandwidth_up,
    devices: devices.length,
    main: devices.filter((d: any) => !d.guest),
    guest: devices.filter((d: any) => d.guest),
  };
}

async function wifi() {
  const [bss, keys] = await Promise.all([fbxAuth("/wifi/bss/"), fbxAuth("/wifi/custom_key/")]);
  // La Freebox masque la clé invité (********) sans le droit « réglages » :
  // on prend alors le mot de passe saisi par l'utilisateur dans le secret GUEST_WIFI_PASSWORD.
  const guest = (keys ?? [])[0];
  const ssid = (bss ?? []).map((b: any) => b.config?.ssid).find(Boolean);
  const raw = guest?.params?.key ?? guest?.key ?? "";
  const password = raw && !/^\*+$/.test(raw) ? raw : env("GUEST_WIFI_PASSWORD");
  if (!guest || !ssid) return null;
  if (!password) return { ssid, password: null, description: guest.params?.description ?? "", remaining: guest.remaining ?? null, svg: null };
  const esc = (v: string) => v.replace(/([\\;,:"])/g, "\\$1");
  const text = `WIFI:T:WPA;S:${esc(ssid)};P:${esc(password)};;`;
  const svg = await QRCode.toString(text, { type: "svg", margin: 1, color: { dark: "#000000", light: "#ffffff" } });
  return { ssid, password, description: guest.params?.description ?? "", remaining: guest.remaining ?? null, svg };
}

// ---------- Assistant vocal « Alfred » (cerveau : Gemini, gratuit) ----------
// Secret GEMINI_API_KEY (Google AI Studio, compte Google dédié de la maison). Modèle réglable : GEMINI_MODEL.
// Actualité gratuite : titres franceinfo (RSS), ajoutés seulement quand la question en parle
async function news(q: string) {
  if (!/actu|nouvelle|info|politique|monde|journal|gouvernement|élection|economi|sport/i.test(q)) return "";
  const feeds = /politique|gouvernement|élection/i.test(q) ? ["politique", "titres"] : /sport/i.test(q) ? ["sports", "titres"] : ["titres", "monde"];
  const items: string[] = [];
  for (const f of feeds) {
    try {
      const x = await (await fetch(`https://www.francetvinfo.fr/${f}.rss`)).text();
      for (const m of x.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/g)) {
        items.push(`- ${m[1].trim()} : ${m[2].replace(/<[^>]+>/g, "").trim().slice(0, 200)}`);
        if (items.length >= 12) break;
      }
    } catch { /* flux indisponible */ }
  }
  return items.length ? `\nTitres franceinfo du moment :\n${items.join("\n")}` : "";
}

// ---------- Agenda et tâches pour Alfred : lire, ajouter, cocher, déplacer (JAMAIS supprimer) ----------
const TZ = "Europe/Paris";
const parisNow = () => new Date().toLocaleString("sv-SE", { timeZone: TZ }).replace(" ", "T").slice(0, 16);
async function agendaFor() {
  const start = new Date(); start.setHours(start.getHours() - 2);
  const end = new Date(start.getTime() + 14 * 864e5);
  const q = new URLSearchParams({ timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "60", fields: "items(id,summary,start,end,status,eventType)" });
  const prim = ((await google(`/calendar/v3/calendars/primary/events?${q}`)).items ?? [])
    .filter((e: any) => e.status !== "cancelled" && e.eventType !== "birthday")
    .map((e: any, i: number) => ({ ref: `E${i + 1}`, id: e.id, title: e.summary ?? "(sans titre)", start: e.start?.dateTime ?? e.start?.date, end: e.end?.dateTime ?? e.end?.date, allDay: !!e.start?.date }));
  const others = (await events().catch(() => [])).filter((e: any) => !e.birthday && !prim.some((p: any) => p.title === e.title && p.start === e.start));
  const lists = (await google("/tasks/v1/users/@me/lists")).items ?? [];
  const tk: any[] = [];
  for (const l of lists) {
    const t = await google(`/tasks/v1/lists/${l.id}/tasks?showCompleted=false&maxResults=50`);
    for (const x of t.items ?? []) if (x.title?.trim()) tk.push({ ref: `T${tk.length + 1}`, list: l.id, listTitle: l.title, id: x.id, title: x.title, due: x.due?.slice(0, 10) ?? null });
  }
  return { prim, others, tasks: tk, lists: lists.map((l: any) => ({ id: l.id, title: l.title })) };
}
const fmt = (v: string) => v?.length > 10 ? new Date(v).toLocaleString("fr-FR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : new Date(v + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
// ---------- Recherche web gratuite (DuckDuckGo Lite) ----------
const SEARCH_DECL = { name: "recherche_web", description: "Chercher sur Internet une information récente ou que tu ne connais pas (horaires, prix, résultats, faits, actualité précise…).", parameters: { type: "OBJECT", properties: { requete: { type: "STRING", description: "Requête courte, en français" } }, required: ["requete"] } };
async function webSearch(q: string) {
  const strip = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  if (env("TAVILY_API_KEY")) { // Tavily : 1 000 recherches/mois gratuites, fait pour les assistants
    try {
      const d = await fetch("https://api.tavily.com/search", { method: "POST", signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("TAVILY_API_KEY")}` },
        body: JSON.stringify({ query: q, max_results: 5, include_answer: true, search_depth: "basic" }) }).then((r) => r.json());
      const res = [d.answer ? `Synthèse : ${d.answer}` : "", ...(d.results ?? []).map((x: any) => `- ${x.title} : ${String(x.content ?? "").slice(0, 400)}`)].filter(Boolean).join("\n");
      if (res) return res;
    } catch (e) { console.log("tavily", (e as Error).message); }
  }
  try { // secours : Wikipédia
    const d = await fetch("https://fr.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=3&srsearch=" + encodeURIComponent(q), { signal: AbortSignal.timeout(6000) }).then((r) => r.json());
    return (d.query?.search ?? []).map((x: any) => `- ${x.title} (Wikipédia) : ${strip(x.snippet)}`).join("\n") || "Aucun résultat.";
  } catch { return "Recherche indisponible."; }
}

// ---------- Voix Microsoft (voix neuronales « Edge », gratuites) ----------
// Réécrit à partir de la bibliothèque Python edge-tts 7.4.2 (drm.py, communicate.py) :
// jeton Sec-MS-GEC v2 = « CS64 » + SHA-256 maison, recalculé toutes les 5 min, puis WebSocket vers le service.
const EDGE_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const EDGE_VERSION = "2-143.0.3650.75";
const RC = [0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01,
  0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174, 0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F,
  0x4A7484AA, 0x5CB0A9DC, 0x76F988DA, 0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
  0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B, 0xC24B8B70,
  0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070, 0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A,
  0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2];
const SHA_INITIAL = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19];
const SHA_STATE = [0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2];
const SHA_SCHEDULE = [0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6, 0xF0C31573,
  0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564];
const SHA_ADJ = 0xC9DC06A7, SIG0_ADJ = 0x059C0B80, SIG1_ADJ = 0x000B92C0;
const BLOCK_K = [...RC.slice(0, 14), SHA_ADJ, ...RC.slice(15)];
const CS64_COEF = [[0xE82E91B1, 0xB32700D0], [0x44DE24C6, 0x88DFF51D], [0x3BEB65BC, 0x29514038], [0xC89C5933, 0xB328CBDF],
  [0x8D1EC211, 0xD405B4D5], [0x314EF5D5, 0x26E55F3C], [0xE92491B1, 0x607801C6], [0xF0A5B9D5, 0x82B2C1FB], [0x06064CF3, 0xFA51A3DA],
  [0xDA79FA60, 0x207CC464], [0xBED20560, 0x3C3C74F3], [0x89F9C9F8, 0xD2D14B61], [0x35FA38C6, 0xBB04A2C1], [0xCB49E3C6, 0xC5626167]];
const CS64_FACTOR = 0x82893933, CS64_ADJ0 = 0xF2F90B1A, CS64_ADJ1 = 0x0B1A0000;
const u = (x: number) => x >>> 0;
const mul = (a: number, b: number) => Math.imul(a, b) >>> 0;
const rotr = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;
const rol16 = (x: number) => ((x << 16) | (x >>> 16)) >>> 0;
const sig0 = (v: number) => u(rotr(v, 7) ^ rotr(v, 18) ^ (v >>> 3));
const sig1 = (v: number) => u(rotr(v, 17) ^ rotr(v, 19) ^ (v >>> 10));
function shaRounds(state: number[], w: number[], first: number) {
  const K = first === 14 ? BLOCK_K : RC;
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = first; i < 64; i++) {
    const t1 = u(h + u(rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + u(g ^ (e & (f ^ g))) + K[i] + w[i]);
    const t2 = u(u(rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + u((a & b) | (c & (a | b))));
    h = g; g = f; f = e; e = u(d + t1); d = c; c = b; b = a; a = u(t1 + t2);
  }
  return [a, b, c, d, e, f, g, h];
}
function expand(w: number[], from: number) { for (let i = from; i < 64; i++) w.push(u(sig1(w[i - 2]) + w[i - 7] + sig0(w[i - 15]) + w[i - 16])); }
function shaInit(d7: Uint8Array) {
  const w = [...Array(14).fill(0), u((d7[0] << 16) | (d7[1] << 8) | d7[2]), u((d7[3] << 24) | (d7[4] << 16) | (d7[5] << 8) | d7[6])];
  for (let i = 16; i < 30; i++) {
    let v = SHA_SCHEDULE[i - 16];
    if (i - 2 >= 14) v += i === 16 ? u(sig1(w[i - 2]) ^ SIG1_ADJ) : sig1(w[i - 2]);
    if (i - 7 >= 14) v += w[i - 7];
    if (i - 15 >= 14) v += i === 29 ? u(sig0(w[i - 15]) ^ SIG0_ADJ) : sig0(w[i - 15]);
    w.push(u(v));
  }
  w.push(u(sig1(w[28]) + w[23] + sig0(w[15]) + w[14] + SHA_ADJ - RC[14]));
  expand(w, 31);
  const work = shaRounds(SHA_STATE, w, 14);
  return SHA_INITIAL.map((x, i) => u(x + work[i]));
}
function shaDigest(data: Uint8Array) {
  const length = 57 + data.length, pad = ((55 - length) % 64 + 64) % 64;
  const p = new Uint8Array(data.length - 7 + 1 + pad + 8);
  p.set(data.subarray(7)); p[data.length - 7] = 0x80;
  new DataView(p.buffer).setBigUint64(p.length - 8, BigInt(length * 8));
  let state = shaInit(data.subarray(0, 7));
  const dv = new DataView(p.buffer);
  for (let o = 0; o < p.length; o += 64) {
    const w: number[] = []; for (let k = 0; k < 16; k++) w.push(dv.getUint32(o + k * 4));
    expand(w, 16);
    const work = shaRounds(state, w, 0);
    state = state.map((x, i) => u(x + work[i]));
  }
  const out = new Uint8Array(32), ov = new DataView(out.buffer);
  state.forEach((x, i) => ov.setUint32(i * 4, x));
  return out;
}
function cs64(data: Uint8Array, digest: Uint8Array) {
  const dv = new DataView(digest.buffer, digest.byteOffset);
  const ka = u(dv.getUint32(0, true) | 1), kb = u(dv.getUint32(4, true) | 1);
  const fac = [mul(ka, CS64_FACTOR), mul(kb, CS64_FACTOR)];
  const terms = CS64_COEF.map(([c], i) => mul(c, fac[i % 2])), offs = CS64_COEF.map(([, o]) => o);
  const raw = new Uint8Array(1 + data.length + 3); raw.set(data, 1);
  const n = Math.ceil((1 + data.length) / 4), rv = new DataView(raw.buffer), words: number[] = [];
  for (let i = 0; i < n; i++) words.push(rv.getUint32(i * 4, true));
  if (words.length % 2) words.push(0);
  words.forEach((wd, i) => {
    let term = mul(wd, i % 2 === 0 ? ka : kb), off = mul(rol16(wd), i % 2 === 0 ? 0xEF0569FB : 0xC31713DB);
    if (i === 0) { term = u(term + mul(CS64_ADJ0, fac[0])); off = u(off + CS64_ADJ1); }
    terms.push(term); offs.push(off);
  });
  let swapAcc = 0, swapLast = 0, st = 0, acc = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1];
    let t = rol16(u(offs[i] + x)), q = mul(t, 0x76F50F34);
    swapAcc = u(swapAcc + u(mul(rol16(q), 0xC3EFEA97) + q));
    t = rol16(u(offs[i + 1] + y)); q = mul(t, 0x1881CE3C);
    swapLast = u(mul(rol16(q), 0x35BD1EC9) + q);
    swapAcc = u(swapAcc + swapLast);
    st = u(mul(st, ka) + x);
    st = mul(rol16(st), 0xCF98B111); st = mul(rol16(st), 0x87085B9F); st = mul(rol16(st), 0x12CEB96D); st = mul(rol16(st), 0x257E1D83);
    acc = u(acc + st);
    t = u(mul(st, kb) + y); t = mul(rol16(t), 0xA27416F5); t = mul(rol16(t), 0xD38396FF);
    st = mul(rol16(mul(rol16(t), 0x7C932B89)), 0xBFA49F69);
    acc = u(acc + st);
  }
  return [u(swapLast ^ st), u(swapAcc ^ acc)];
}
const hex = (b: Uint8Array) => [...b].map((x: number) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
function edgeToken(unix: number = Date.now() / 1000) {
  let t = unix + 11644473600; t -= t % 300; t *= 1e9 / 100;
  const data = new TextEncoder().encode(BigInt(t).toString() + EDGE_TOKEN);
  const dg = shaDigest(data), [c0, c1] = cs64(data, dg);
  const cb = new Uint8Array(8), cv = new DataView(cb.buffer); cv.setUint32(0, c0, true); cv.setUint32(4, c1, true);
  return `${hex(cb)}-${hex(dg)}`;
}

const EDGE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
// Le service exige l'en-tête User-Agent d'Edge (testé : sans lui → 403). Deno accepte des en-têtes sur WebSocket ;
// sinon on essaie WebSocketStream.
let edgeMode = ""; // méthode qui a marché (diagnostic)
function edgeUrl() {
  const id = crypto.randomUUID().replaceAll("-", "");
  return `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${EDGE_TOKEN}&ConnectionId=${id}&Sec-MS-GEC=${edgeToken()}&Sec-MS-GEC-Version=${EDGE_VERSION}`;
}
function edgeMessages(text: string, voice: string, rate: string) {
  const date = new Date().toUTCString().replace("GMT", "GMT+0000 (Coordinated Universal Time)");
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return [
    `X-Timestamp:${date}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`,
    `X-RequestId:${crypto.randomUUID().replaceAll("-", "")}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${date}Z\r\nPath:ssml\r\n\r\n<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='fr-FR'><voice name='${voice}'><prosody pitch='+0Hz' rate='${rate}' volume='+0%'>${esc}</prosody></voice></speak>`,
  ];
}
function edgeAudio(b: Uint8Array): Uint8Array | null {
  const hl = (b[0] << 8) | b[1];
  return new TextDecoder().decode(b.subarray(2, 2 + hl)).includes("Path:audio") ? b.subarray(2 + hl) : null;
}
const joinBytes = (chunks: Uint8Array[]) => { const n = chunks.reduce((a, c) => a + c.length, 0), out = new Uint8Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; } return out; };
// Client WebSocket minimal (RFC 6455) au-dessus d'une connexion TLS brute, pour pouvoir envoyer l'en-tête User-Agent.
// io : { write(u8): Promise<void>, read(): Promise<Uint8Array|null>, close(): void }
async function rawWsSession(io: { write(u: Uint8Array): Promise<unknown>; read(): Promise<Uint8Array | null>; close(): void }, host: string, path: string, headers: Record<string, string>, messages: string[], onFrame: (f: string | Uint8Array) => boolean) {
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const req = `GET ${path} HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n`
    + Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join("") + "\r\n";
  await io.write(new TextEncoder().encode(req));
  let buf = new Uint8Array(0);
  const more = async () => { const c = await io.read(); if (!c) throw new Error("connexion fermée"); const n = new Uint8Array(buf.length + c.length); n.set(buf); n.set(c, buf.length); buf = n; };
  // réponse HTTP 101
  let end;
  while ((end = findCRLF2(buf)) < 0) await more();
  const head = new TextDecoder().decode(buf.subarray(0, end));
  if (!/^HTTP\/1\.1 101/.test(head)) throw new Error("refus : " + head.split("\r\n")[0]);
  buf = buf.subarray(end + 4);
  for (const m of messages) await io.write(frame(new TextEncoder().encode(m), 1));
  // trames du serveur (non masquées) ; fragments réassemblés
  let frag: Uint8Array | null = null, fragOp = 0;
  while (true) {
    while (buf.length < 2) await more();
    const fin = buf[0] & 0x80, op = buf[0] & 0x0f;
    let len = buf[1] & 0x7f, off = 2;
    if (len === 126) { while (buf.length < 4) await more(); len = (buf[2] << 8) | buf[3]; off = 4; }
    else if (len === 127) { while (buf.length < 10) await more(); len = Number(new DataView(buf.buffer, buf.byteOffset + 2, 8).getBigUint64(0)); off = 10; }
    while (buf.length < off + len) await more();
    const payload = buf.slice(off, off + len);
    buf = buf.subarray(off + len);
    if (op === 8) return; // fermeture
    if (op === 9) { await io.write(frame(payload, 10)); continue; } // ping → pong
    if (op === 10) continue;
    let data = payload, kind = op;
    if (op === 0) { const n = new Uint8Array(frag!.length + payload.length); n.set(frag!); n.set(payload, frag!.length); frag = n; if (!fin) continue; data = frag!; kind = fragOp; frag = null; }
    else if (!fin) { frag = payload; fragOp = op; continue; }
    if (onFrame(kind === 1 ? new TextDecoder().decode(data) : data)) { try { await io.write(frame(new Uint8Array(0), 8)); } catch { /* */ } return; }
  }
}
function findCRLF2(b: Uint8Array) { for (let i = 0; i + 3 < b.length; i++) if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) return i; return -1; }
function frame(payload: Uint8Array, op: number) { // trame client : masquée
  const len = payload.length, mask = crypto.getRandomValues(new Uint8Array(4));
  const hl = len < 126 ? 2 : len < 65536 ? 4 : 10, out = new Uint8Array(hl + 4 + len);
  out[0] = 0x80 | op;
  if (len < 126) out[1] = 0x80 | len;
  else if (len < 65536) { out[1] = 0x80 | 126; out[2] = len >> 8; out[3] = len & 255; }
  else { out[1] = 0x80 | 127; new DataView(out.buffer).setBigUint64(2, BigInt(len)); }
  out.set(mask, hl);
  for (let i = 0; i < len; i++) out[hl + 4 + i] = payload[i] ^ mask[i & 3];
  return out;
}

// Supabase (Deno) : son WebSocket n'accepte pas d'en-têtes → connexion TLS brute + WebSocket écrit à la main
async function edgeTts(text: string, voice: string, rate: string): Promise<Uint8Array> {
  const host = "speech.platform.bing.com";
  const conn = await Deno.connectTls({ hostname: host, port: 443 });
  const io = {
    write: (u: Uint8Array) => conn.write(u),
    read: async () => { const b = new Uint8Array(65536); const n = await conn.read(b); return n === null ? null : b.subarray(0, n); },
    close: () => { try { conn.close(); } catch { /* */ } },
  };
  const id = crypto.randomUUID().replaceAll("-", "");
  const path = `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${EDGE_TOKEN}&ConnectionId=${id}&Sec-MS-GEC=${edgeToken()}&Sec-MS-GEC-Version=${EDGE_VERSION}`;
  const chunks: Uint8Array[] = [];
  const timer = setTimeout(() => io.close(), 10000);
  try {
    await rawWsSession(io, host, path, { "User-Agent": EDGE_UA, Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold", Pragma: "no-cache", "Cache-Control": "no-cache" },
      edgeMessages(text, voice, rate), (f) => {
        if (typeof f === "string") return f.includes("Path:turn.end");
        const a = edgeAudio(f); if (a) chunks.push(a);
        return false;
      });
  } catch (e) { throw new Error("voix Microsoft : " + (e as Error).message); }
  finally { clearTimeout(timer); io.close(); }
  const out = joinBytes(chunks);
  if (!out.length) throw new Error("voix Microsoft : aucun son");
  edgeMode = "tls";
  return out;
}
const b64 = (u8: Uint8Array) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };

// ---------- Cinéma : où regarder un film, une série, un animé (catalogues FR, via JustWatch) ----------
// Plateformes que les ordinateurs ont le droit d'ouvrir (services légaux) : le lien doit venir de l'une d'elles.
// plateformes utilisées par le foyer (Luka, 23/12) : france.tv, Netflix, M6+, TF1+ (+ YouTube pour Alfred)
const STREAM_HOSTS = /^https:\/\/([\w-]+\.)*(tf1\.fr|tf1plus\.fr|m6\.fr|m6plus\.fr|6play\.fr|france\.tv|netflix\.com|youtube\.com)(\/|$)/;
async function cine(q: string) {
  const query = `query S($q:String!,$c:Country!,$l:Language!){popularTitles(country:$c,first:5,filter:{searchQuery:$q}){edges{node{objectType content(country:$c,language:$l){title originalReleaseYear posterUrl fullPath shortDescription} offers(country:$c,platform:WEB){monetizationType standardWebURL package{clearName}}}}}}`;
  const d = await fetch("https://apis.justwatch.com/graphql", {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify({ operationName: "S", variables: { q: q.slice(0, 120), c: "FR", l: "fr" }, query }),
  }).then((r) => r.json());
  return (d?.data?.popularTitles?.edges ?? []).map((e: any) => {
    const n = e.node, c = n.content ?? {};
    const group = (types: string[]) => {
      const seen = new Set<string>(), out: { nom: string; lien: string }[] = [];
      for (const o of n.offers ?? []) {
        const nom = String(o.package?.clearName ?? ""), lien = String(o.standardWebURL ?? "");
        if (!types.includes(o.monetizationType) || seen.has(nom) || !lien) continue;
        seen.add(nom); out.push({ nom, lien });
      }
      return out;
    };
    return {
      titre: c.title, annee: c.originalReleaseYear, type: n.objectType === "SHOW" ? "série" : "film",
      affiche: c.posterUrl ? "https://images.justwatch.com" + String(c.posterUrl).replace("{profile}", "s332").replace("{format}", "webp") : "",
      fiche: c.fullPath ? "https://www.justwatch.com" + c.fullPath : "", resume: String(c.shortDescription ?? "").slice(0, 300),
      gratuit: group(["FREE", "ADS"]).filter((o: any) => FREE_OK.test(o.nom)), abonnement: group(["FLATRATE", "FLATRATE_AND_BUY"]), location: group(["RENT", "BUY"]),
    };
  });
}
// Plateformes gratuites retenues par Luka (23/12) : france.tv, TF1+, M6+ (+ Netflix, notre abonnement).
const FREE_OK = /france\s*\.?\s*tv|tf1|m6|6play/i;
// Seulement ce que le foyer peut regarder : les offres gratuites + les abonnements qu'on a (liste envoyée par le téléphone).
const cineText = (L: any[], owned: string[]) => {
  const mine = (o: any) => owned.some((n) => o.nom.toLowerCase().startsWith(n.toLowerCase()));
  return L.length ? L.map((f) => {
    const ok = [...f.gratuit.map((o: any) => `${o.nom} (gratuit) ${o.lien}`), ...f.abonnement.filter(mine).map((o: any) => `${o.nom} (notre abonnement) ${o.lien}`)];
    return `- ${f.titre} (${f.type}, ${f.annee}) : ${ok.length ? ok.join(" ; ") : "PAS disponible sur nos services (ni gratuit, ni dans nos abonnements)"}`;
  }).join("\n") : "Aucun résultat.";
};
const FILM_DECL = { name: "cherche_film", description: "Chercher où regarder légalement un film, une série ou un animé en France (gratuit, abonnement, location), avec les liens.", parameters: { type: "OBJECT", properties: { titre: { type: "STRING", description: "Titre du film / de la série / de l'animé" } }, required: ["titre"] } };

const PAGE_DECL = { name: "aller_page", description: "Afficher une page du tableau de bord (quand on te demande de montrer, mettre, retourner sur une page ou un sujet).", parameters: { type: "OBJECT", properties: { page: { type: "STRING", enum: ["Accueil", "Trafic", "Agenda", "Maison", "Réseau", "Débit", "Repas", "Cinéma", "Nos films"], description: "Nos films = le catalogue de notre disque dur ; Cinéma = plateformes gratuites et recherche « où regarder » ; Accueil = heure, météo, tenue ; Trafic = TCL ; Agenda = rendez-vous ; Maison = Freebox, Fire TV ; Réseau = Wi-Fi, appareils ; Débit = test de débit, latence, trafic en direct ; Repas = ce soir, menu de la semaine" } }, required: ["page"] } };

const PHONE_DECL = { name: "action_telephone", description: "Agir sur le téléphone du tableau de bord : minuteur, alarme ou rappel sonore à une heure précise (ex. « 15 min avant le prochain bus » : calcule l'heure à partir des passages du bus fournis), radio ou musique YouTube (lancer, arrêter, volume — radio_stop arrête aussi YouTube), volume de ta voix, annuler les minuteurs ; et les ordinateurs de la maison : video_ordi lance une vidéo YouTube en plein écran sur un ordinateur, ordi le pilote (pause, lecture, son, fermer la vidéo, allumer).", parameters: { type: "OBJECT", properties: {
  type: { type: "STRING", enum: ["minuteur", "alarme", "annuler_minuteurs", "radio", "youtube", "radio_stop", "volume_radio", "volume_voix", "video_ordi", "ordi", "film_ordi", "film_disque", "appli_tele"] },
  appli: { type: "STRING", enum: ["netflix", "francetv", "m6", "tf1"], description: "appli_tele : ouvrir cette appli sur la télé du salon (« mets Netflix sur la télé », « ouvre TF1+ à la télé »)" },
  titre: { type: "STRING", description: "film_disque : le titre EXACT d'un film ou d'une série de la liste « Nos films … sur le disque » (pour une série, l'épisode suivant est lancé)" },
  lien: { type: "STRING", description: "film_ordi : le lien EXACT d'une offre trouvée par cherche_film (ou listée dans « Derniers films trouvés ») à ouvrir en plein écran sur l'ordinateur, ou dans l'appli de la télé si cible = salon" },
  cible: { type: "STRING", enum: ["fixe", "portable", "salon"], description: "salon = la télé du salon (Fire TV, « la télé », « le salon ») : pour film_disque (nos films du disque), film_ordi (un film de Netflix, france.tv, M6+, TF1+ ouvert dans l'appli de la télé), appli_tele, et les commandes pause/lecture/avancer/reculer/fermer qui suivent (le volume de la télé se règle à la télécommande) ; video_ordi/ordi : portable = le PC portable de Luka (« le PC », « l'ordi », « l'ordi portable », « le laptop ») : c'est le choix PAR DÉFAUT ; fixe = le PC fixe au-dessus du tableau de bord, seulement si on dit « le fixe » (il n'a pas de haut-parleurs). « Mon portable » tout court ou « le téléphone » = le téléphone, pas un ordinateur." },
  commande: { type: "STRING", enum: ["pause", "lecture", "avancer", "reculer", "plus_fort", "moins_fort", "couper_son", "remettre_son", "regler_volume", "fermer", "allumer"], description: "ordi : ce qu'il faut faire sur l'ordinateur. couper_son = muet ; remettre_son = enlever le muet (« démute », « découpe le son », « remets le son ») ; avancer/reculer = avancer ou reculer de 10 secondes dans la vidéo ; regler_volume = mettre le son à un niveau précis (champ niveau en % : « à la moitié » = 50) ; fermer = fermer la vidéo." },
  recherche: { type: "STRING", description: "video_ordi : la vidéo à chercher sur YouTube (« bande-annonce Dune 2 », « dernier épisode de Popcorn »). youtube : ce qu'il faut chercher (artiste, titre, album, ambiance précise : « Daft Punk Around the World », « playlist jazz manouche »). radio = un style général (jazz, rock…) ; youtube = un artiste, un morceau, un album ou une demande précise." },
  secondes: { type: "INTEGER", description: "minuteur : durée en secondes" },
  heure: { type: "STRING", description: "alarme : HH:MM, heure de Paris (aujourd'hui, ou demain si l'heure est passée)" },
  libelle: { type: "STRING", description: "minuteur/alarme : ce qu'il faut rappeler, très court (ex. « partir pour le bus »)" },
  station: { type: "STRING", description: "radio : style ou nom (jazz, rock, classique, calme, électro, FIP, Radio Paradise…)" },
  niveau: { type: "INTEGER", description: "volume : niveau voulu en % (0 à 100)" },
  sens: { type: "STRING", enum: ["plus", "moins", "normal"], description: "volume : sans niveau précis" } }, required: ["type"] } };

const TOOLS = [{ functionDeclarations: [
  { name: "add_event", description: "Ajouter un événement dans l'agenda principal de Luka.", parameters: { type: "OBJECT", properties: {
    title: { type: "STRING" }, start: { type: "STRING", description: "Heure locale de Paris, AAAA-MM-JJTHH:MM, ou AAAA-MM-JJ si toute la journée" },
    end: { type: "STRING", description: "Même format que start. Si absent : 1 h après (ou même jour)." } }, required: ["title", "start"] } },
  { name: "move_event", description: "Déplacer un événement EXISTANT de l'agenda principal (référence E…) à un autre horaire.", parameters: { type: "OBJECT", properties: {
    ref: { type: "STRING" }, start: { type: "STRING", description: "Nouveau début, AAAA-MM-JJTHH:MM (Paris)" }, end: { type: "STRING", description: "Nouvelle fin (facultatif : garde la durée)" } }, required: ["ref", "start"] } },
  { name: "add_task", description: "Ajouter une tâche.", parameters: { type: "OBJECT", properties: {
    title: { type: "STRING" }, due: { type: "STRING", description: "Échéance AAAA-MM-JJ (facultatif)" } }, required: ["title"] } },
  { name: "complete_task", description: "Marquer une tâche existante (référence T…) comme faite.", parameters: { type: "OBJECT", properties: { ref: { type: "STRING" } }, required: ["ref"] } },
] }];
const plusHour = (v: string) => { const d = new Date(v + ":00Z"); d.setUTCHours(d.getUTCHours() + 1); return d.toISOString().slice(0, 16); };
const toLocal = (v: string) => new Date(v).toLocaleString("sv-SE", { timeZone: TZ }).replace(" ", "T").slice(0, 16);
// Transforme l'appel d'outil de Gemini en opération à confirmer (avec les vrais identifiants)
function fixYear(v: string) {
  if (!v || !/^\d{4}-\d{2}-\d{2}/.test(v)) return v;
  const today = parisNow().slice(0, 10), y = +today.slice(0, 4);
  let out = y + v.slice(4);
  if (out.slice(0, 10) < today) out = (y + 1) + v.slice(4);
  return v.slice(0, 4) === String(y) || v.slice(0, 4) === String(y + 1) ? v : out;
}
function planOp(call: any, ag: any) {
  const a = { ...(call.args ?? {}) };
  for (const k of ["start", "end", "due"]) if (a[k]) a[k] = fixYear(a[k]);
  if (call.name === "add_event") {
    const allDay = /^\d{4}-\d{2}-\d{2}$/.test(a.start);
    const end = a.end || (allDay ? a.start : plusHour(a.start));
    return { op: { kind: "add_event", title: a.title, start: a.start, end, allDay }, summary: `J'ajoute « ${a.title} » ${allDay ? "le " + fmt(a.start) : fmt(a.start + ":00+01:00").replace(/ à /, " de ") + " à " + end.slice(11)}.` };
  }
  if (call.name === "move_event") {
    const e = ag.prim.find((x: any) => x.ref === a.ref);
    if (!e || e.allDay) return null;
    const dur = new Date(e.end).getTime() - new Date(e.start).getTime();
    const end = a.end || toLocal(new Date(new Date(a.start + ":00+01:00").getTime() + dur).toISOString());
    return { op: { kind: "move_event", id: e.id, title: e.title, start: a.start, end }, summary: `Je déplace « ${e.title} » au ${fmt(a.start + ":00+01:00")}.` };
  }
  if (call.name === "add_task") {
    const list = ag.lists[0]?.id; if (!list) return null;
    return { op: { kind: "add_task", list, title: a.title, due: a.due ?? null }, summary: `J'ajoute la tâche « ${a.title} »${a.due ? " pour " + fmt(a.due) : ""}.` };
  }
  if (call.name === "complete_task") {
    const t = ag.tasks.find((x: any) => x.ref === a.ref); if (!t) return null;
    return { op: { kind: "complete_task", list: t.list, id: t.id, title: t.title }, summary: `Je coche la tâche « ${t.title} ».` };
  }
  return null;
}
// Exécution après le « oui » : seules ces 4 opérations existent, aucune suppression possible.
async function doOp(op: any) {
  const when = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) ? { date: v } : { dateTime: v + ":00", timeZone: TZ };
  if (op?.kind === "add_event") {
    const end = op.allDay ? new Date(new Date(op.end + "T12:00:00Z").getTime() + 864e5).toISOString().slice(0, 10) : op.end;
    await google("/calendar/v3/calendars/primary/events", { method: "POST", body: JSON.stringify({ summary: String(op.title).slice(0, 200), start: when(op.start), end: when(end) }) });
    return "C'est ajouté à ton agenda.";
  }
  if (op?.kind === "move_event") {
    await google(`/calendar/v3/calendars/primary/events/${encodeURIComponent(op.id)}`, { method: "PATCH", body: JSON.stringify({ start: when(op.start), end: when(op.end) }) });
    return "C'est déplacé.";
  }
  if (op?.kind === "add_task") {
    await google(`/tasks/v1/lists/${encodeURIComponent(op.list)}/tasks`, { method: "POST", body: JSON.stringify({ title: String(op.title).slice(0, 200), ...(op.due ? { due: op.due + "T00:00:00.000Z" } : {}) }) });
    return "Tâche ajoutée.";
  }
  if (op?.kind === "complete_task") {
    await google(`/tasks/v1/lists/${encodeURIComponent(op.list)}/tasks/${encodeURIComponent(op.id)}`, { method: "PATCH", body: JSON.stringify({ status: "completed" }) });
    return "C'est coché.";
  }
  throw new Error("opération refusée");
}

async function ask(body: any) {
  const keyG = env("GEMINI_API_KEY");
  if (!keyG) throw new Error("GEMINI_API_KEY manquant");
  // Du plus rapide au plus lent ; « think: 0 » coupe la réflexion (refusé par certains modèles → essai suivant).
  const q0 = String(body.question ?? "");
  const deep = q0.length > 220 || /\b(r[ée]fl[ée]chis|explique|pourquoi|compare|calcule|aide[- ]moi [àa]|organise|planifie|conseille|qu'est-ce que tu en penses|que me conseilles|r[ée]sous|d[ée]taille|analyse|strat[ée]gie|le mieux|meilleure? (fa[çc]on|option|solution))/i.test(q0);
  let films: any[] = [];
  const owned: string[] = (Array.isArray(body.services) ? body.services : []).map((x: unknown) => String(x).slice(0, 40)).slice(0, 15);
  const tries = [
    // Deux vitesses (choix de Luka) : conversation courante sans réflexion (réponse en ~1 s ; « flash » avec réflexion
    // mettait 7-9 s), réflexion seulement quand la demande en a besoin (le téléphone dit « je regarde ça » en attendant).
    // (flash-lite refuse thinkingBudget 0 → erreur 400 ; réglé par défaut il répond déjà en ~0,7 s)
    ...(deep ? [{ model: "gemini-flash-latest", think: true }] : []),
    ...(env("GEMINI_MODEL") ? [{ model: env("GEMINI_MODEL"), think: true }] : []),
    { model: "gemini-flash-lite-latest", think: true }, // ~0,7 s
    { model: "gemini-flash-latest", think: false },
  ];
  const history = (Array.isArray(body.history) ? body.history : []).slice(-6)
    .filter((m: any) => m && typeof m.text === "string" && (m.role === "user" || m.role === "model"))
    .map((m: any) => ({ role: m.role, parts: [{ text: m.text.slice(0, 2000) }] }));
  const question = String(body.question ?? "").slice(0, 1000);
  // Chemin rapide : le téléphone envoie directement le son (WAV base64) → un seul appel à Gemini qui transcrit ET répond.
  // « question » n'est alors que la transcription approximative du téléphone (Vosk), utile aux règles ci-dessous.
  const audio = typeof body.audio === "string" && body.audio.length < 2_000_000 ? body.audio : "";
  let heard: string | null = audio ? "" : null, heardMark = false; // heardMark : Gemini a bien écrit la ligne « ENTENDU: »
  const R = (o: any) => (heard === null ? o : heardMark ? { ...o, heard } : { ...o, heardMissing: true });
  let ctx = String(body.context ?? "").slice(0, 4000);
  if (!/qui te parle|qui parle/.test(ctx)) ctx = "On ne sait pas qui parle. " + ctx;
  const wantsAgenda = /agenda|rendez|rdv|créneau|creneau|demain|aujourd|semaine|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|soir|matin|heure|tâche|tache|faire|ajout|note|rappel|déplace|deplace|décale|decale|coche|prévu|prevu|occupé|libre|planning/i.test(question + " " + history.map((h: any) => h.parts[0].text).join(" "));
  const ag = wantsAgenda ? await agendaFor().catch(() => null) : null;
  const agendaText = ag ? [
    "Agenda principal de Luka (modifiable, références E…). Un événement « (journée) » n'a pas d'heure mais occupe le jour indiqué : lis bien son titre (« le soir », « midi »…) avant de dire qu'un moment est libre :", ...ag.prim.map((e: any) => `${e.ref} : ${e.title}, ${e.allDay ? fmt(e.start) + " (journée)" : fmt(e.start) + " → " + e.end.slice(11, 16)}`),
    "Autres agendas (lecture seule) :", ...ag.others.slice(0, 25).map((e: any) => `${e.title}, ${fmt(e.start)} (${e.calendar})`),
    "Tâches à faire (références T…) :", ...ag.tasks.map((t: any) => `${t.ref} : ${t.title}${t.due ? " (pour " + t.due + ")" : ""}`),
  ].join("\n") : "Agenda indisponible.";
  let system = `Tu t'appelles Alfred, l'assistant vocal (chaleureux, une touche de majordome mais TOUJOURS en tutoyant) du tableau de bord de la maison de Luka et Alexandrine, à Oullins (près de Lyon).
Le contexte indique qui te parle (Luka ou Alexandrine) : adresse-toi à cette personne, utilise son prénom de temps en temps (pas à chaque phrase). Si on ne sait pas qui parle, ne devine pas.
Tu tutoies. Tu réponds en français, à l'oral : 1 à 3 phrases courtes, naturelles, sans liste, sans markdown, sans émoji.
Tu as accès à Internet via l'outil recherche_web : utilise-le dès qu'il te manque une info (ne dis jamais que tu n'as pas accès à Internet). Résume les résultats à l'oral, sans lire les adresses web.
Pour l'actualité, appuie-toi sur les titres récents fournis, de façon neutre et équilibrée, en citant la source à l'oral si utile.
Informations du tableau de bord : ${ctx}${await news(question)}
Nous sommes le ${fmt(parisNow() + ":00+01:00")} (heure de Paris, ${parisNow()}).
${agendaText}
Pour ajouter, déplacer un événement, ajouter ou cocher une tâche, appelle l'outil correspondant (on demandera confirmation). Tu ne peux PAS supprimer : si on te le demande, dis-le gentiment.
Pour un minuteur, une alarme, un rappel sonore, la radio/musique ou un volume, appelle action_telephone : tu PEUX le faire, ne dis jamais le contraire. Mais SEULEMENT si la dernière phrase le demande explicitement (mets, lance, règle, coupe, enlève…) : une question (« dans combien de temps passe le bus ? », « tu as mis l'alarme ? ») appelle une réponse orale, jamais une action. Ne refais pas une action déjà faite plus tôt dans la conversation. Un FILM, une SÉRIE ou un ANIMÉ à regarder (« je veux regarder X », « mets X sur le PC ») : s'il est dans la liste « Nos films … sur le disque » du contexte (même écrit un peu autrement : « Spider-Man 3 » = « SpiderMan 3 »), c'est notre copie → action_telephone type film_disque (titre exact de la liste, cible portable par défaut), JAMAIS video_ordi ni cherche_film ; sinon d'abord cherche_film, puis, si on te demande de le lancer, action_telephone type film_ordi avec le lien exact d'une offre (gratuite de préférence ; jamais de site pirate). Une vidéo YouTube, une bande-annonce, ou n'importe quelle autre vidéo « sur le PC / l'ordi / l'écran / le portable » → video_ordi (jamais youtube, qui joue seulement le son sur le téléphone) ; une musique sans ordinateur mentionné → youtube ou radio sur le téléphone. Après une vidéo lancée sur un ordinateur, la suite de la conversation (« le son », « coupe », « pause », « monte », « à la moitié »…) concerne CET ordinateur (type ordi, même cible), pas le téléphone.
Les horaires des prochains bus sont dans les informations du tableau de bord : pour « dans combien de temps », calcule l'écart avec l'heure actuelle.
C'est une conversation : réponds naturellement, enchaîne sur ce qui vient d'être dit, et pose une question de relance seulement si c'est vraiment utile.
Les transcriptions de la voix peuvent contenir des erreurs : devine le sens le plus probable ; si vraiment c'est incompréhensible, demande de répéter.`;
  if (audio) system += `\n\nFORMAT OBLIGATOIRE (on te parle à voix haute, tu reçois le son) : la toute première ligne de ta réponse est TOUJOURS « ENTENDU: » suivi des paroles exactes de la personne, même si tu appelles un outil, même si tu réponds [silence]. Ensuite seulement ta réponse.`;
  const errs: string[] = [];
  const contents: any[] = [...history, { role: "user", parts: audio ? [
    { inlineData: { mimeType: "audio/wav", data: audio } },
    { text: `Ci-dessus : ce que la personne vient de te dire, à voix haute. Écoute bien le son. Commence TOUJOURS ta réponse par une ligne « ENTENDU: » suivie de ses paroles exactes, mot pour mot, en français (orthographe des noms propres seulement s'ils sont clairement prononcés : Alfred, Oullins, TCL, FIP, Freebox, PrepMyMeal ; rien après « ENTENDU: » s'il n'y a pas de parole compréhensible), puis, à la ligne, ta réponse (ou l'appel d'outil).` },
  ] : [{ text: question }] }];
  let searches = 0, noTools = false, forced = false, forcedAny = false;
  // Un ordre clair pour le téléphone (volume, radio, minuteur, alarme) : Gemini doit passer par l'outil,
  // sinon il lui arrive de répondre « c'est fait » sans rien faire.
  // « Mais sur la télé… » : la transcription confond souvent « mets » et « mais » en début de phrase
  const isOrder = (question: string) => (/(?<![\wÀ-ÿ])(mets|met|remets|monte|baisse|r[eè]gle|coupe|arr[eê]te|[ée]teins|lance|relance|ouvre|joue|passe|augmente|diminue|enl[eè]ve|retire|annule|programme|change)(?![\wÀ-ÿ])/i.test(question) || /^\W*mais\b.*(sur|à) (la t[ée]l[ée]|le pc|l'ordi|netflix)(?![\wÀ-ÿ])/i.test(question))
    && /(?<![\wÀ-ÿ])(volume|son|musique|radio|fip|jazz|paradise|minuteur|timer|alarme|r[ée]veil|rappel|sonne|fort|vid[ée]o|pc|ordi|ordinateur|[ée]cran|pause|film|s[ée]rie|[ée]pisode|anim[ée]|t[ée]l[ée]|tv|salon|disque|netflix|france\s*\.?\s*tv|tf1|m6)(?![\wÀ-ÿ])/i.test(question)
    && !/\?\s*$/.test(question.replace(/s'il te pla[iî]t\s*\??$/i, "").trim()) || /\b(tu peux|peux-tu|pourrais-tu)\b.*(?<![\wÀ-ÿ])(volume|son|musique|radio|minuteur|alarme|vid[ée]o|pc|ordi|ordinateur|t[ée]l[ée]|film|s[ée]rie|[ée]pisode|netflix)(?![\wÀ-ÿ])/i.test(question);
  let phoneOrder = isOrder(question);
  for (const { model, think } of tries) {
    for (let step = 0; step < 3; step++) {
      const t0 = Date.now();
      let r: Response;
      try { r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", signal: AbortSignal.timeout(model === "gemini-flash-latest" ? 5000 : 8000), // « flash » souvent saturé : vite le repli
        headers: { "Content-Type": "application/json", "x-goog-api-key": keyG },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          ...(noTools ? {} : { tools: [{ functionDeclarations: [...(ag ? TOOLS[0].functionDeclarations : []), SEARCH_DECL, PAGE_DECL, PHONE_DECL, FILM_DECL] }] }),
          ...(forced && !noTools ? { toolConfig: { functionCallingConfig: forcedAny ? { mode: "ANY" } : { mode: "ANY", allowedFunctionNames: ["action_telephone"] } } } : {}),
                    generationConfig: { maxOutputTokens: 2048, temperature: 0.6, ...(think ? {} : { thinkingConfig: { thinkingBudget: 0 } }) },
        }),
      }); } catch (e) { errs.push(`${model} : ${(e as Error).name}`); console.log("gemini", model, "échec", (e as Error).message); break; }
      const d = await r.json().catch(() => ({}));
      console.log("gemini", model, think, r.status, Date.now() - t0, "ms", JSON.stringify(d).slice(0, 300));
      if (!r.ok) { errs.push(`${model}${think ? "" : "-vite"} : ${String(d?.error?.message ?? r.status).slice(0, 90)}`); break; }
      const parts = d.candidates?.[0]?.content?.parts ?? [];
      if (audio) for (const p of parts) if (typeof p.text === "string") {
        // la ligne peut déborder sur la suivante (24/12 : « Bon, mets l'Étrange / Noël de monsieur Jack… ») : on prend jusqu'à la réponse « [émotion] »
        // (seulement si la ligne s'arrête au milieu d'une phrase, sans ponctuation finale)
        const m = p.text.match(/^\s*\**\s*ENTEND\w{0,3}\s*\**\s*:[ \t]*([^\n]*[^\n.?!…»"\s][ \t]*\n(?!\s*\[)[^\n]+|[^\n]*)/mi); // « ENTENDI: », « **Entendu** : »… (24/12)
        if (m) { heardMark = true; if (!heard) heard = m[1].replace(/\s*\n\s*/g, " ").trim().replace(/^[«"]\s*|\s*[»"]$/g, ""); p.text = p.text.replace(m[0], "").trim(); }
      }
      const call = parts.find((p: any) => p.functionCall)?.functionCall;
      if (call?.name === "recherche_web" && !noTools) {
        searches++;
        const res = await webSearch(String(call.args?.requete ?? question));
        console.log("recherche", call.args?.requete, res.slice(0, 200));
        system += `\n\nRésultats de recherche web pour « ${call.args?.requete} » (réponds à partir de ça ; si ce n'est pas dedans, dis-le simplement) :\n${res}`;
        noTools = true;
        continue;
      }
      if (call?.name === "cherche_film" && !noTools) {
        films = await cine(String(call.args?.titre ?? question)).catch(() => []);
        console.log("cine", call.args?.titre, films.length);
        system += `\n\nOù regarder « ${call.args?.titre} » sur NOS services (gratuits${owned.length ? " + nos abonnements : " + owned.join(", ") : ", on n'a aucun abonnement"}) :\n${cineText(films, owned)}\nNe propose QUE ces offres-là : jamais une plateforme où on n'a pas de compte, jamais de location ni d'achat, jamais de site pirate. Si le titre n'y est pas, dis-le simplement en une phrase. À l'oral, cite le service sans lire le lien ; par écrit (chat), donne le lien direct qui ouvre le film.`;
        noTools = true;
        continue;
      }
      if (call?.name === "action_telephone") return R({ text: parts.map((p: any) => p.text ?? "").join("").trim(), local: call.args ?? {}, model });
      if (call?.name === "aller_page") return R({ text: "Voilà.", page: String(call.args?.page ?? ""), model });
      if (call && ag) {
        const plan = planOp(call, ag);
        if (plan) return R({ text: plan.summary + " Tu confirmes ?", confirm: plan.op, model });
        return R({ text: call.name === "move_event" ? "Je ne peux déplacer que les rendez-vous de ton agenda principal, et je n'ai pas trouvé celui-là dedans. Tu peux préciser ?" : call.name === "complete_task" ? "Je ne trouve pas cette tâche dans ta liste, tu peux préciser ?" : "Je n'ai pas bien compris ce que tu veux modifier, tu peux préciser ?", model });
      }
      const text = parts.map((p: any) => p.text ?? "").join("").trim();
      if (heard) phoneOrder = isOrder(heard) || phoneOrder;
      // Gemini a parfois ÉCRIT l'appel d'outil dans sa phrase (« <bun>{"cible": "portable", "titre": … ») au lieu de l'appeler
      const fakeCall = /[{<]\s*"?(type|cible|titre|chemin|recherche|lien)"?\s*:|<\/?[a-z_]{2,20}>|action_telephone|film_disque/i.test(text);
      if (fakeCall && !forced && !noTools) { console.log("faux appel d'outil, on impose l'outil :", text.slice(0, 120)); forced = true; step--; continue; }
      if (phoneOrder && !forced && !noTools) { forced = true; step--; continue; }
      if (phoneOrder && !noTools && !forcedAny && /je ne (peux|sais) pas|impossible/i.test(text)) { console.log("refus d'un ordre, on impose un outil :", text.slice(0, 100)); forced = true; forcedAny = true; step--; continue; } // ordre sans action : on redemande en imposant l'outil
      // il ANNONCE une action (« je lance », « j'ajoute », « c'est noté »…) sans l'avoir faite : on redemande en imposant l'outil (24/12)
      const claims = /(?<![\wÀ-ÿ])(je (te |le |la |les |l')?(lance|relance|mets|remets|ajoute|rajoute|note|programme|ouvre|coupe|arr[eê]te|baisse|monte)|c'est (parti|not[ée]|fait|lanc[ée]|ajout[ée])|tout de suite)(?![\wÀ-ÿ])/i.test(text);
      if (claims && !forced && !noTools && !/\?\s*$/.test(text)) { console.log("action annoncée sans outil, on impose un outil :", text.slice(0, 100)); forced = true; forcedAny = true; step--; continue; }
      return R({ text: text || "Désolé, je n'ai pas de réponse.", model, think, ...(films.length ? { films } : {}) });
    }
  }
  throw new Error(errs.join(" | "));
}

// ---------- Musique YouTube : recherche sans clé d'API (page de résultats), Tavily en secours ----------
async function ytSearch(q: string) {
  const out: { id: string; title: string }[] = [];
  try {
    const html = await fetch("https://www.youtube.com/results?hl=fr&gl=FR&search_query=" + encodeURIComponent(q), {
      signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "fr-FR" } }).then((r) => r.text());
    for (const m of html.matchAll(/"videoRenderer":\{"videoId":"([\w-]{11})".{0,1500}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/g)) {
      if (!out.some((x) => x.id === m[1])) out.push({ id: m[1], title: JSON.parse(`"${m[2]}"`) });
      if (out.length >= 8) break;
    }
  } catch (e) { console.log("yt", (e as Error).message); }
  if (!out.length && env("TAVILY_API_KEY")) {
    try {
      const d = await fetch("https://api.tavily.com/search", { method: "POST", signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("TAVILY_API_KEY")}` },
        body: JSON.stringify({ query: q, max_results: 6, include_domains: ["youtube.com"] }) }).then((r) => r.json());
      for (const x of d.results ?? []) { const id = String(x.url).match(/[?&]v=([\w-]{11})/)?.[1]; if (id) out.push({ id, title: x.title }); }
    } catch {}
  }
  return out;
}

// ---------- Oreille d'Alfred : transcription de l'audio enregistré par le téléphone (WAV base64) ----------
async function stt(body: any) {
  const audio = String(body.audio ?? "");
  if (!audio || audio.length > 2_000_000) throw new Error("audio absent ou trop long");
  for (const model of ["gemini-flash-lite-latest", "gemini-flash-latest"]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": env("GEMINI_API_KEY") },
      body: JSON.stringify({ contents: [{ parts: [
        { inlineData: { mimeType: "audio/wav", data: audio } },
        { text: "Orthographe de quelques noms propres, à n'utiliser QUE s'ils sont clairement prononcés (ne remplace jamais un autre mot par l'un d'eux) : Alfred, Oullins, TCL, FIP, Freebox, PrepMyMeal. Transcris mot pour mot ce que dit la personne, en français, et indique si c'est une voix d'homme ou de femme. Réponds en JSON : {\"texte\": \"...\", \"voix\": \"homme\" | \"femme\" | \"inconnu\"}. S'il n'y a pas de parole compréhensible, texte vide." },
      ] }], generationConfig: { temperature: 0, responseMimeType: "application/json" } }),
    }).catch(() => null);
    if (!r?.ok) continue;
    const d = await r.json();
    const t = (d.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("").trim();
    let j: any = {}; try { j = JSON.parse(t); } catch { j = { texte: t }; }
    const texte = String(j.texte ?? "").trim();
    return { text: /^\(?rien\)?$/i.test(texte) ? "" : texte, voice: ["homme", "femme"].includes(j.voix) ? j.voix : "inconnu" };
  }
  throw new Error("transcription impossible");
}

// ---------- Voix d'Alfred : Gemini TTS, voix « Charon » (homme, posé). PCM 16 bits 24 kHz en base64. ----------
async function tts(body: any) {
  const voice = env("DOOM_VOICE") || "Charon";
  const text = String(body.text ?? "").slice(0, 800);
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent", {
    method: "POST", signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json", "x-goog-api-key": env("GEMINI_API_KEY") },
    body: JSON.stringify({ contents: [{ parts: [{ text: `Dis avec une voix chaleureuse et naturelle, en français : ${text}` }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d?.error?.message ?? `TTS ${r.status}`);
  const part = d.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData);
  if (!part) throw new Error("voix vide");
  return { voice, pcm: part.inlineData.data };
}

const settle = async <T>(p: Promise<T>) => { try { return { ok: await p }; } catch (e) { return { error: (e as Error).message }; } };

// Présence (pour MacroDroid) : GET …/dash?presence=<clé du foyer>[&who=<nom Freebox>]
// Répond « 1 » si l'appareil est connecté au Wi-Fi de la maison, sinon « 0 ».
const PRESENCE_DEFAULT = ["Téléphone portable Luka", "iPhone Alexandrine"];
async function presence(url: URL) {
  if (!(await keyOk(url.searchParams.get("presence") ?? ""))) return new Response("cle", { status: 401 });
  const w = url.searchParams.get("who");
  const who = (w ? [w] : PRESENCE_DEFAULT).map((n) => n.toLowerCase());
  try {
    const b = await box();
    const home = [...b.main, ...b.guest].some((d: any) => who.includes(d.name.toLowerCase()));
    return new Response(home ? "1" : "0", { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  } catch {
    return new Response("err", { status: 502 });
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  if (req.method === "GET" && url.searchParams.has("presence")) return presence(url);
  let body: any = {};
  try { body = await req.json(); } catch { /* vide */ }
  if (!(await keyOk(body.key))) return json({ error: "Clé du foyer invalide" }, 401);

  if (body.action === "task_done") {
    const r = await settle(google(`/tasks/v1/lists/${encodeURIComponent(body.list)}/tasks/${encodeURIComponent(body.id)}`, {
      method: "PATCH", body: JSON.stringify({ status: "completed" }),
    }));
    return json(r, r.error ? 502 : 200);
  }
  if (body.action === "box") return json(await settle(box()));
  if (body.action === "scopes") { await google("/calendar/v3/users/me/calendarList?maxResults=1"); const t = await fetch("https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=" + gTok.token).then((r) => r.json()); return json({ ok: t.scope }); }
  if (body.action === "notify") { // ntfy refuse les envois depuis un navigateur : on passe par ici
    const topic = String(body.topic ?? "");
    if (!/^[\w-]{10,64}$/.test(topic)) return json({ error: "canal invalide" }, 400);
    const r = await fetch("https://ntfy.sh/" + topic, { method: "POST", body: String(body.msg ?? "").slice(0, 3000),
      headers: { Title: String(body.title ?? "PhoneDash").normalize("NFD").replace(/[\u0300-\u036f]/g, "").slice(0, 120), Tags: String(body.tags ?? "house"), Priority: String(body.priority ?? "default") } }).catch(() => null);
    return json(r?.ok ? { ok: true } : { error: "ntfy " + (r?.status ?? "réseau") }, r?.ok ? 200 : 502);
  }
  if (body.action === "disque") { // disque de la Freebox : LECTURE SEULE (seul l'appel « ls » de l'API fichiers est utilisé, jamais d'écriture ni de suppression)
    // seulement les dossiers de films (promis à Luka : rien d'autre n'est lu)
    const path = String(body.path ?? "/DD Alexandrine/Film");
    if (!/^\/DD Alexandrine\/(Film|Film Luka)(\/|$)/.test(path) || path.includes("..") || path.length > 400) return json({ error: "chemin refusé" }, 400);
    const enc = (x: string) => btoa(String.fromCharCode(...new TextEncoder().encode(x)));
    const raw = (dir: string) => fbxAuth(`/fs/ls/${encodeURIComponent(enc(dir))}?onlyFolder=0&countSubFolder=0&removeHidden=1`);
    const ls = async (dir: string) => {
      const r = await raw(dir);
      return (Array.isArray(r) ? r : Array.isArray(r?.entries) ? r.entries : []).filter((f: any) => f.name !== "." && f.name !== "..")
        .map((f: any) => ({ nom: f.name, dossier: f.type === "dir", taille: f.size ?? 0, modif: f.modification ?? 0 }));
    };
    try {
      if (body.scan !== true) return json({ ok: await ls(path) });
      // inventaire récursif des vidéos (profondeur 6, 4000 entrées max)
      const VID = /\.(mkv|mp4|avi|m4v|mov|wmv|ts|m2ts|webm|mpg|mpeg|iso)$/i, SUB = /\.(srt|ass|ssa|sub|idx|vtt)$/i;
      const out: any[] = [], dirs: any[] = []; let seen = 0;
      const walk = async (dir: string, depth: number) => {
        let L: any[];
        const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
        await pause(150); // la Freebox bloque les requêtes trop rapprochées (« Limite de connexion dépassée »)
        try { L = await ls(dir).catch(async (e) => { if (!/Limite de connexion/.test((e as Error).message)) throw e; await pause(5000); return ls(dir); }); } catch (e) { dirs.push({ path: dir, erreur: (e as Error).message.slice(0, 120) }); if (/Limite de connexion/.test((e as Error).message)) throw e; return; }
        dirs.push({ path: dir, n: L.length, taille: L.reduce((a: number, f: any) => a + (f.dossier ? 0 : f.taille), 0) });
        for (const f of L) {
          if (++seen > 4000) return;
          const full = (dir.endsWith("/") ? dir : dir + "/") + f.nom;
          if (f.dossier) { if (depth < 6) await walk(full, depth + 1); }
          else if (VID.test(f.nom)) out.push({ path: full, nom: f.nom, taille: f.taille, modif: f.modif });
          else if (SUB.test(f.nom)) out.push({ path: full, nom: f.nom, taille: f.taille, sous_titre: true });
        }
      };
      await walk(path, 0);
      return json({ ok: { fichiers: out, dossiers: dirs, tronque: seen > 4000 } });
    } catch (e) { return json({ error: (e as Error).message }, 502); }
  }
  if (body.action === "etat") { // ce qui passe sur les PC et la télé (signalé par alfred-pc et le relais du salon) : pour la reprise des séries
    const topic = String(body.topic || Deno.env.get("PC_TOPIC") || "");
    if (!/^alfred-pc-[a-z0-9]{12}$/.test(topic)) return json({ error: "PC non relié" }, 400);
    const r = await fetch(`https://ntfy.sh/${topic}-etat/json?poll=1&since=12h`).catch(() => null);
    if (!r?.ok) return json({ error: "ntfy " + (r?.status ?? "réseau") }, 502);
    const out: Record<string, unknown> = {}, vivant: Record<string, number> = {};
    for (const line of (await r.text()).split("\n")) {
      try {
        const e = JSON.parse(line); if (e.event !== "message") continue;
        const m = JSON.parse(e.message);
        if (!/^(fixe|portable|salon)$/.test(m.cible)) continue;
        vivant[m.cible] = Number(e.time) * 1000; // tout message prouve que le relais tourne
        if (m.vivant) continue;
        const chemin = typeof m.chemin === "string" && /^(Film|Film Luka)\//.test(m.chemin) && m.chemin.length < 600 ? m.chemin : null;
        out[m.cible] = { chemin, t: Number(e.time) * 1000 };
      } catch { /* ligne illisible */ }
    }
    return json({ ok: { ...out, _vivant: vivant } });
  }
  if (body.action === "pc") { // commandes vers les ordinateurs (canal ntfy secret, écouté par alfred-pc sur chaque ordi)
    // canal des PC : envoyé par le tableau de bord, sinon celui du secret PC_TOPIC (pour l'appli « Nos films » des téléphones)
    const topic = String(body.topic || Deno.env.get("PC_TOPIC") || ""), cible = String(body.cible ?? ""), cmd = String(body.cmd ?? "");
    if (!topic) return json({ error: "PC non relié" }, 400);
    if (!/^alfred-pc-[a-z0-9]{12}$/.test(topic) || !/^(fixe|portable|salon)$/.test(cible) || (cible === "salon" && !/^(lire|pause|lecture|avancer|reculer|plus_fort|moins_fort|couper_son|remettre_son|fermer|ouvrir|appli)$/.test(cmd)) || !/^(video|ouvrir|appli|lire|pause|lecture|avancer|reculer|plus_fort|moins_fort|couper_son|remettre_son|regler_volume|fermer|allumer)$/.test(cmd))
      return json({ error: "commande invalide" }, 400);
    const mac = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(String(body.mac ?? "")) ? String(body.mac).toLowerCase() : "";
    let online: boolean | null = null, wol = false;
    if (mac) {
      const hosts = await fbxAuth("/lan/browser/pub/").catch(() => null);
      const h = (hosts ?? []).find((x: any) => String(x.l2ident?.id ?? "").toLowerCase() === mac);
      online = h ? !!h.active : null;
      if ((cmd === "video" || cmd === "ouvrir" || cmd === "lire" || cmd === "allumer") && online !== true)
        wol = await fbxPost("/lan/wol/pub/", { mac, password: "" }).then(() => true, (e) => { console.log("wol", (e as Error).message); return false; });
    }
    if (cmd === "allumer") return json({ ok: { online, wol } });
    let msg: Record<string, unknown> = { cible, cmd };
    if (cmd === "appli") { if (cible !== "salon" || !/^(netflix|francetv|m6|tf1)$/.test(String(body.nom))) return json({ error: "commande invalide" }, 400); msg.nom = String(body.nom); }
    if (cmd === "regler_volume") msg.niveau = Math.max(0, Math.min(100, Math.round(Number(body.niveau) || 50)));
    if (cmd === "ouvrir") {
      const url = String(body.url ?? "").replace(/^http:\/\//i, "https://"); // JustWatch donne parfois des liens en http
      if (!STREAM_HOSTS.test(url)) return json({ error: "lien refusé" }, 400);
      msg = { ...msg, url, title: String(body.title ?? "").slice(0, 120) };
    }
    if (cmd === "lire") { // un fichier du disque de la Freebox (lu par le PC via le partage Windows, en lecture seule)
      const chemin = String(body.chemin ?? "");
      if (!/^(Film|Film Luka)\/[^\x00-\x1f]+\.(mkv|mp4|avi|m4v|mov|wmv|ts|m2ts|webm|mpg|mpeg)$/i.test(chemin) || chemin.includes("..")) return json({ error: "fichier refusé" }, 400);
      msg = { ...msg, chemin, title: String(body.title ?? "").slice(0, 120) };
      // épisodes suivants, enchaînés tout seuls par le PC ou la télé (mêmes règles que le premier fichier)
      const suite = (Array.isArray(body.suite) ? body.suite : []).slice(0, 12).map(String)
        .filter((c: string) => /^(Film|Film Luka)\/[^\x00-\x1f]+\.(mkv|mp4|avi|m4v|mov|wmv|ts|m2ts|webm|mpg|mpeg)$/i.test(c) && !c.includes(".."));
      if (suite.length) msg.suite = suite;
    }
    if (cmd === "video") {
      const v = (await ytSearch(String(body.q ?? "").slice(0, 200)))[0];
      if (!v) return json({ error: "aucune vidéo trouvée" }, 404);
      msg = { ...msg, id: v.id, title: v.title };
    }
    // Signature (secret PC_SIGN_KEY, connu seulement du relais et des PC) : le PC refuse toute commande non signée,
    // de plus de 90 s ou déjà vue — connaître le nom du canal ne suffit plus pour commander un ordinateur.
    const signKey = env("PC_SIGN_KEY");
    if (signKey) {
      msg.ts = Math.floor(Date.now() / 1000);
      msg.n = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const canon = JSON.stringify(Object.fromEntries(Object.keys(msg).sort().map((k) => [k, msg[k]])));
      const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(signKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      msg.sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(canon)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    const r = await fetch("https://ntfy.sh/" + topic, { method: "POST", body: JSON.stringify(msg) }).catch(() => null);
    return json(r?.ok ? { ok: { title: msg.title, online, wol, signe: !!signKey } } : { error: "ntfy " + (r?.status ?? "réseau") }, r?.ok ? 200 : 502);
  }
  if (body.action === "cine") return json(await settle(cine(String(body.q ?? ""))));
  if (body.action === "yt") return json({ ok: await ytSearch(String(body.q ?? "").slice(0, 200)) });
  if (body.action === "search") return json({ ok: await webSearch(String(body.q ?? "")) });
  if (body.action === "stt") { const r = await settle(stt(body)); return json(r, r.error ? 502 : 200); }
  if (body.action === "tts_ms") { // voix Microsoft (gratuite) : MP3 en base64
    const voice = /^[a-z]{2}-[A-Z]{2}-\w+Neural$/.test(String(body.voice ?? "")) ? String(body.voice) : "fr-FR-HenriNeural";
    const rate = /^[+-]\d{1,2}%$/.test(String(body.rate ?? "")) ? String(body.rate) : "+0%";
    const t0 = Date.now();
    const r = await settle(edgeTts(String(body.text ?? "").slice(0, 1500), voice, rate).then((mp3) => ({ mp3: b64(mp3), mode: edgeMode, ms: Date.now() - t0 })));
    return json(r, r.error ? 502 : 200);
  }
  if (body.action === "tts") { const r = await settle(tts(body)); return json(r, r.error ? 502 : 200); }
  if (body.action === "do") { const r = await settle(doOp(body.op)); return json(r.error ? { error: r.error } : { ok: { text: r.ok } }, r.error ? 502 : 200); }
  if (body.action === "ask") { const r = await settle(ask(body)); return json(r, r.error ? 502 : 200); }

  const [b, t, x, e, w] = await Promise.all([settle(birthdays()), settle(tasks()), settle(box()), settle(events()), settle(wifi())]);
  return json({ birthdays: b, tasks: t, box: x, events: e, wifi: w });
});
