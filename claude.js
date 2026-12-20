// « Doom », l'assistant vocal du tableau de bord.
// Réveil : le mot « Doom », reconnu SUR le téléphone (Vosk, hors ligne, rien n'est envoyé).
// Ensuite seulement : la question part à la reconnaissance vocale de Chrome, puis au relais (Gemini),
// et la réponse est lue à voix haute pendant que les yeux s'animent.
// Secours : appui long (1 s) sur l'horloge.
(() => {
  const RELAY = "https://gcbmaihnulhvhtfyfvfr.supabase.co/functions/v1/dash";
  const MODEL_URL = "models/vosk-fr.tar.gz";
  // Mot de réveil « Doom » : pas un mot français, le modèle l'entend « doum », « dom », « doume »…
  const WAKE_RE = /\balfred\b/; // mot de réveil : « Alfred » (reconnu à 100 % au test du 19/12)
  const VOSK_JS = "https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js";
  const $ = (id) => document.getElementById(id);

  // ---------- Écran ----------
  const ui = document.createElement("div");
  ui.id = "claude";
  ui.innerHTML = `<div class="c-face"><div class="c-eye"></div><div class="c-eye"></div></div>
    <div class="c-dots"><i></i><i></i><i></i></div>`;
  document.body.appendChild(ui);
  const face = ui.querySelector(".c-face"), text = { set textContent(v) {} }; // plus de texte : juste les yeux
  const setState = (s) => (ui.dataset.state = s);
  let open = false, history = [], closeTimer = null;

  function show() {
    open = true; clearTimeout(closeTimer);
    document.body.classList.add("claude-on");
    text.textContent = ""; setState("wake");
    chime();
  }
  function hide() {
    quietUntil = Date.now() + 4000; freshRecognizer?.();
    open = false; speechSynthesis.cancel(); speakId++;
    if (rec) { const R = rec; rec = null; R.resolve(null); }
    document.body.classList.remove("claude-on");
    setState("off"); history = [];
    setTimeout(syncMic, 300); // la radio a pu démarrer ou s'arrêter pendant la conversation
  }
  ui.addEventListener("pointerdown", (e) => { e.stopPropagation(); hide(); });

  // Clignements et petits regards, pour qu'ils aient l'air vivants
  (function blink() {
    if (open && ui.dataset.state !== "think") { face.classList.add("blink"); setTimeout(() => face.classList.remove("blink"), 130); }
    setTimeout(blink, 2500 + Math.random() * 4000);
  })();
  (function glance() {
    if (open && ui.dataset.state === "listen") face.style.setProperty("--lx", (Math.random() * 2 - 1).toFixed(2));
    setTimeout(glance, 1500 + Math.random() * 2500);
  })();

  function chime() {
    try {
      const ac = new AudioContext(), o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(660, ac.currentTime); o.frequency.setValueAtTime(990, ac.currentTime + 0.09);
      g.gain.setValueAtTime(0.0001, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.15, ac.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.3);
      o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.32);
    } catch {}
  }

  // ---------- Écoute de la question : même micro amplifié que le mot de réveil, puis transcription Gemini ----------
  let rec = null; // enregistrement en cours : { chunks, resolve }
  function record(waitMs, short) { // short : on attend une réponse brève (« oui », « non »)
    return new Promise((resolve) => {
      if (!wake) return resolve(null);
      rec = { endSilence: short ? 1200 : 2200, minStart: short ? 1 : 3, minVoice: short ? 2 : 5, chunks: [], started: false, silent: 0, waited: 0, floor: null, calib: [], resolve, waitMs, total: 0 };
    });
  }
  // appelé pour chaque bloc audio (~85 ms) depuis le traitement du micro
  function recFeed(data, rate) {
    const R = rec; if (!R) return;
    let sum = 0; for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length), dt = data.length / rate * 1000;
    if (R.calib.length < 3) { R.calib.push(rms); R.chunks.push(new Float32Array(data)); return; } // ~250 ms de bruit de fond
    R.floor ??= Math.max(Math.min(...R.calib), 0.003);
    // démarrage : seuil haut (éviter le bruit) ; une fois lancé : seuil plus bas pour ne pas couper sur une hésitation
    const loud = R.started ? rms > Math.max(R.floor * 2, 0.03) : rms > Math.max(R.floor * 3.5, 0.06);
    R.chunks.push(new Float32Array(data)); R.total += dt;
    if (loud) R.loudN = (R.loudN || 0) + 1;
    if (loud && R.loudN >= R.minStart) { R.started = true; R.silent = 0; face.classList.add("hear"); setTimeout(() => face.classList.remove("hear"), 120); }
    else if (R.started) R.silent += dt; else R.waited += dt;
    const done = (R.started && R.silent > R.endSilence) || R.total > 20000;
    if (!R.started && R.waited > R.waitMs) { rec = null; return R.resolve(null); }
    if (done) { rec = null; R.resolve(R.loudN >= R.minVoice ? toWav(R.chunks, rate) : null); } // trop peu de voix : du bruit, on n'envoie rien
  }
  function toWav(chunks, rate) { // 16 kHz mono, 16 bits
    const n = chunks.reduce((a, c) => a + c.length, 0), all = new Float32Array(n);
    let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
    const f = rate / 16000, len = Math.floor(n / f), pcm = new Int16Array(len);
    for (let i = 0; i < len; i++) { const v = all[Math.floor(i * f)]; pcm[i] = Math.max(-1, Math.min(1, v)) * 32767; }
    const buf = new ArrayBuffer(44 + pcm.length * 2), dv = new DataView(buf), w = (p, t) => [...t].forEach((c, k) => dv.setUint8(p + k, c.charCodeAt(0)));
    w(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);
    let bin = ""; const u8 = new Uint8Array(buf); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  let rounds = 0, speaker = "";
  const PAGE_RE = {
    Accueil: /\b(accueil|d[ée]but|principale?|m[ée]t[ée]o|tenue)/i,
    Trafic: /\b(trafic|tcl|bus|m[ée]tro|tram|transports?)/i,
    Agenda: /\b(agenda|calendrier|planning|rendez-vous|rdv)/i,
    Maison: /\b(maison|freebox|box|t[ée]l[ée]s?|fire)/i,
    "Réseau": /\b(r[ée]seau|wi-?fi|appareils|connect[ée]s)/i,
    Repas: /\b(repas|menus?|manger|d[îi]ner|recettes?|courses)/i,
  };
  function pageFor(q) {
    if (q.length > 80 || !/\b(page|onglet|montre|affiche|va |aller|mets|remets|retourne|reviens|passe|ouvre)/i.test(q)) return null;
    const hits = Object.keys(PAGE_RE).filter((k) => PAGE_RE[k].test(q));
    return hits.length === 1 ? hits[0] : null;
  }
  // Qui parle ? Voix d'homme → Luka, voix de femme → Alexandrine ; sinon, la seule personne à la maison
  function whoSpeaks(voice) {
    if (voice === "homme") return "Luka";
    if (voice === "femme") return "Alexandrine";
    const home = window.DASH_HOME || [];
    if (home.length === 1) return /alexandrine/i.test(home[0]) ? "Alexandrine" : "Luka";
    return "";
  }
  async function listen(followUp) {
    if (followUp && ++rounds > 3) return hide();
    if (!followUp) rounds = 0;
    setState("listen");
    const wav = await record(followUp ? 5000 : 6000, !!pending);
    if (!open) return;
    if (!wav) { followUp ? hide() : (closeTimer = setTimeout(hide, 800)); return; }
    setState("think");
    let q = "";
    try {
      const d = await post({ action: "stt", audio: wav });
      q = (d.ok?.text ?? "").trim();
      speaker = whoSpeaks(d.ok?.voice);
    } catch {}
    window.__lastQuestion = q;
    try { const L = JSON.parse(localStorage.getItem("alfred-heard") || "[]"); L.push(new Date().toLocaleString("fr-FR") + " · " + (speaker || "?") + " · " + (q || "(rien compris)")); localStorage.setItem("alfred-heard", JSON.stringify(L.slice(-30))); } catch {}
    if (!open) return;
    if (!q) return followUp ? hide() : say("Pardon, je n'ai pas compris.", true);
    think(q);
  }

  // ---------- Réflexion (relais → Gemini) ----------
  function context() {
    const t = (sel) => document.querySelector(sel)?.textContent.trim().replace(/\s+/g, " ") ?? "";
    const o = window.DASH_OUTFIT;
    window.__speaker = speaker;
    return [
      speaker ? `C'est ${speaker} qui te parle.` : "On ne sait pas qui parle.",
      window.DASH_PAGES ? `Pages du tableau de bord : ${window.DASH_PAGES.join(", ")} (page affichée : ${window.dashCurrent?.()}).` : "",
      `Nous sommes le ${new Date().toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" })}.`,
      `Météo : ${t("#w-temp")} ${t("#w-label")}, ${t("#w-extra")}. Prochains jours : ${t("#w-days")}.`,
      o ? `Tenue conseillée ${o.when.toLowerCase()} : ${o.main}${o.extras.length ? ", " + o.extras.join(", ") : ""} (ressenti ${o.lo} à ${o.hi} °C).` : "",
      t("#next-event") ? `Prochain rendez-vous : ${t("#next-event")}.` : "",
      t("#today-meal") ? `Repas de ce soir : ${t("#today-meal")}.` : "",
      window.DASH_BATTERY ? `Batterie de ce téléphone (celui du tableau de bord) : ${window.DASH_BATTERY.pct} %, ${window.DASH_BATTERY.charging ? "branché sur secteur" : "sur batterie"}, ${window.DASH_BATTERY.text}.` : "",
    ].filter(Boolean).join(" ");
  }
  let pending = null; // modification d'agenda/tâche en attente du « oui »
  const post = (body) => fetch(RELAY, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${window.Repas.anonKey}`, apikey: window.Repas.anonKey },
    body: JSON.stringify({ key: window.Repas.getKey(), ...body }),
  }).then((r) => r.json());
  async function think(q) {
    setState("think"); text.textContent = q;
    if (pending) {
      const op = pending; pending = null;
      const t = q.toLowerCase();
      const W = (w) => new RegExp("(^|[^a-zà-ÿ])(" + w + ")(?=$|[^a-zà-ÿ])"); // mots entiers, accents compris
      const no = W("non|nan|pas|annule|attends|attend|change|modifie|plutôt|stop|arrête|laisse tomber").test(t);
      const yes = W("oui|ouais|ok|okay|vas-y|vas y|d'accord|c'est bon|exact|exactement|confirme|parfait|yes|merci|remercie|super|génial|ça marche|nickel|top|carrément|bien sûr|volontiers|go|parfaitement|impec|c'est ça|ça me va|très bien").test(t);
      if (yes && !no) {
        try { const d = await post({ action: "do", op }); window.__doomLog = { op, d }; if (d.error) throw new Error(d.error); setTimeout(() => window.dispatchEvent(new Event("dash:refresh")), 1500); await say(d.ok.text, false, true); }
        catch (e) { window.__doomLog = { op, err: String(e) }; await say("Je n'ai pas réussi à le faire, désolé.", false, true); }
        const page = pageFor(q); // « …et remets la page agenda »
        if (page) { hide(); setTimeout(() => window.dashGoTo?.(page), 80); } else if (open) closeTimer = setTimeout(hide, 3000);
      } else if (no) {
        window.__doomLog = { op, refus: q };
        // « non, plutôt à 17 h » : c'est une correction → on repart sur une nouvelle proposition
        if (/\d|heure|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|matin|soir|midi|plutôt/.test(t)) return think(q);
        say("D'accord, je ne change rien.", false);
      }
      else { pending = op; say("Je n'ai pas bien compris. Tu confirmes, oui ou non ?", true); } // réponse ambiguë : on redemande
      return;
    }
    // minuteurs : traités sur le téléphone, sans Gemini
    const local = window.alfredLocal?.(q);
    if (local) { history.push({ role: "user", text: q }, { role: "model", text: local }); return say(local, false); }
    // radio : traitée sur le téléphone, sans Gemini
    const radio = await window.radioLocal?.(q);
    if (radio) { await say(radio, false, true); if (open) closeTimer = setTimeout(hide, 600); return; }
    // changer de page : traité tout de suite sur le téléphone, sans Gemini
    const page = pageFor(q);
    if (page) { hide(); setTimeout(() => window.dashGoTo?.(page), 80); return; } // après fermeture : le tableau doit être visible pour défiler
    // garde-fou : « stop », « arrête », « remets le dashboard »… → on ferme tout de suite, sans réponse
    if (/\b(stop|arr[eê]te|arr[eê]tez|tais[- ]toi|chut|ferme|quitte|annule|laisse tomber|merci,? c'est tout|au revoir|bonne nuit)\b|(re)?mets? (le |la )?(dash|tableau|écran)/i.test(q)) return hide();
    try {
      const r = await fetch(RELAY, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${window.Repas.anonKey}`, apikey: window.Repas.anonKey },
        body: JSON.stringify({ key: window.Repas.getKey(), action: "ask", question: q, history, context: context() }),
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      history.push({ role: "user", text: q }, { role: "model", text: d.ok.text });
      pending = d.ok.confirm ?? null;
      if (d.ok.page && window.DASH_PAGES?.includes(d.ok.page)) { hide(); setTimeout(() => window.dashGoTo(d.ok.page), 80); return; } // Gemini a choisi une page
      say(d.ok.text, true);
    } catch (e) {
      say(/GEMINI_API_KEY/.test(e.message) ? "Il me manque ma clé Gemini dans le relais." : "Oups, je n'arrive pas à répondre pour l'instant.");
    }
  }

  // ---------- Réponse à voix haute : voix Gemini « Charon », sinon voix Android ----------
  let actx = null, speakId = 0;
  const audio = () => (actx ??= new AudioContext());
  async function ttsBuf(t) {
    const d = await post({ action: "tts", text: t });
    if (d.error) throw new Error(d.error);
    const b = Uint8Array.from(atob(d.ok.pcm), (c) => c.charCodeAt(0));
    const i16 = new Int16Array(b.buffer, 0, b.length >> 1);
    const buf = audio().createBuffer(1, i16.length, 24000), ch = buf.getChannelData(0);
    for (let i = 0; i < i16.length; i++) ch[i] = i16[i] / 32768;
    return buf;
  }
  function playBuf(buf, id) {
    return new Promise((ok) => {
      if (id !== speakId) return ok();
      const ctx = audio(); ctx.resume();
      const src = ctx.createBufferSource(), an = ctx.createAnalyser(); an.fftSize = 256;
      src.buffer = buf; src.connect(an).connect(ctx.destination);
      const data = new Uint8Array(an.fftSize);
      const t = setInterval(() => { // les yeux bougent avec la voix
        an.getByteTimeDomainData(data);
        let m = 0; for (const v of data) m = Math.max(m, Math.abs(v - 128));
        face.classList.toggle("talk", m > 18);
      }, 60);
      src.onended = () => { clearInterval(t); face.classList.remove("talk"); ok(); };
      src.start();
    });
  }
  // Voix du téléphone : phrase par phrase (Chrome Android coupe les longues phrases et annonce parfois la fin trop tôt)
  async function androidSay(msg) {
    speechSynthesis.cancel();
    const parts = msg.match(/[^.!?…]+[.!?…]*\s*/g) || [msg];
    for (const p of parts) {
      if (!open) return;
      await androidSayOne(p.trim());
      for (let i = 0; i < 60 && speechSynthesis.speaking; i++) await new Promise((r) => setTimeout(r, 250));
    }
  }
  function androidSayOne(msg) {
    return new Promise((ok) => {
      const u = new SpeechSynthesisUtterance(msg);
      u.lang = "fr-FR"; u.rate = 1.05;
      const v = speechSynthesis.getVoices().find((x) => x.lang?.replace("_", "-").startsWith("fr-FR"));
      if (v) u.voice = v;
      u.onboundary = () => { face.classList.add("talk"); setTimeout(() => face.classList.remove("talk"), 120); };
      u.onend = ok; u.onerror = ok;
      speechSynthesis.speak(u);
    });
  }
  async function say(msg, thenListen, noAutoClose) {
    if (!open) return;
    msg = msg.replace(/\bLuka\b/g, "Lucas"); // prononciation : « Lu-ka » (u français), jamais « Louka »
    const id = ++speakId;
    setState("speak"); text.textContent = msg;
    // 1re phrase à part : Doom commence à parler pendant que la suite se prépare
    const today = new Date().toDateString();
    try {
      if (localStorage.getItem("doom-tts-off") === today) throw new Error("quota");
      await playBuf(await ttsBuf(msg), id);
    } catch (e) {
      if (/quota/i.test(e.message)) localStorage.setItem("doom-tts-off", today);
      if (id === speakId) await androidSay(msg); // quota Gemini épuisé ou réseau : voix du téléphone
    }
    if (!open || id !== speakId) return;
    await new Promise((r) => setTimeout(r, 700)); // laisser la dernière syllabe sortir du haut-parleur
    if (!open || id !== speakId) return;
    if (thenListen) listen(true); else if (!noAutoClose) closeTimer = setTimeout(hide, 4000);
  }

  function call() { if (window.stopAlarm?.()) return; if (open) return; show(); setTimeout(() => listen(false), 450); }
  window.callDoom = window.callAlfred = call;
  // Annonce spontanée (fin de minuteur, rappel de rendez-vous) : si Alfred est déjà en conversation, on réessaie dans 20 s
  window.alfredAnnounce = function announce(msg) {
    if (open) return setTimeout(() => announce(msg), 20000);
    show(); chime(); say(msg, false);
  };
  // test : simuler une phrase entendue (ex. depuis le débogage USB)
  window.doomHear = (q) => { if (!open) show(); clearTimeout(closeTimer); think(q); };
  window.doomState = () => ({ open, pending, rounds, speaker, log: window.__doomLog });

  // Secours : appui long sur l'horloge
  let lp = null;
  document.querySelector(".clock")?.addEventListener("pointerdown", () => { lp = setTimeout(call, 1000); });
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => document.querySelector(".clock")?.addEventListener(ev, () => clearTimeout(lp)));

  // ---------- Mot de réveil « Claude » (Vosk, sur le téléphone) ----------
  let wake = null; // { stream, ctx, node }
  let model = null;
  async function loadModel() {
    if (model) return model;
    if (!window.Vosk) await new Promise((ok, ko) => { const s = document.createElement("script"); s.src = VOSK_JS; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
    model = await window.Vosk.createModel(new URL(MODEL_URL, location.href).href);
    return model;
  }
  let quietUntil = 0, freshRecognizer = null;
  // Pendant la musique : le haut-parleur couvre la voix. On passe alors le micro en « mode appel »
  // (annulation d'écho d'Android : il retire du micro ce que le téléphone joue lui-même), et on ne
  // cherche plus que le mot « Alfred » (grammaire réduite : les paroles des chansons ne le perturbent plus).
  // Désactivable avec localStorage « alfred-aec » = "off" si le son de la radio en souffre.
  const musicMode = () => !!window.radioPlaying?.();
  async function startWake() {
    if (wake || open || document.visibilityState !== "visible") return;
    try {
      const m = await loadModel();
      const music = musicMode(), aec = music && localStorage.getItem("alfred-aec") !== "off";
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: aec, noiseSuppression: aec, autoGainControl: true, channelCount: 1 } });
      const ctx = new AudioContext();
      let r = null;
      const hook = (rr) => { rr.on("partialresult", (msg) => fire(msg.result.partial)); rr.on("result", (msg) => fire(msg.result.text)); };
      const fire = (t) => { if (t) { (window.__heardLog ??= []).push(new Date().toLocaleTimeString() + " " + t); window.__heardLog.splice(0, window.__heardLog.length - 40); }
        if (!open && Date.now() > quietUntil && WAKE_RE.test(t || "")) call(); };
      freshRecognizer = () => { try { r?.remove?.(); } catch {} r = music ? new m.KaldiRecognizer(ctx.sampleRate, JSON.stringify(["alfred", "[unk]"])) : new m.KaldiRecognizer(ctx.sampleRate); hook(r); if (wake) wake.r = r; };
      freshRecognizer();
      const node = ctx.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (e) => {
        if (rec) recFeed(e.inputBuffer.getChannelData(0), ctx.sampleRate);
        else if (!open) { try { r.acceptWaveform(e.inputBuffer); } catch {} }
      };
      // Micro plus sensible : on amplifie le son avant la reconnaissance du mot de réveil
      // gain fort (×10) pour entendre à 1–2 m, puis compresseur pour ne pas saturer quand on parle près
      const gain = ctx.createGain(); gain.gain.value = 4;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -24; comp.knee.value = 20; comp.ratio.value = 8; comp.attack.value = 0.003; comp.release.value = 0.25;
      ctx.createMediaStreamSource(stream).connect(gain).connect(comp).connect(node); node.connect(ctx.destination);
      wake = { stream, ctx, node, r, music };
      document.body.classList.add("claude-ready");
    } catch (e) {
      console.warn("Claude : réveil vocal indisponible", e);
    }
  }
  function stopWake() {
    if (!wake) return;
    try { wake.node.disconnect(); wake.stream.getTracks().forEach((t) => t.stop()); wake.ctx.close(); wake.r.remove?.(); } catch {}
    wake = null; document.body.classList.remove("claude-ready");
  }
  // Change de réglage micro quand la radio démarre ou s'arrête (pas pendant une conversation)
  function syncMic() { if (wake && !open && wake.music !== musicMode()) { stopWake(); startWake(); } }
  window.alfredSyncMic = syncMic;
  document.addEventListener("visibilitychange", () => (document.visibilityState === "visible" ? startWake() : stopWake()));
  startWake();
})();
