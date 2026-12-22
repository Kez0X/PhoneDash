// Chat écrit avec Alfred depuis l'appli ntfy du téléphone de Luka.
// Luka écrit dans son canal secret (localStorage « chat-topic ») → le tableau de bord, abonné au canal, reçoit la question,
// la pose au relais (Gemini, avec agenda, tâches, films…) et répond dans le même canal, titre « Alfred » (tag robot).
// Ses propres réponses portent le tag « robot » : elles sont ignorées ici (pas de boucle).
// Alfred ne PARLE jamais pour ce chat : tout est écrit. Les actions bruyantes sur le téléphone (musique, minuteur)
// ne sont faites que si Luka est à la maison.
// Sécurité : le canal ntfy n'est protégé que par son nom secret. Toute ACTION (agenda, téléphone, ordinateurs, télé…)
// exige donc un code Google Authenticator (TOTP, 6 chiffres, change toutes les 30 s ; secret dans localStorage « chat-totp »).
// Un code valide autorise les actions pendant 2 min ; un code ne sert qu'une fois ; 5 codes faux → actions bloquées 15 min.
// Les simples questions restent libres.
(() => {
  const topic = localStorage.getItem("chat-topic");
  if (!topic || !/^[\w-]{10,64}$/.test(topic)) return;
  const RELAY = "https://gcbmaihnulhvhtfyfvfr.supabase.co/functions/v1/dash";
  const post = (body) => {
    const R = window.Repas;
    return fetch(RELAY, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${R.anonKey}`, apikey: R.anonKey },
      body: JSON.stringify({ key: R.getKey(), ...body }),
    }).then((r) => r.json());
  };
  const log = (m) => { const L = (window.__chatLog ??= []); L.push(new Date().toLocaleTimeString() + " " + m); if (L.length > 100) L.shift(); };
  const reply = (msg) => post({ action: "notify", topic, title: "Alfred", msg: msg.slice(0, 3000), tags: "robot" }).catch((e) => log("envoi raté " + e));
  const clean = (t) => String(t || "").replace(/^\s*\[[^\]]*\]\s*/, "").replace(/\s*\[fin\]\s*$/i, "").trim();

  // --- code à usage unique (RFC 6238, compatible Google Authenticator) ---
  const b32 = (str) => {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = ""; const out = [];
    for (const c of str.replace(/[\s=]/g, "").toUpperCase()) { const v = A.indexOf(c); if (v < 0) throw new Error("secret invalide"); bits += v.toString(2).padStart(5, "0"); }
    for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
    return new Uint8Array(out);
  };
  async function totpAt(counter) {
    const key = await crypto.subtle.importKey("raw", b32(localStorage.getItem("chat-totp")), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
    const msg = new ArrayBuffer(8); new DataView(msg).setUint32(4, counter);
    const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg)), o = h[19] & 15;
    return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0");
  }
  let fails = 0, lockUntil = 0, authUntil = 0, held = null;
  async function checkCode(code) {
    if (!localStorage.getItem("chat-totp") || Date.now() < lockUntil) return false;
    const now = Math.floor(Date.now() / 30000), last = +localStorage.getItem("chat-totp-last") || 0;
    for (const c of [now, now - 1, now + 1]) {
      if (c > last && (await totpAt(c)) === code) { localStorage.setItem("chat-totp-last", String(c)); fails = 0; return true; }
    }
    if (++fails >= 5) { lockUntil = Date.now() + 15 * 60000; fails = 0; log("5 codes faux : actions bloquées 15 min"); }
    return false;
  }
  const authed = () => Date.now() < authUntil;
  const ASK_CODE = "🔒 Pour ça, il me faut ton code Google Authenticator (les 6 chiffres d'« Alfred »). Envoie-le, je m'en occupe.";
  window.chatTotpTest = async () => totpAt(Math.floor(Date.now() / 30000)).then((c) => c.length === 6); // vérifie que le secret est lisible, sans l'afficher

  async function runLocal(local, text) {
    if (NOISY.test(local.type) && !window.lukaHome?.()) return "Tu n'es pas à la maison, je ne lance rien sur le téléphone du salon.";
    return (await window.alfredDoLocal?.(local)) || text || "C'est fait.";
  }
  async function runHeld(h) {
    if (h.kind === "do") { const d = await post({ action: "do", op: h.op }).catch((e) => ({ error: String(e) })); return d.error ? "Je n'ai pas réussi à le faire, désolé." : d.ok.text; }
    return runLocal(h.local, h.text);
  }

  let history = [], pending = null, lastT = 0;
  const seen = new Set(JSON.parse(localStorage.getItem("chat-seen") || "[]"));
  const NOISY = /^(radio|youtube|minuteur|alarme|volume_radio|volume_voix)$/;

  async function handle(q) {
    log("question : " + q.replace(/\b\d{3}\s?\d{3}\b/g, "••••••"));
    // un code à 6 chiffres dans le message ?
    const cm = q.match(/(?:^|\s)(\d{3})\s?(\d{3})(?=\s|[.!]?$)/);
    let badCode = false;
    if (cm) {
      q = q.replace(cm[0], " ").trim();
      if (await checkCode(cm[1] + cm[2])) authUntil = Date.now() + 2 * 60000;
      else badCode = true;
    }
    if (held && Date.now() - held.t > 3 * 60000) held = null;
    if (badCode && (held || !q)) return reply(Date.now() < lockUntil ? "Trop de codes faux : les actions sont bloquées 15 minutes." : "Code incorrect ou expiré. Renvoie le code affiché en ce moment.");
    if (held && authed()) { const h = held; held = null; const r = await runHeld(h); if (!q) return reply(r); reply(r); }
    if (!q) return reply(authed() ? "Code bon ✅ Tu peux me demander une action pendant 2 minutes." : "Je n'ai rien en attente.");
    if (Date.now() - lastT > 30 * 60000) history = []; // nouvelle conversation après 30 min de silence
    lastT = Date.now();
    // confirmation d'une modification d'agenda / de tâche
    if (pending) {
      const op = pending; pending = null;
      if (/^\s*(oui|ok|d'accord|vas-y|go|confirme|yes|ouais)\b/i.test(q)) {
        if (!authed()) { held = { kind: "do", op, t: Date.now() }; return reply(badCode ? "Code incorrect ou expiré. Renvoie le code affiché en ce moment." : ASK_CODE); }
        return reply(await runHeld({ kind: "do", op }));
      }
      if (/^\s*(non|annule|laisse|stop)\b/i.test(q)) return reply("D'accord, je ne change rien.");
    }
    const ctx = [window.alfredContext?.() || "",
      "IMPORTANT : cette conversation se passe PAR ÉCRIT, dans l'appli ntfy du téléphone de Luka (il n'est peut-être pas à la maison). C'est Luka qui écrit.",
      "Réponds par écrit, en tutoyant TOUJOURS Luka (jamais de vous, jamais « Souhaitez-vous ») : pas d'émotion entre crochets, pas de [fin], phrases courtes, tu peux faire une petite liste avec des tirets. Pour un film ou un site, donne l'adresse complète en clair (https://…), JAMAIS au format Markdown [texte](lien) : l'appli ne l'affiche pas.",
      window.lukaHome?.() ? "" : "Luka n'est pas à la maison : ne lance rien qui fasse du bruit sur le téléphone du tableau de bord (musique, minuteur)."].join(" ");
    let d;
    const ask = () => post({ action: "ask", question: q, history, context: ctx, services: JSON.parse(localStorage.getItem("dash-services") || '["Netflix"]') });
    try {
      d = await ask();
      if (d.error && /demand|overload|UNAVAILABLE|503|timed out/i.test(d.error)) { await new Promise((r) => setTimeout(r, 3000)); d = await ask(); } // Gemini saturé : on réessaie une fois
    }
    catch (e) { return reply("Je n'arrive pas à réfléchir pour l'instant (réseau)."); }
    if (d.error) return reply(/demand|overload|UNAVAILABLE|503/i.test(d.error) ? "Gemini est saturé en ce moment, réessaie dans une minute." : "Je n'arrive pas à répondre pour l'instant : " + String(d.error).slice(0, 120));
    let text = clean(d.ok.text);
    if (d.ok.films?.length) window.cineRender?.(d.ok.films);
    if (d.ok.confirm) pending = d.ok.confirm;
    if (d.ok.local) {
      if (authed()) text = await runLocal(d.ok.local, text);
      else { held = { kind: "local", local: d.ok.local, text, t: Date.now() }; text = badCode ? "Code incorrect ou expiré. Renvoie le code affiché en ce moment." : ASK_CODE; }
    }
    if (d.ok.page && window.DASH_PAGES?.includes(d.ok.page)) { window.dashGoTo?.(d.ok.page); text ||= `J'affiche la page ${d.ok.page}.`; }
    if (/^\W*silence\W*$/i.test(text)) text = "Je n'ai pas bien compris, tu peux reformuler ?";
    history.push({ role: "user", text: q }, { role: "model", text }); history = history.slice(-10);
    reply(text || "Je n'ai pas de réponse, désolé.");
  }

  // Abonnement au canal (flux SSE de ntfy, reconnexion automatique du navigateur)
  let es = null;
  function connect() {
    try { es?.close(); } catch {}
    es = new EventSource(`https://ntfy.sh/${topic}/sse?since=2m`);
    es.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.event !== "message" || seen.has(m.id)) return;
      seen.add(m.id); localStorage.setItem("chat-seen", JSON.stringify([...seen].slice(-200)));
      if ((m.tags || []).includes("robot") || m.title === "Alfred") return; // ses propres réponses
      if (Date.now() / 1000 - m.time > 300) return; // trop vieux (téléphone éteint entre-temps)
      const q = String(m.message || "").trim();
      if (q) handle(q).catch((e) => log("erreur " + e));
    };
    es.onerror = () => log("connexion ntfy coupée, reconnexion…");
    log("abonné au chat");
  }
  connect();
  // chien de garde : si le flux est fermé (veille, réseau), on se réabonne
  setInterval(() => { if (!es || es.readyState === 2) connect(); }, 60000);
  window.chatTest = (q) => handle(q || "Test : est-ce que tu m'entends ?");
})();
