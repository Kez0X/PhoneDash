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
  if (!r.ok) throw new Error(`Google ${r.status}`);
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
  const d = await r.json();
  if (!d.success) throw new Error(`Freebox : ${d.error_code ?? r.status}`);
  return d.result;
}
async function hmacSha1(key: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
let fbxSession = "";
let fbxLogin: Promise<void> | null = null;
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
// Appel avec session ; reconnexion une fois si la session a expiré
async function fbxAuth(path: string) {
  await ensureFbx();
  try { return await fbx(path, {}, fbxSession); }
  catch { await ensureFbx(true); return fbx(path, {}, fbxSession); }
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

// ---------- Assistant vocal « Doom » (cerveau : Gemini, gratuit) ----------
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

async function ask(body: any) {
  const keyG = env("GEMINI_API_KEY");
  if (!keyG) throw new Error("GEMINI_API_KEY manquant");
  // Du plus rapide au plus lent ; « think: 0 » coupe la réflexion (refusé par certains modèles → essai suivant).
  const tries = [
    ...(env("GEMINI_MODEL") ? [{ model: env("GEMINI_MODEL"), think: true }] : []),
    { model: "gemini-flash-lite-latest", think: false }, { model: "gemini-flash-latest", think: false },
    { model: "gemini-flash-lite-latest", think: true }, { model: "gemini-flash-latest", think: true },
  ];
  const history = (Array.isArray(body.history) ? body.history : []).slice(-6)
    .filter((m: any) => m && typeof m.text === "string" && (m.role === "user" || m.role === "model"))
    .map((m: any) => ({ role: m.role, parts: [{ text: m.text.slice(0, 2000) }] }));
  const question = String(body.question ?? "").slice(0, 1000);
  const ctx = String(body.context ?? "").slice(0, 2000);
  const system = `Tu es Doom, l'assistant vocal du tableau de bord de la maison de Luka et Alexandrine, à Oullins (près de Lyon).
Tu réponds en français, à l'oral : 1 à 3 phrases courtes, naturelles, sans liste, sans markdown, sans émoji.
Pour l'actualité, appuie-toi sur les titres récents fournis, de façon neutre et équilibrée, en citant la source à l'oral si utile.
Informations du tableau de bord : ${ctx}${await news(question)}`;
  const errs: string[] = [];
  for (const { model, think } of tries) {
    {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": keyG },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [...history, { role: "user", parts: [{ text: question }] }],
                    generationConfig: { maxOutputTokens: 2048, temperature: 0.6, ...(think ? {} : { thinkingConfig: { thinkingBudget: 0 } }) },
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { errs.push(`${model}${think ? "" : "-vite"} : ${String(d?.error?.message ?? r.status).slice(0, 90)}`); continue; }
      const text = (d.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("").trim();
      return { text: text || "Désolé, je n'ai pas de réponse.", model, think };
    }
  }
  throw new Error(errs.join(" | "));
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
  if (body.action === "ask") { const r = await settle(ask(body)); return json(r, r.error ? 502 : 200); }

  const [b, t, x, e, w] = await Promise.all([settle(birthdays()), settle(tasks()), settle(box()), settle(events()), settle(wifi())]);
  return json({ birthdays: b, tasks: t, box: x, events: e, wifi: w });
});
