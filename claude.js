// « Doom », l'assistant vocal du tableau de bord.
// Réveil : le mot « Doom », reconnu SUR le téléphone (Vosk, hors ligne, rien n'est envoyé).
// Ensuite seulement : la question part à la reconnaissance vocale de Chrome, puis au relais (Gemini),
// et la réponse est lue à voix haute pendant que les yeux s'animent.
// Secours : appui long (1 s) sur l'horloge.
(() => {
  const RELAY = "https://gcbmaihnulhvhtfyfvfr.supabase.co/functions/v1/dash";
  const MODEL_URL = "models/vosk-fr.tar.gz";
  // Mot de réveil « Doom » : pas un mot français, le modèle l'entend « doum », « dom », « doume »…
  // mot de réveil : « Alfred » n'importe où ; « Alfre » mal articulé (sans le D) est entendu « offre » :
  // accepté seulement en tout début de phrase (« je t'offre… » ne doit pas le réveiller)
  // « offre / alpha » (Alfre mal articulé) seulement si c'est tout ce qui a été dit (la télé disait « offre spéciale… »)
  // (pas de \b : il ne considère pas « é » comme une lettre, « éteins-toi » n'était jamais reconnu)
  const BYE_RE = /(?<![\wÀ-ÿ])(va te reposer|repose[- ]toi|te reposer|[ée]teins[- ]toi|[ée]teint[- ]toi|entends[- ]toi|ferme[- ]toi|tais[- ]toi|va dormir|au revoir|bonne nuit|merci,? c'est tout)(?![\wÀ-ÿ])/i;
  const WAKE_RE = /\balfred\b|^(offre|offres|alfa|alpha)$/;
  // Règles de Luka : Alfred ne parle JAMAIS quand Luka n'est pas à la maison, et ne parle que si on l'appelle
  // (ou pour un rappel/minuteur qu'on lui a demandé).
  const allowed = () => window.lukaHome ? window.lukaHome() : false; // seulement quand Luka est là (Alexandrine ne veut pas s'en servir)
  // ---------- Réglages (page « Réglages d'Alfred », localStorage alfred-settings) ----------
  const SET_DEF = { vol: 1, soir: 0.5, soirDebut: 19, nuitDebut: 23, nuitFin: 6, micGain: 4, patience: 1.4, distance: true };
  let setCache = null;
  const set = () => setCache ??= (() => { let S = {}; try { S = JSON.parse(localStorage.getItem("alfred-settings") || "{}"); } catch {}
    if (S.vol == null && localStorage.getItem("alfred-voice-vol")) S.vol = +localStorage.getItem("alfred-voice-vol"); return { ...SET_DEF, ...S }; })();
  window.alfredSettings = {
    get: () => ({ ...set() }), defaults: () => ({ ...SET_DEF }),
    save(patch) { const S = { ...set(), ...patch }; localStorage.setItem("alfred-settings", JSON.stringify(S)); if (patch.vol != null) { localStorage.setItem("alfred-voice-vol", S.vol); tempVoice = null; } setCache = null; if (patch.micGain != null) window.alfredMicGain?.(S.micGain); return { ...S }; },
  };
  // ---------- Journal permanent (200 derniers échanges, page de réglages) ----------
  let jCur = null;
  const jSave = () => { try { const L = JSON.parse(localStorage.getItem("alfred-journal") || "[]"); if (jCur && !jCur.saved) { L.push(jCur); jCur.saved = true; } else if (jCur) L[L.length - 1] = jCur; localStorage.setItem("alfred-journal", JSON.stringify(L.slice(-200))); } catch {} };
  const jStart = (o) => { jCur = { t: new Date().toLocaleString("fr-FR"), ...o }; jSave(); };
  const jSet = (o) => { if (!jCur) return; Object.assign(jCur, o); jSave(); };
  window.alfredJournal = () => JSON.parse(localStorage.getItem("alfred-journal") || "[]");
  const silentLog = (m) => { const L = (window.__silentLog ??= []); L.push(new Date().toLocaleTimeString() + " " + m); if (L.length > 100) L.shift();
    try { const S = JSON.parse(localStorage.getItem("alfred-silent") || "[]"); S.push(new Date().toLocaleString("fr-FR") + " " + m); localStorage.setItem("alfred-silent", JSON.stringify(S.slice(-40))); } catch {} };
  const VOSK_JS = "https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js";
  const $ = (id) => document.getElementById(id);

  // ---------- Écran ----------
  const ui = document.createElement("div");
  ui.id = "claude";
  ui.innerHTML = `<div class="c-face"><div class="c-eye l"><i class="lt"></i><i class="lb"></i></div><div class="c-eye r"><i class="lt"></i><i class="lb"></i></div><b class="blush l"></b><b class="blush r"></b></div>
    <div class="c-dots"><i></i><i></i><i></i></div>`;
  document.body.appendChild(ui);
  const face = ui.querySelector(".c-face"), text = { set textContent(v) {} }; // plus de texte : juste les yeux
  const setState = (s) => { ui.dataset.state = s; if (s === "listen") feel("listen"); else if (s === "think") feel("think"); };
  let open = false, history = [], closeTimer = null;

  function show() {
    open = true; clearTimeout(closeTimer); clearTimeout(closingT); ui.classList.remove("closing");
    feel("surprised", 500);
    document.body.classList.add("claude-on");
    text.textContent = ""; setState("wake");
    chime();
  }
  function hide() {
    quietUntil = Date.now() + 4000; freshRecognizer?.();
    open = false; speechSynthesis.cancel(); speakId++;
    if (rec) { const R = rec; rec = null; R.resolve(null); }
    // il ferme les yeux, puis l'écran s'efface
    ui.classList.add("closing"); clearTimeout(closingT);
    closingT = setTimeout(() => { ui.classList.remove("closing"); if (!open) document.body.classList.remove("claude-on"); }, 480);
    setState("off"); history = [];
    setTimeout(syncMic, 300); // la radio a pu démarrer ou s'arrêter pendant la conversation
    tempVoice = null; // « parle moins fort » ne valait que pour cette conversation
  }
  ui.addEventListener("pointerdown", (e) => { e.stopPropagation(); hide(); });

  // ---------- Visage : regard, paupières, émotions ----------
  let closingT = null;
  const MOODS = { // paupières haut/bas, inclinaison, taille des yeux, tête penchée, couleur
    neutral:   { lt: 0,  lb: 0,  tilt: 0,   sl: 1,    sr: 1,    rot: 0,  col: "#6fe3ff" },
    listen:    { lt: 4,  lb: 0,  tilt: 0,   sl: 1.03, sr: 1.03, rot: 0,  col: "#6fe3ff" },
    think:     { lt: 34, lb: 6,  tilt: 0,   sl: .95,  sr: .95,  rot: -4, col: "#a9b6ff" },
    happy:     { lt: 0,  lb: 52, tilt: 0,   sl: 1.05, sr: 1.05, rot: 0,  col: "#7af0c8" },
    sad:       { lt: 36, lb: 0,  tilt: 16,  sl: .94,  sr: .94,  rot: 0,  col: "#7fb2ff" },
    surprised: { lt: 0,  lb: 0,  tilt: 0,   sl: 1.16, sr: 1.16, rot: 0,  col: "#8ff0ff" },
    curious:   { lt: 18, lb: 0,  tilt: -6,  sl: 1.1,  sr: .9,   rot: 7,  col: "#6fe3ff" },
    sleepy:    { lt: 40, lb: 10, tilt: 4,   sl: 1,    sr: 1,    rot: 0,  col: "#5ab8d6" },
    shy:       { lt: 0,  lb: 0,  tilt: 0,   sl: 1,    sr: 1,    rot: 6,  col: "#ff9ec9" }, // timide (kawaii) : yeux ^ ^, joues roses, tremblote, regard fuyant
    love:      { lt: 0,  lb: 0,  tilt: 0,   sl: 1,    sr: 1,    rot: -3, col: "#ff5c8a" }, // amoureux / adore : yeux en cœur qui battent
    excited:   { lt: 0,  lb: 0,  tilt: 0,   sl: 1.2,  sr: 1.2,  rot: 0,  col: "#7dffb2" }, // excité : grands yeux brillants qui sautillent
    proud:     { lt: 22, lb: 18, tilt: -4,  sl: 1.04, sr: 1.04, rot: -5, col: "#ffd36f" }, // fier : yeux mi-clos satisfaits, doré
    touched:   { lt: 0,  lb: 44, tilt: 10,  sl: 1.1,  sr: 1.1,  rot: 4,  col: "#ff9ec4" }, // touché, attendri
    annoyed:   { lt: 38, lb: 8,  tilt: -16, sl: .96,  sr: .96,  rot: 0,  col: "#ffa26f" }, // agacé (gentiment)
    whisper:   { lt: 26, lb: 14, tilt: 0,   sl: .88,  sr: .88,  rot: 0,  col: "#5fb3d0" }, // il chuchote : petits yeux, couleur douce
  };
  let mood = "neutral", moodT = null;
  function applyMood(m) {
    const v = MOODS[m] || MOODS.neutral; mood = m; face.dataset.mood = m; // le CSS ajoute joues, cœurs, reflets…
    const st = face.style;
    st.setProperty("--lt", v.lt + "%"); st.setProperty("--lb", v.lb + "%"); st.setProperty("--tilt", v.tilt + "deg");
    st.setProperty("--sl", v.sl); st.setProperty("--sr", v.sr); st.setProperty("--rot", v.rot + "deg"); st.setProperty("--col", v.col);
  }
  // feel(m) : humeur durable ; feel(m, ms) : humeur passagère, puis retour à celle de l'état
  function feel(m, ms) {
    clearTimeout(moodT); applyMood(m);
    if (ms) moodT = setTimeout(() => applyMood(ui.dataset.state === "think" ? "think" : ui.dataset.state === "listen" ? "listen" : "neutral"), ms);
  }
  window.alfredFeel = feel; // test : alfredFeel("happy", 3000)
  // Émotion d'après ce qu'il dit
  function moodOf(msg) {
    if (/d[ée]sol[ée]|pardon|je n'arrive pas|je n'ai pas (r[ée]ussi|compris|trouv[ée])|impossible|oups|malheureusement|je ne peux pas/i.test(msg)) return "sad";
    if (/super|parfait|g[ée]nial|c'est fait|c'est not[ée]|avec plaisir|bonne nouvelle|bravo|top|chouette|c'est parti|je mets|bien jou[ée]|bonjour|bonsoir|coucou|merci/i.test(msg)) return "happy";
    if (/\?\s*$/.test(msg)) return "curious";
    if (/oh|waouh|incroyable|vraiment \?|attention/i.test(msg)) return "surprised";
    return "neutral";
  }
  function blink(double) {
    face.classList.add("blink"); setTimeout(() => face.classList.remove("blink"), 110);
    if (double) setTimeout(() => blink(false), 240);
  }
  (function loopBlink() {
    if (open && mood !== "happy") blink(Math.random() < 0.2);
    setTimeout(loopBlink, 2200 + Math.random() * 4200);
  })();
  function wink() { const e = face.querySelector(".c-eye.r"); e.classList.add("wink"); setTimeout(() => e.classList.remove("wink"), 380); }
  // Regard : petits sauts rapides (saccades) ; de grands coups d'œil d'un bord à l'autre de l'écran quand il écoute
  let gx = 0, gy = 0;
  function look(x, y) { x = Math.max(-1, Math.min(1, x)); y = Math.max(-0.8, Math.min(0.8, y)); gx = x; gy = y; face.style.setProperty("--gx", x.toFixed(2)); face.style.setProperty("--gy", y.toFixed(2)); }
  (function gaze() {
    let wait = 800 + Math.random() * 1800;
    if (open) {
      const s = ui.dataset.state, r = Math.random();
      const anywhere = () => look(Math.random() * 2 - 1, Math.random() * 1.6 - 0.8);
      if (mood === "shy") { look(Math.random() * 0.6 - 0.3, 0.6 + Math.random() * 0.2); wait = 700 + Math.random() * 900; } // il n'ose pas regarder
      else if (s === "think") { look(0.5 + Math.random() * 0.3, -0.6); wait = 1500; }                        // il cherche, en haut à droite
      else if (s === "listen") {
        if (r < 0.5) { anywhere(); wait = 900 + Math.random() * 1400; }                                   // il se promène sur l'écran
        else if (r < 0.8) look(gx * 0.3, gy * 0.3);                                                       // revient un peu vers toi
        else look(gx + Math.random() * 0.4 - 0.2, gy + Math.random() * 0.3 - 0.15);                        // petit mouvement sur place
      } else if (s === "speak") { if (r < 0.55) anywhere(); else look(Math.random() * 0.6 - 0.3, Math.random() * 0.4 - 0.2); wait = 1100 + Math.random() * 1600; }
      else look(0, 0);
      if (Math.random() < 0.15 && s !== "think") blink(); // les yeux clignent souvent en changeant de direction
    }
    setTimeout(gaze, wait);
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
  // pre : son déjà capté juste avant (la phrase dite d'une traite après « Alfred », ou une interruption)
  function record(waitMs, short, pre) { // short : on attend une réponse brève (« oui », « non »)
    return new Promise((resolve) => {
      if (!wake) return resolve(null);
      recHint = "";
      rec = { t0: Date.now(), endSilence: short ? 900 : Math.round(set().patience * 1000), minStart: short ? 1 : 2, minVoice: short ? 2 : 4, chunks: [], started: false, silent: 0, waited: 0, floor: null, calib: [], resolve, waitMs, total: 0 };
      if (pre?.length) { // on garde ce son et on considère que la personne parle déjà
        rec.chunks = pre.map((c) => c.data); rec.calib = [0, 0, 0]; rec.floor = Math.min(noiseFloor(), 0.02);
        rec.started = true; rec.loudN = Math.max(rec.minVoice, pre.filter((c) => c.rms > Math.max(rec.floor * 2.5, 0.025)).length);
      }
    });
  }
  // Mémoire tournante des ~2 dernières secondes de micro (pour ne rien perdre du début des phrases)
  const ring = []; let ringN = 0;
  function ringPush(data) {
    ringN++;
    let sum = 0; for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    ring.push({ data: new Float32Array(data), rms }); if (ring.length > 24) ring.shift();
    return rms;
  }
  const noiseFloor = () => Math.max(0.003, Math.min(...ring.slice(-24).map((c) => c.rms).sort((a, b) => a - b).slice(0, 4)));
  // appelé pour chaque bloc audio (~85 ms) depuis le traitement du micro
  function recFeed(data, rate) {
    const R = rec; if (!R) return;
    let sum = 0; for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length), dt = data.length / rate * 1000;
    if (R.calib.length < 3) { R.calib.push(rms); R.chunks.push(new Float32Array(data)); return; } // ~250 ms de bruit de fond
    R.floor ??= Math.max(Math.min(...R.calib), 0.003);
    // démarrage : seuil haut (éviter le bruit) ; une fois lancé : seuil plus bas pour ne pas couper sur une hésitation
    const loud = R.started ? rms > Math.max(R.floor * 1.8, 0.018) : rms > Math.max(R.floor * 3, 0.035);
    R.chunks.push(new Float32Array(data)); R.total += dt;
    if (loud) R.loudN = (R.loudN || 0) + 1;
    if (loud && R.loudN >= R.minStart) { R.started = true; R.silent = 0; face.classList.add("hear"); setTimeout(() => face.classList.remove("hear"), 120); }
    else if (R.started) R.silent += dt; else R.waited += dt;
    // Fin de phrase, trois signaux (le premier qui arrive) :
    //  1. le son BRUT (avant amplification) retombe sous 30 % du niveau de la voix pendant ~0,95 s
    //     (avant : mesuré après gain ×4 + compresseur → avec un fond sonore il ne retombait jamais : 5 s d'attente) ;
    //  2. Vosk (qui écoute en parallèle) a fini une phrase, et ~0,35 s de calme ;
    //  3. le mot-clé « à toi » à la fin de la phrase.
    if (loud && R.started) { R.vSum = (R.vSum || 0) + rawRms; R.vN = (R.vN || 0) + 1; }
    const vAvg = R.vN >= 3 ? R.vSum / R.vN : 0;
    if (R.started && vAvg && rawRms < vAvg * 0.3) R.rawSilent = (R.rawSilent || 0) + dt; else if (R.started) R.rawSilent = 0;
    const why = !R.started ? "" : R.kw ? "mot-clé" : R.silent > R.endSilence ? "silence" : R.rawSilent > R.endSilence ? "silence relatif"
      : R.voskEnd && (R.silent > R.endSilence * 0.75 || R.rawSilent > R.endSilence * 0.75) ? "fin Vosk" : R.total > 30000 ? "30 s" : "";
    const done = !!why || R.total > 32000; // (avant : Vosk + 0,35 s de calme coupait sur une simple respiration, et 15 s maximum)
    if (done) R.why = why;
    if (!R.started && R.waited > R.waitMs) { rec = null; return R.resolve(null); }
    if (done) { rec = null; lastLevel = voiceLevel(R); jLast = { why: R.why || "max", dur: +((Date.now() - R.t0) / 1000).toFixed(1) }; timing(`fin de phrase (${R.why || "max"}) après ${((Date.now() - R.t0) / 1000).toFixed(1)} s d'écoute`); R.resolve(R.loudN >= R.minVoice ? toWav(R.chunks, rate) : null); } // trop peu de voix : du bruit, on n'envoie rien
  }
  function toWav(chunks, rate) { // 16 kHz mono, 16 bits
    const n = chunks.reduce((a, c) => a + c.length, 0), all = new Float32Array(n);
    let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
    // 16 kHz : moyenne sur chaque pas (filtre anti-repliement simple), puis volume normalisé
    const f = rate / 16000, len = Math.floor(n / f), out = new Float32Array(len);
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const a = Math.floor(i * f), b = Math.max(a + 1, Math.floor((i + 1) * f));
      let m = 0; for (let k = a; k < b && k < n; k++) m += all[k];
      out[i] = m / (b - a); peak = Math.max(peak, Math.abs(out[i]));
    }
    const g = peak > 0.001 ? Math.min(8, 0.9 / peak) : 1, pcm = new Int16Array(len);
    for (let i = 0; i < len; i++) { out[i] = Math.max(-1, Math.min(1, out[i] * g)); pcm[i] = out[i] * 32767; }
    lastPcm = out; // gardé pour l'empreinte vocale
    const buf = new ArrayBuffer(44 + pcm.length * 2), dv = new DataView(buf), w = (p, t) => [...t].forEach((c, k) => dv.setUint8(p + k, c.charCodeAt(0)));
    w(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);
    let bin = ""; const u8 = new Uint8Array(buf); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  // Chronométrage d'une demande (window.__timing) : fin de phrase → transcription → réponse → voix
  let tMark = 0;
  function timing(m) { const now = Date.now(), L = (window.__timing ??= []); if (/^fin de phrase/.test(m)) tMark = now; L.push(`${new Date().toLocaleTimeString()} +${((now - tMark) / 1000).toFixed(1)} s ${m}`); if (L.length > 120) L.shift(); }
  let rounds = 0, speaker = "", lastPcm = null, voiceNote = "", lastLevel = null, jLast = null;
  const PAGE_RE = {
    Accueil: /\b(accueil|d[ée]but|principale?|m[ée]t[ée]o|tenue)/i,
    "Réglages": /\b(r[ée]glages?|param[eè]tres)/i,
    Trafic: /\b(trafic|tcl|bus|m[ée]tro|tram|transports?)/i,
    Agenda: /\b(agenda|calendrier|planning|rendez-vous|rdv)/i,
    Maison: /\b(maison|freebox|box|t[ée]l[ée]s?|fire)/i,
    "Réseau": /\b(r[ée]seau|wi-?fi|appareils|connect[ée]s)(?!.*d[ée]bit)/i,
    "Débit": /\b(d[ée]bit|latence|ping|vitesse (de la |d'internet|de connexion)|speed ?test)/i,
    Repas: /\b(repas|menus?|manger|d[îi]ner|recettes?|courses)/i,
    "Nos films": /\b(nos films|notre (disque|catalogue|vid[ée]oth[èe]que)|disque dur|catalogue)/i,
    "Cinéma": /\b(cin[ée]ma|(?<!nos )films?\b(?! de)|plateformes?|streaming)/i,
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
  // Conversation : il ne part que si on le lui dit, si Gemini juge qu'elle est finie ([fin]),
  // ou après un vrai silence (15 s après une question de sa part, 10 s sinon, une seconde chance comprise).
  let misses = 0, askedBack = false, recHint = "";
  // Chemin rapide (par défaut) : un seul appel au relais avec le son → Gemini transcrit et répond d'un coup.
  // localStorage « alfred-fast » = "off" pour revenir à l'ancien fonctionnement (transcription, puis réponse).
  const fastOn = () => localStorage.getItem("alfred-fast") !== "off";
  const services = () => JSON.parse(localStorage.getItem("dash-services") || '["Netflix"]');
  async function listen(followUp, pre) {
    if (followUp && ++rounds > 30) return hide();
    if (!followUp) { rounds = 0; misses = 0; }
    setState("listen");
    const wav = await record(followUp ? (askedBack ? 9000 : 6000) : 6000, !!pending && !pre, pre);
    if (!open) return;
    if (!wav) {
      if (followUp && ++misses <= 1) return listen(true); // on lui laisse encore le temps
      followUp ? hide() : (closeTimer = setTimeout(hide, 800)); return;
    }
    setState("think");
    let q = "";
    // empreinte vocale en parallèle de la transcription (sur le téléphone)
    const idP = window.VoiceId?.enrolled().length ? window.VoiceId.identify(lastPcm).catch(() => null) : null;
    const clean = (t) => (t ?? "").trim().replace(/^\s*(eh |hey |ok |dis )?(al)?fred[\s,.!?]*/i, "").replace(/[\s,.]*(c'est )?(à|a) toi[\s.!?]*$/i, "").trim();
    let fastD = null; // réponse déjà calculée par le chemin rapide
    try { voiceStyle = analyzeStyle(lastPcm); } catch { voiceStyle = null; }
    // « étant » / « étant toi » chez Vosk = « éteins-toi » (3 fois le 24/12 ; Gemini avait alors inventé « mets un minuteur », « va te faire voir »)
    if (/^(étant|éteins|éteint|étends)( toi)?$/i.test(clean(recHint))) { jStart({ qui: "?", q: "éteins-toi (Vosk : " + clean(recHint) + ")", rep: "[fermé : au revoir]" }); return hide(); }
    if (fastOn() && !pending) {
      try {
        const hint = clean(recHint);
        const ask = () => post({ action: "ask", audio: wav, question: hint, history, context: context(), services: services() });
        let d = await ask();
        if (d.error && /demand|overload|UNAVAILABLE|503|timed out/i.test(d.error) && open) { await new Promise((ok) => setTimeout(ok, 1500)); d = await ask(); }
        timing("réponse rapide reçue (son → Gemini)");
        const FL = (window.__fastLog ??= []); FL.push(`${new Date().toLocaleTimeString()} vosk « ${hint} » → entendu « ${d.ok?.heard ?? (d.ok?.heardMissing ? "(ligne absente)" : "?")} » → ${(d.error || d.ok?.text || JSON.stringify(d.ok?.local || "")).slice(0, 120)}`); if (FL.length > 40) FL.shift();
        const heard = clean(d.ok?.heard);
        // On n'utilise la réponse rapide que si Gemini a bien transcrit. Transcription vide alors que le téléphone a
        // entendu des mots (ou que Gemini répond quand même) : on ne jette pas la phrase, on repasse par l'ancien chemin.
        // Gemini recopie parfois la question PRÉCÉDENTE quand le son est confus (24/12 : « il fera quel temps demain ? » deux fois) → ancien chemin
        const prevQ = clean([...history].reverse().find((m) => m.role === "user")?.text);
        if (!d.error && heard && prevQ && heard.toLowerCase() === prevQ.toLowerCase()) (window.__fastErr ??= []).push(new Date().toLocaleTimeString() + " question précédente recopiée → ancien chemin");
        else if (!d.error && heard) { q = heard; fastD = d; }
        // Pas de transcription, mais une action claire (24/12 : « mets un minuteur de 2 minutes » → minuteur 120 s, jeté puis mal retranscrit) : on la garde
        else if (!d.error && d.ok?.local && hint) { q = hint; fastD = d; }
        else if (!d.error && typeof d.ok?.heard === "string" && !hint && !d.ok.local && !d.ok.confirm && !d.ok.page) { q = ""; fastD = d; } // vraiment rien dit
        else (window.__fastErr ??= []).push(new Date().toLocaleTimeString() + " " + (d.error || "transcription vide → ancien chemin"));
      } catch (e) { (window.__fastErr ??= []).push(new Date().toLocaleTimeString() + " " + e.message); }
    }
    if (!fastD) try { // ancien chemin (ou secours) : transcription, puis réponse
      const d = await post({ action: "stt", audio: wav });
      timing("transcription reçue");
      q = clean(d.ok?.text);
      speaker = whoSpeaks(d.ok?.voice);
    } catch {}
    voiceNote = "";
    if (idP) {
      // on attend au plus 1 s de plus que la transcription ; sinon le résultat servira à la phrase suivante
      const fmt = (r) => ` [voix ${r.name || "?"} ${Object.entries(r.scores).map(([n, v]) => n + " " + v.toFixed(2)).join(" ")}]`;
      const r = await Promise.race([idP, new Promise((ok) => setTimeout(ok, 1000, null))]);
      if (r) { voiceNote = fmt(r); if (r.name) speaker = r.name; }
      else { voiceNote = " [voix : en retard]"; idP.then((r2) => { if (r2?.name) speaker = r2.name; if (r2) (window.__voiceLate ??= []).push(new Date().toLocaleTimeString() + fmt(r2)); }); }
    }
    if (voiceStyle) voiceNote += ` [style ${voiceStyle.style} voisé ${voiceStyle.voiced.toFixed(2)} f0 ${Math.round(voiceStyle.f0)}]`;
    window.__lastQuestion = q;
    jStart({ qui: speaker || "?", q: q || "(rien compris)", fin: jLast?.why, duree: jLast?.dur, niveau: lastLevel ? +(lastLevel.voice * 1000).toFixed(1) : null, habituel: +(+(localStorage.getItem("alfred-level-usual") || 0) * 1000).toFixed(1) || null, volume: +(voiceVol() * hourGain() * styleGain() * distFactor()).toFixed(2), style: voiceStyle?.style });
    if (q) learnLevel(lastLevel?.voice);
    try { const L = JSON.parse(localStorage.getItem("alfred-heard") || "[]"); L.push(new Date().toLocaleString("fr-FR") + " · " + (speaker || "?") + voiceNote + (lastLevel ? ` [niveau ${(lastLevel.voice * 1000).toFixed(1)} → voix ×${distFactor().toFixed(2)}]` : "") + " · " + (q || "(rien compris)"));
      (window.__levels ??= []).push({ t: new Date().toLocaleTimeString(), ...lastLevel, q: q.slice(0, 40) }); localStorage.setItem("alfred-heard", JSON.stringify(L.slice(-30))); } catch {}
    if (!open) return;
    if (pre && q && isEcho(q)) { (window.__bargeLog ??= []).push("écho ignoré : " + q); return listen(true); } // c'était sa propre voix
    if (!q) return pre || (followUp && ++misses <= 2) ? listen(true) : hide(); // rien compris : en conversation il réécoute, sinon il se tait (souvent un faux réveil)
    misses = 0;
    think(q, fastD);
  }

  // ---------- Réflexion (relais → Gemini) ----------
  function context() {
    const t = (sel) => document.querySelector(sel)?.textContent.trim().replace(/\s+/g, " ") ?? "";
    const o = window.DASH_OUTFIT;
    window.__speaker = speaker;
    return [
      speaker ? `C'est ${speaker} qui te parle.` : "On ne sait pas qui parle.",
      lastLevel ? `Distance estimée d'après le niveau de sa voix (le téléphone est sur le bureau de Luka ; le canapé est à environ 4-5 m) : ${lastLevel.voice > 0.06 ? "tout près, sans doute au bureau" : lastLevel.voice > 0.035 ? "à quelques mètres, au milieu de la pièce" : "loin, sans doute vers le canapé"}. C'est une estimation, ne donne pas de chiffre précis.` : "",
      cutOff ? "La personne t'a coupé la parole pendant ta réponse précédente : réponds à ce qu'elle vient de dire, sans reprendre ta réponse." : "",
      window.DASH_PAGES ? `Pages du tableau de bord : ${window.DASH_PAGES.join(", ")} (page affichée : ${window.dashCurrent?.()}).` : "",
      "Conversation : on reste à l'écoute après ta réponse. Si la personne clôt clairement l'échange (merci c'est tout, à plus, bonne nuit, laisse-moi, c'est bon…), réponds brièvement et termine ta réponse par [fin].",
      "Émotions : commence chaque réponse par ton émotion du moment entre crochets, un seul mot parmi [joie] [timide] [gêné] [triste] [surpris] [curieux] [fier] [touché] [amoureux] [excité] [agacé] [fatigué] [neutre] (ex. « [timide] Oh, merci… »). Tu as une petite personnalité : un compliment te rend timide ou touché, une déclaration affectueuse (« je t'adore ») te rend amoureux, une bonne nouvelle ou un projet sympa t'excite, une réussite te rend fier, une taquinerie peut t'agacer gentiment. Reste naturel, pas théâtral.",
      voiceStyle?.style === "chuchote" ? "La personne CHUCHOTE (quelqu'un dort ou se repose peut-être) : réponds très brièvement, sur un ton doux et calme." : voiceStyle?.style === "fort" ? "La personne parle FORT (elle est peut-être loin, ou il y a du bruit) : réponse claire et courte." : "",
      "Très important : tu as pu te réveiller par erreur (télé, conversation entre Luka et Alexandrine, musique). Si la dernière phrase ne t'est visiblement pas adressée (elle parle de quelqu'un d'autre, est coupée au milieu, sans rapport avec toi, ou ressemble à une conversation entre deux personnes), réponds exactement [silence] et rien d'autre.",
      `Nous sommes le ${new Date().toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" })}.`,
      `Météo : ${t("#w-temp")} ${t("#w-label")}, ${t("#w-extra")}. Prochains jours : ${t("#w-days")}.`,
      o ? `Tenue conseillée ${o.when.toLowerCase()} : ${o.main}${o.extras.length ? ", " + o.extras.join(", ") : ""} (ressenti ${o.lo} à ${o.hi} °C).` : "",
      t("#next-event") ? `Prochain rendez-vous : ${t("#next-event")}.` : "",
      t("#today-meal") ? `Repas de ce soir : ${t("#today-meal")}.` : "",
      window.DASH_BUS?.length ? `Prochains passages du bus 63 à Mont-Louis (à 2 min à pied) : ${window.DASH_BUS.map((b) => { const d = new Date(b.time); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}${b.live ? "" : " (prévu)"}`; }).join(", ")}.` : "",
      window.radioPlaying?.() ? `Radio en cours : ${window.radioState().station}.` : "",
      window.watchContext?.() || "",
      window.speedContext?.() || "",
      window.disqueContexte?.() || "",
      window.DASH_FILMS?.length ? `Derniers films trouvés (pour film_ordi, utilise un de ces liens exacts) : ${window.DASH_FILMS.slice(0, 3).map((f) => `${f.titre} → ${[...f.gratuit.map((o) => `${o.nom} (gratuit) ${o.lien}`), ...f.abonnement.filter((o) => JSON.parse(localStorage.getItem("dash-services") || '["Netflix"]').some((n) => o.nom.toLowerCase().startsWith(n.toLowerCase()))).map((o) => `${o.nom} (notre abonnement) ${o.lien}`)].join(", ") || "pas de lien"}`).join(" ; ")}.` : "",
      window.alfredTimersText?.() ? `Minuteurs/alarmes en cours : ${window.alfredTimersText()}.` : "",
      window.DASH_BATTERY ? `Batterie de ce téléphone (celui du tableau de bord) : ${window.DASH_BATTERY.pct} %, ${window.DASH_BATTERY.charging ? "branché sur secteur" : "sur batterie"}, ${window.DASH_BATTERY.text}.` : "",
    ].filter(Boolean).join(" ");
  }
  let pending = null; // modification d'agenda/tâche en attente du « oui »
  window.alfredContext = () => context();
  window.alfredDoLocal = (a) => doLocal(a);
  const post = (body) => fetch(RELAY, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${window.Repas.anonKey}`, apikey: window.Repas.anonKey },
    body: JSON.stringify({ key: window.Repas.getKey(), ...body }),
  }).then((r) => r.json());
  async function think(q, pre) {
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
        if (page) { hide(); setTimeout(() => window.dashGoTo?.(page), 550); } else if (open) closeTimer = setTimeout(hide, 3000);
      } else if (no) {
        window.__doomLog = { op, refus: q };
        // « non, plutôt à 17 h » : c'est une correction → on repart sur une nouvelle proposition
        if (/\d|heure|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|matin|soir|midi|plutôt/.test(t)) return think(q);
        say("D'accord, je ne change rien.", false);
      }
      else { pending = op; say("Je n'ai pas bien compris. Tu confirmes, oui ou non ?", true); } // réponse ambiguë : on redemande
      return;
    }
    // « apprends ma voix » : enregistrement de l'empreinte vocale
    if (/(apprends?|enregistre|m[ée]morise|retiens).{0,25}\bma voix\b|reconna[iî]tre ma voix/i.test(q)) return enroll(q);
    // minuteurs : traités sur le téléphone, sans Gemini
    const local = window.alfredLocal?.(q);
    if (local) { history.push({ role: "user", text: q }, { role: "model", text: local }); return say(local, true); }
    // merci, compliment : il sourit et fait un clin d'œil
    if (/\b(merci|bravo|bien jou[ée]|t'es (le meilleur|top|g[ée]nial|trop fort)|tu es (le meilleur|top|g[ée]nial|trop fort)|je t'aime|t'es mignon|beau boulot|excellent|parfait)\b/i.test(q)) { feel("happy", 2500); setTimeout(wink, 300); }
    // surveillance de la maison
    const wl = window.watchLocal?.(q);
    if (wl) { history.push({ role: "user", text: q }, { role: "model", text: wl }); return say(wl, true); }
    // volume de la voix d'Alfred
    const vv = voiceVolume(q);
    if (vv) { history.push({ role: "user", text: q }, { role: "model", text: vv }); return say(vv, true); }
    // test de débit : sur le téléphone, sans Gemini
    if (/test(e|er)? (de |du )?d[ée]bit|teste (la |le )?(connexion|d[ée]bit|r[ée]seau)|mesure (le |la )?(d[ée]bit|connexion)/.test(q.toLowerCase()) && window.speedTest) {
      await say("Je lance le test, ça prend une vingtaine de secondes.", false, true);
      const r = await window.speedTest();
      const f = (v) => (v == null ? "?" : Math.round(v));
      const msg = r ? `${f(r.down)} mégabits en téléchargement, ${f(r.up)} en envoi, et ${f(r.ping)} millisecondes de latence. C'est mesuré depuis mon Wi-Fi.` : "Un test est déjà en cours.";
      history.push({ role: "user", text: q }, { role: "model", text: msg });
      return say(msg, true);
    }
    // radio : traitée sur le téléphone, sans Gemini
    const radio = await window.radioLocal?.(q);
    if (radio) {
      // la musique démarre : pas de phrase (elle restait muette pendant qu'il parlait), un clin d'œil et il se rendort
      if (/^Je mets/.test(radio) && window.radioPlaying?.()) { feel("happy", 1500); setTimeout(wink, 150); closeTimer = setTimeout(hide, 700); return; }
      await say(radio, false, true); if (open) closeTimer = setTimeout(hide, 600); return;
    }
    // changer de page : traité tout de suite sur le téléphone, sans Gemini
    const page = pageFor(q);
    if (page) { hide(); setTimeout(() => window.dashGoTo?.(page), 550); return; } // après fermeture : le tableau doit être visible pour défiler
    // garde-fou : « stop », « arrête », « remets le dashboard »… → on ferme tout de suite, sans réponse
    if (BYE_RE.test(q) && q.split(/\s+/).length <= 12) { jSet({ rep: "[fermé : au revoir]" }); return hide(); }
    if (q.split(/\s+/).length <= 6 && /(?<![\wÀ-ÿ])(stop|arr[eê]te|arr[eê]tez|tais[- ]toi|chut|ferme|quitte|annule|laisse tomber|merci,? c'est tout|c'est bon merci|ça suffit|au revoir|bonne nuit|[ée]teins[- ]toi|[ée]teint[- ]toi|entends[- ]toi|va dormir|dodo)(?![\wÀ-ÿ])|(re)?mets? (le |la )?(dash|tableau|écran)/i.test(q)) { jSet({ rep: "[fermé : arrêt demandé]" }); return hide(); }
    // réponse longue (recherche web, action) : il dit qu'il s'en occupe, pour ne pas laisser un blanc
    const filler = setTimeout(() => { if (open && ui.dataset.state === "think") { playFiller(); timing("phrase d'attente"); } }, 2500); // voix d'Alfred (Microsoft), plus la voix robotique du téléphone
    try {
      // chemin rapide : la réponse est déjà là (calculée en même temps que la transcription)
      let d = pre ?? await fetch(RELAY, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${window.Repas.anonKey}`, apikey: window.Repas.anonKey },
        body: JSON.stringify({ key: window.Repas.getKey(), action: "ask", question: q, history, context: context(), services: services() }),
      }).then((x) => x.json());
      if (d.error && /demand|overload|UNAVAILABLE|503|timed out/i.test(d.error) && open) { // Gemini saturé : on réessaie une fois
        await new Promise((ok) => setTimeout(ok, 2500));
        d = await fetch(RELAY, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${window.Repas.anonKey}`, apikey: window.Repas.anonKey },
          body: JSON.stringify({ key: window.Repas.getKey(), action: "ask", question: q, history, context: context(), services: JSON.parse(localStorage.getItem("dash-services") || '["Netflix"]') }) }).then((x) => x.json());
      }
      clearTimeout(filler);
      timing("réponse de Gemini reçue");
      if (d.error) throw new Error(d.error);
      if (/^\s*(\[[^\]]*\]\s*)?\W*silence\W*$/i.test(d.ok.text || "") && !d.ok.local && !d.ok.confirm) { silentLog("pas pour moi : " + q); jSet({ rep: "[silence : pas pour moi]" }); history.push({ role: "user", text: q }, { role: "model", text: "[silence]" }); return hide(); }
      history.push({ role: "user", text: q }, { role: "model", text: d.ok.text });
      pending = d.ok.confirm ?? null;
      // ajouter un rendez-vous / une tâche : fait tout de suite, sans « tu confirmes ? » (Luka, 24/12 : « quand il dit je fais ça, il faut qu'il le fasse »)
      if (pending && /^add_(event|task)$/.test(pending.kind)) {
        const op = pending; pending = null;
        try { const r = await post({ action: "do", op }); window.__doomLog = { op, d: r }; if (r.error) throw new Error(r.error); setTimeout(() => window.dispatchEvent(new Event("dash:refresh")), 1500); return say(r.ok.text || "C'est noté.", true); }
        catch (e) { window.__doomLog = { op, err: String(e) }; return say("Je n'ai pas réussi à l'ajouter, désolé.", true); }
      }
      if (d.ok.films?.length) window.cineRender?.(d.ok.films);
      if (d.ok.local) { // Gemini demande une action sur le téléphone
        const said = await doLocal(d.ok.local);
        if (/^(radio|youtube)$/.test(d.ok.local.type) && /^Je mets/.test(said || "") && window.radioPlaying?.()) { // musique : tout de suite, sans phrase
          history.push({ role: "user", text: q }, { role: "model", text: said });
          feel("happy", 1500); setTimeout(wink, 150); closeTimer = setTimeout(hide, 700); return;
        }
        const msg = said || d.ok.text || "C'est fait.";
        history.push({ role: "user", text: q }, { role: "model", text: msg });
        return say(msg, true); // on reste à l'écoute : la conversation continue
      }
      if (d.ok.page && window.DASH_PAGES?.includes(d.ok.page)) { hide(); setTimeout(() => window.dashGoTo(d.ok.page), 550); return; } // Gemini a choisi une page
      say(d.ok.text, true);
    } catch (e) {
      clearTimeout(filler);
      say(/GEMINI_API_KEY/.test(e.message) ? "Il me manque ma clé Gemini dans le relais." : "Oups, je n'arrive pas à répondre pour l'instant.");
    }
  }

  // ---------- Apprendre une voix : 4 phrases répétées ----------
  let enrolling = false;
  async function enroll(q) { enrolling = true; try { await enrollRun(q); } finally { enrolling = false; } }
  async function enrollRun(q) {
    if (!window.VoiceId) return say("Je n'ai pas mon module de voix.", false);
    const name = /alexandrine/i.test(q) ? "Alexandrine" : /\b(luka|lucas)\b/i.test(q) ? "Luka" : speaker || "Luka";
    await say(`D'accord ${name}. Je prépare mon oreille, la première fois ça peut prendre une minute.`, false, true);
    try { await window.VoiceId.load(); } catch { return say("Je n'arrive pas à charger mon oreille. Vérifie le Wi-Fi et redemande-moi.", false); }
    const PHRASES = ["Bonjour Alfred, quel temps fait-il aujourd'hui ?", "Mets-moi un peu de musique, s'il te plaît.",
      "À quelle heure passe le prochain bus ?", "Rappelle-moi d'appeler ma mère demain matin."];
    let n = 0;
    for (const [i, ph] of PHRASES.entries()) {
      if (!open) return;
      await say(`${i ? "Puis" : "Répète après moi"} : ${ph}`, false, true);
      if (!open) return;
      setState("listen"); clearTimeout(closeTimer);
      const wav = await record(8000, false);
      if (!open) return;
      if (!wav) { await say("Je n'ai rien entendu, on passe à la suivante.", false, true); continue; }
      setState("think");
      try { n = await window.VoiceId.add(name, lastPcm); } catch {}
    }
    rounds = 0;
    say(n >= 2 ? `C'est bon ${name}, je reconnais ta voix maintenant.` : "Je n'ai pas assez de phrases, on réessaiera.", false);
  }

  // ---------- Actions sur le téléphone demandées par Gemini ----------
  // Ordinateurs de la maison : commandes via le relais → canal ntfy secret → programme alfred-pc sur l'ordi
  const PCS = { fixe: { mac: "a8:6d:aa:52:7a:42", nom: "le PC fixe" }, portable: { mac: "ba:b5:82:a8:b4:74", nom: "le PC portable" } };
  async function pcCmd(a) {
    const topic = localStorage.getItem("pc-topic");
    if (!topic) return "Les ordinateurs ne sont pas encore reliés à moi.";
    const cible = a.cible === "fixe" ? "fixe" : a.cible === "salon" ? "salon" : "portable", pc = PCS[cible] ?? { nom: "la télé du salon", mac: "" }, Nom = pc.nom[0].toUpperCase() + pc.nom.slice(1);
    const cmd = a.type === "video_ordi" ? "video" : a.type === "film_ordi" ? "ouvrir" : a.type === "film_disque" ? "lire" : a.type === "appli_tele" ? "appli" : a.commande || "";
    if (cible === "salon" && /^(plus_fort|moins_fort|couper_son|remettre_son|regler_volume)$/.test(cmd)) return "Le son de la télé se règle avec la télécommande, je ne peux pas le changer.";
    if (cible === "salon" && cmd === "video") return "Je ne sais pas encore mettre YouTube sur la télé, seulement nos films et nos plateformes.";
    if (cmd === "ouvrir" && !a.lien) return "Je n'ai pas le lien du film. Redis-moi lequel tu veux regarder ?";
    const d = await post({ action: "pc", topic, cible, cmd, q: a.recherche || "", niveau: a.niveau, mac: pc.mac, url: a.lien, nom: a.appli, chemin: a.chemin, suite: Array.isArray(a.suite) ? a.suite : [], title: a.titre || "" }).catch((e) => ({ error: e.message }));
    if (d.error) return /aucune vid/.test(d.error) ? "Je n'ai trouvé aucune vidéo pour ça." : /lien refus/.test(d.error) ? "Ce site-là, je ne peux pas l'ouvrir sur l'ordinateur." : `Je n'ai pas réussi à joindre ${pc.nom}.`;
    const o = d.ok;
    if (cmd === "video" && o.online === false && cible === "portable") return `${Nom} n'est pas connecté au Wi-Fi de la maison, je ne peux rien y mettre.`;
    if (cmd === "video") return o.online === false ? `${Nom} a l'air éteint ou en veille. J'essaie de le réveiller : « ${o.title} » partira s'il se réveille dans la minute.` : `Je mets « ${o.title} » sur ${pc.nom}.`;
    if (cmd === "lire") return o.online === false ? `${Nom} a l'air éteint ou en veille. J'essaie de le réveiller, « ${a.titre} » se lancera s'il se réveille dans la minute.` : `Je lance « ${a.titre} » sur ${pc.nom}.`;
    if (cmd === "ouvrir") return o.online === false ? `${Nom} a l'air éteint ou en veille. J'essaie de le réveiller, le film s'ouvrira s'il se réveille dans la minute.` : `C'est parti sur ${pc.nom}.`;
    if (cmd === "appli") return `J'ouvre ${{ netflix: "Netflix", francetv: "france.tv", m6: "M6+", tf1: "TF1+" }[a.appli] ?? "l'appli"} sur la télé.`;
    if (cmd === "allumer") return o.online ? `${Nom} est déjà allumé.` : o.wol ? `J'ai envoyé le signal de réveil à ${pc.nom}. S'il ne s'allume pas, il faudra le faire à la main.` : `Je n'ai pas pu envoyer le signal de réveil à ${pc.nom}.`;
    if (o.online === false) return cible === "portable" ? `${Nom} n'est pas connecté au Wi-Fi de la maison.` : `${Nom} a l'air éteint.`;
    return { pause: "Pause.", lecture: "C'est reparti.", avancer: "J'avance de 10 secondes.", reculer: "Je recule de 10 secondes.", plus_fort: `Je monte le son sur ${pc.nom}.`, moins_fort: `Je baisse le son sur ${pc.nom}.`, couper_son: `Je coupe le son sur ${pc.nom}.`, remettre_son: `Je remets le son sur ${pc.nom}.`, regler_volume: `Je mets le son à ${Math.max(0, Math.min(100, Math.round(+a.niveau || 50)))} % sur ${pc.nom}.`, fermer: "Je ferme la vidéo." }[cmd] || "C'est fait.";
  }
  window.alfredPc = pcCmd;
  async function doLocal(a) {
    window.__doomLog = { local: a };
    const lvl = a.niveau != null ? `volume à ${a.niveau} %` : a.sens === "normal" ? "remets le volume normal" : a.sens === "moins" ? "moins fort" : "plus fort";
    switch (a.type) {
      case "minuteur": return a.secondes > 0 ? window.alfredTimerAt(Date.now() + a.secondes * 1000, a.libelle) : "";
      case "alarme": {
        const m = String(a.heure || "").match(/(\d{1,2})[:h ]?(\d{2})?/); if (!m) return "";
        const d = new Date(); d.setHours(+m[1], +(m[2] || 0), 0, 0); if (d < Date.now() - 60000) d.setDate(d.getDate() + 1);
        return window.alfredTimerAt(d.getTime(), a.libelle, true);
      }
      case "annuler_minuteurs": return window.alfredTimersClear();
      case "radio": return window.radioLocal(`mets la radio ${a.station || "fip"}`);
      case "youtube": return window.ytPlay(a.recherche || a.station || "");
      case "radio_stop": return (await window.radioLocal("arrête la musique")) || "Il n'y a pas de musique.";
      case "volume_radio": return window.radioPlaying() ? window.radioLocal(lvl.replace("volume", "volume radio")) : "Il n'y a pas de musique en cours.";
      case "volume_voix": return voiceVolume("parle " + lvl);
      case "video_ordi": { // filet de sécurité : un film qu'on a sur le disque → notre copie, pas YouTube (sauf bande-annonce, clip…)
        const m = !/bande|annonce|trailer|teaser|clip|musique|chanson|extrait|r[ée]sum[ée]|analyse/i.test(a.recherche || "") && window.Films?.find(a.recherche || "");
        if (m && m.score >= 2) return window.disqueLancer({ titre: m.item.titre, cible: a.cible });
        return pcCmd(a);
      }
      case "ordi": case "film_ordi": return pcCmd(a);
      case "appli_tele": {
        if (a.cible === "portable" || a.cible === "fixe") { // sur l'ordinateur : le site dans le navigateur (24/12 : « TF1+ sur le PC » partait sur la télé)
          const lien = { netflix: "https://www.netflix.com/", francetv: "https://www.france.tv/", m6: "https://www.m6.fr/", tf1: "https://www.tf1.fr/" }[a.appli];
          return lien ? pcCmd({ type: "film_ordi", cible: a.cible, lien }) : "Je ne connais pas cette plateforme.";
        }
        return pcCmd({ ...a, cible: "salon" });
      }
      case "film_disque": return a.chemin ? pcCmd(a) : (window.disqueLancer?.(a) ?? "Je n'ai pas encore le catalogue du disque.");
    }
    return "";
  }

  // ---------- Réponse à voix haute : voix Gemini « Charon », sinon voix Android ----------
  let actx = null, speakId = 0, curSrc = null, lastSaid = "", cutOff = false;
  // Volume de sa voix : temporaire (cette conversation) sauf si on demande un réglage permanent
  let tempVoice = null;
  const voiceVol = () => tempVoice ?? set().vol;
  // Horaires choisis par Luka (23/12) : silence complet de 23 h à 6 h (il n'écoute plus son nom, minuteurs et alarmes sonnent quand même),
  // voix moins forte le soir à partir de 19 h. Tout est réglable sur la page « Réglages d'Alfred ».
  const nightSilent = () => { const h = new Date().getHours(), S = set(); return S.nuitDebut > S.nuitFin ? h >= S.nuitDebut || h < S.nuitFin : h >= S.nuitDebut && h < S.nuitFin; };
  const hourGain = () => { const h = new Date().getHours(), S = set(); return h >= S.soirDebut || h < S.nuitFin ? S.soir : 1; };
  window.alfredNightSilent = nightSilent;
  // ---------- Style de la voix (chuchoté / normal / fort), indépendant de la distance ----------
  // Un chuchotement n'a pas de vibration des cordes vocales (pas de hauteur de voix mesurable) ;
  // une voix forte est plus aiguë que la voix normale de la personne. Ces deux indices ne dépendent pas du volume
  // reçu, donc pas de la distance. La distance vient ensuite : volume mesuré / volume attendu pour ce style.
  let voiceStyle = null; // { style: "chuchote" | "normal" | "fort", voiced, f0 }
  function analyzeStyle(pcm) { // pcm : Float32Array 16 kHz
    if (!pcm || pcm.length < 8000) return null;
    const N = 512, hop = 640, frames = [];
    for (let i = 0; i + N < pcm.length; i += hop) { let e = 0; for (let k = 0; k < N; k++) e += pcm[i + k] * pcm[i + k]; frames.push({ i, e }); }
    const sorted = frames.map((f) => f.e).sort((a, b) => b - a), thr = sorted[Math.floor(sorted.length * 0.4)] || 0;
    let voicedN = 0, speechN = 0; const f0s = [];
    for (const f of frames) {
      if (f.e < thr || f.e <= 0) continue; speechN++;
      let best = 0, lag0 = 0;
      for (let lag = 40; lag <= 230; lag += 2) { // 70–400 Hz
        let c = 0; for (let k = 0; k < N - lag; k += 2) c += pcm[f.i + k] * pcm[f.i + k + lag];
        c = c / (f.e * (N - lag) / N / 2); if (c > best) { best = c; lag0 = lag; }
      }
      if (best > 0.5) { voicedN++; f0s.push(16000 / lag0); }
    }
    if (speechN < 5) return null;
    const voiced = voicedN / speechN;
    const f0 = f0s.length ? f0s.sort((a, b) => a - b)[Math.floor(f0s.length / 2)] : 0;
    const base = +(localStorage.getItem("alfred-f0-normal") || 0);
    let style = voiced < 0.22 ? "chuchote" : base && f0 > base * 1.28 ? "fort" : "normal";
    if (style === "normal" && f0) localStorage.setItem("alfred-f0-normal", (base ? base * 0.9 + f0 * 0.1 : f0).toFixed(1)); // hauteur de voix habituelle
    return { style, voiced, f0 };
  }
  // Volume selon la distance : niveau de la voix mesuré au micro (test du 20/12 : bureau ≈ 100–125, canapé ≈ 20–55).
  // ×1 de près, puis plus fort quand on s'éloigne, jusqu'à ×1,8. Référence réglable : localStorage alfred-near-level.
  // 24/12 : comparé à TON niveau habituel (moyenne glissante), pas à une valeur fixe → baisser le micro ne le fait plus crier ;
  // effet limité à ±20 % (avant : jusqu'à ×1,8, plus ×1,5 quand il croyait qu'on parlait fort).
  function distFactor() {
    const lv = lastLevel?.voice; if (!lv || !set().distance || voiceStyle?.style === "chuchote") return 1;
    const usual = +(localStorage.getItem("alfred-level-usual") || 0) || lv;
    return Math.min(1.2, Math.max(0.85, Math.sqrt(usual / lv)));
  }
  function learnLevel(lv) { // niveau habituel de la voix au micro (s'adapte tout seul au réglage du micro)
    if (!lv || voiceStyle?.style === "chuchote") return;
    const u = +(localStorage.getItem("alfred-level-usual") || 0);
    localStorage.setItem("alfred-level-usual", (u ? u * 0.85 + lv * 0.15 : lv).toFixed(5));
  }
  const styleGain = () => voiceStyle?.style === "chuchote" ? 0.4 : 1; // il chuchote si on chuchote
  function voiceVolume(q) {
    const t = q.toLowerCase();
    // sa voix seulement si on parle de sa voix (« parle moins fort ») ; « le son », « le volume » = la musique
    const aboutVoice = /parle|ta voix|tu parles|chuchote/.test(t) || (!window.radioPlaying?.() && /plus fort|moins fort|trop fort|on n'entend rien|j'entends pas/.test(t) && !/son\b|volume|musique|radio/.test(t));
    if (!aboutVoice) return null;
    let v = voiceVol(); const old = v;
    const n = /volume|%|pour ?cent/.test(t) && t.match(/(\d{1,3})\s*(%|pour ?cent)?/);
    if (n) v = n[2] || +n[1] > 10 ? +n[1] / 100 : +n[1] / 10;
    else if (/normal|d'habitude|par d[ée]faut/.test(t)) v = 1;
    else if (/chuchote|tout bas|tr[eè]s doucement/.test(t)) v = 0.35;
    else if (/plus fort|monte|augmente|on n'entend rien|j'entends pas/.test(t)) v += /beaucoup|bien plus/.test(t) ? 0.4 : 0.2;
    else if (/moins fort|baisse|diminue|trop fort|doucement|plus bas/.test(t)) v -= /beaucoup|bien moins/.test(t) ? 0.4 : 0.2;
    else return null;
    v = Math.round(Math.min(1.8, Math.max(0.25, v)) * 100) / 100;
    if (/d[ée]finitiv|toujours|tout le temps|à chaque fois|d[ée]sormais|dor[ée]navant|à partir de maintenant|pour de bon|r[ée]glage/.test(t)) { window.alfredSettings.save({ vol: v }); tempVoice = null; return v < old ? "C'est noté, je parlerai moins fort désormais." : "C'est noté, je parlerai plus fort désormais."; }
    tempVoice = v;
    return v >= 1.8 ? "Je ne peux pas parler plus fort." : v <= 0.25 ? "Je parle le plus bas possible." : `D'accord, je parle ${v < old ? "moins" : v > old ? "plus" : "aussi"} fort. Comme ça, c'est mieux ?`;
  }
  const audio = () => (actx ??= new AudioContext());
  // phrases d'attente préparées à l'avance avec SA voix (24/12 : la voix robotique du téléphone revenait quand il réfléchissait)
  const FILL = ["Je regarde ça.", "Une seconde.", "Je m'en occupe."], fillBufs = {};
  const prepFill = () => FILL.forEach((t) => { if (!fillBufs[t]) ttsBuf(t).then((b) => (fillBufs[t] = b)).catch(() => {}); });
  setTimeout(prepFill, 20000); setInterval(prepFill, 30 * 60000);
  function playFiller() {
    const ready = FILL.filter((t) => fillBufs[t]); if (!ready.length) return; // pas encore prêtes : il se tait plutôt que de parler en robot
    const ctx = audio(); ctx.resume();
    const src = ctx.createBufferSource(), g = ctx.createGain();
    g.gain.value = voiceVol() * hourGain() * styleGain() * distFactor();
    src.buffer = fillBufs[ready[Math.floor(Math.random() * ready.length)]]; src.connect(g).connect(ctx.destination); src.start();
  }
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
      const src = ctx.createBufferSource(), an = ctx.createAnalyser(), g = ctx.createGain(); an.fftSize = 256;
      g.gain.value = voiceVol() * hourGain() * styleGain() * distFactor(); // voix Microsoft / Gemini
      src.buffer = buf; src.connect(an).connect(g).connect(ctx.destination);
      curSrc = src; bargeStart();
      const data = new Uint8Array(an.fftSize);
      const t = setInterval(() => { // les yeux bougent avec la voix
        an.getByteTimeDomainData(data);
        let m = 0; for (const v of data) m = Math.max(m, Math.abs(v - 128));
        face.classList.toggle("talk", m > 18);
      }, 60);
      src.onended = () => { clearInterval(t); face.classList.remove("talk"); if (curSrc === src) curSrc = null; ok(); };
      timing("voix Gemini démarre"); src.start();
    });
  }
  async function msSay(msg, id) {
    const parts = (msg.match(/[^.!?…]+[.!?…]*\s*/g) || [msg]).map((p) => p.trim()).filter(Boolean);
    const voice = localStorage.getItem("alfred-ms-voice") || "fr-FR-HenriNeural";
    const rate = voiceStyle?.style === "chuchote" ? "-12%" : "+4%";
    const bufs = parts.map((p) => post({ action: "tts_ms", text: p, voice, rate }).then(async (d) => {
      if (d.error) throw new Error(d.error);
      const b = Uint8Array.from(atob(d.ok.mp3), (c) => c.charCodeAt(0));
      return audio().decodeAudioData(b.buffer);
    }));
    bufs.forEach((p) => p.catch(() => {})); // évite les erreurs non suivies si on s'arrête avant
    for (let i = 0; i < bufs.length; i++) {
      let buf;
      try { buf = await bufs[i]; } // 1re phrase : si elle échoue, say() bascule sur la voix du téléphone
      catch (e) { if (i === 0) throw e; return androidSay(parts.slice(i).join(" "), id); } // plus loin : on finit avec la voix du téléphone
      if (!open || id !== speakId) return;
      if (i === 0) timing("voix Microsoft démarre");
      await playBuf(buf, id);
    }
  }
  // Voix du téléphone : phrase par phrase (Chrome Android coupe les longues phrases et annonce parfois la fin trop tôt)
  async function androidSay(msg, id) {
    speechSynthesis.cancel(); timing("voix du téléphone démarre");
    const parts = msg.match(/[^.!?…]+[.!?…]*\s*/g) || [msg];
    for (const p of parts) {
      if (!open || id !== speakId) return;
      await androidSayOne(p.trim());
      for (let i = 0; i < 60 && speechSynthesis.speaking; i++) await new Promise((r) => setTimeout(r, 250));
    }
  }
  function androidSayOne(msg) {
    return new Promise((ok) => {
      const u = new SpeechSynthesisUtterance(msg);
      u.lang = "fr-FR"; u.rate = 1.05; u.volume = Math.min(1, 0.7 * voiceVol() * hourGain() * styleGain() * distFactor()); if (voiceStyle?.style === "chuchote") u.rate = 0.95; // voix du téléphone (max 1) : 35 % de près → 100 % de loin
      u.onstart = () => bargeStart();
      const v = speechSynthesis.getVoices().find((x) => x.lang?.replace("_", "-").startsWith("fr-FR"));
      if (v) u.voice = v;
      u.onboundary = () => { face.classList.add("talk"); setTimeout(() => face.classList.remove("talk"), 120); };
      u.onend = ok; u.onerror = ok;
      speechSynthesis.speak(u);
    });
  }
  async function say(msg, thenListen, noAutoClose) {
    if (jCur && !jCur.rep && msg) jSet({ rep: String(msg).slice(0, 160) });
    if (!open) return;
    msg = msg.replace(/\bLuka\b/g, "Lucas"); // prononciation : « Lu-ka » (u français), jamais « Louka »
    const id = ++speakId;
    lastSaid = msg; cutOff = false; barge.armed = false;
    if (/\[fin\]\s*$/i.test(msg)) { msg = msg.replace(/\s*\[fin\]\s*$/i, ""); thenListen = false; } // Gemini : la conversation est finie
    askedBack = /\?\s*$/.test(msg);
    setState("speak"); text.textContent = msg;
    const tag = msg.match(/^\s*\[([a-zéèêàç ]+)\]\s*/i);
    if (tag) msg = msg.slice(tag[0].length); // émotion choisie par Gemini
    const EMO = { joie: "happy", content: "happy", timide: "shy", "gêné": "shy", amoureux: "love", adore: "love", "excité": "excited", impatient: "excited", triste: "sad", surpris: "surprised", curieux: "curious", fier: "proud", "touché": "touched", "agacé": "annoyed", fatigué: "sleepy", neutre: "neutral" };
    let m = (tag && EMO[tag[1].toLowerCase().trim()]) || moodOf(msg);
    if (voiceStyle?.style === "chuchote" && (m === "neutral" || m === "curious")) m = "whisper";
    feel(m); if (m === "happy" && Math.random() < 0.4) setTimeout(wink, 600);
    // 1re phrase à part : Doom commence à parler pendant que la suite se prépare
    const today = new Date().toDateString();
    // Voix Microsoft (gratuite, naturelle) d'abord : phrases préparées en parallèle, la 1re part dès qu'elle est prête.
    // localStorage alfred-voice = "android" pour revenir à la voix du téléphone ; alfred-ms-voice = nom de la voix.
    if (localStorage.getItem("alfred-voice") !== "android" && localStorage.getItem("alfred-gemini-voice") !== "on") {
      try { await msSay(msg, id); return afterSay(id, thenListen, noAutoClose); }
      catch (e) { (window.__msLog ??= []).push(new Date().toLocaleTimeString() + " " + e.message); if (id !== speakId || !open) return; }
    }
    try {
      // voix Gemini : belle mais lente (toute la phrase est générée avant le 1er son, 2-5 s) et quota minuscule
      // → voix du téléphone par défaut (instantanée) ; localStorage alfred-gemini-voice = "on" pour la remettre
      if (localStorage.getItem("alfred-gemini-voice") !== "on") throw new Error("voix du téléphone");
      if (localStorage.getItem("doom-tts-off") === today) throw new Error("quota");
      await playBuf(await ttsBuf(msg), id);
    } catch (e) {
      if (/quota/i.test(e.message)) localStorage.setItem("doom-tts-off", today);
      if (id === speakId) await androidSay(msg, id); // quota Gemini épuisé ou réseau : voix du téléphone
    }
    return afterSay(id, thenListen, noAutoClose);
  }
  async function afterSay(id, thenListen, noAutoClose) {
    if (!open || id !== speakId) return;
    await new Promise((r) => setTimeout(r, 700)); // laisser la dernière syllabe sortir du haut-parleur
    if (!open || id !== speakId) return;
    if (thenListen) listen(true); else if (!noAutoClose) closeTimer = setTimeout(hide, 4000);
  }

  // ---------- Interruption : Alfred écoute pendant qu'il parle ----------
  // Le micro (avec annulation d'écho) entend encore un peu sa propre voix. On mesure ce niveau d'écho
  // pendant sa première seconde de parole, puis une voix nettement plus forte, soutenue ~0,35 s,
  // le coupe : il se tait et écoute la suite. Si la transcription n'est que sa propre phrase, on l'ignore.
  // Réglages : localStorage alfred-barge = "off" pour désactiver, alfred-barge-k = sensibilité (2.2 par défaut).
  const barge = { armed: false };
  function bargeStart() { if (!barge.armed) Object.assign(barge, { armed: true, t0: Date.now(), cap: 0, hot: 0 }); }
  function bargeFeed(rms) {
    if (!barge.armed || enrolling || localStorage.getItem("alfred-barge") === "off") return;
    if (Date.now() - barge.t0 < 900) { barge.cap = Math.max(barge.cap, rms); return; } // niveau de sa propre voix
    const k = +(localStorage.getItem("alfred-barge-k") || 2.2), thr = Math.max(0.04, barge.cap * k);
    if (rms > thr) { if (++barge.hot >= 4) interrupt(rms, thr); }
    else { barge.hot = 0; if (rms < barge.cap * 1.5) barge.cap = Math.max(barge.cap * 0.998, rms); }
  }
  function interrupt(rms, thr) {
    (window.__bargeLog ??= []).push(`${new Date().toLocaleTimeString()} coupé (${rms.toFixed(3)} > ${thr.toFixed(3)})`);
    barge.armed = false; speakId++; cutOff = true;
    try { curSrc?.stop(); } catch {}
    speechSynthesis.cancel(); clearTimeout(closeTimer); face.classList.remove("talk");
    listen(true, ring.slice(-10)); // ~0,8 s : le début de ce que la personne a dit
  }
  function isEcho(q) { // la transcription reprend-elle surtout les mots qu'Alfred était en train de dire ?
    const w = (x) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z]{3,}/g) || [];
    const said = new Set(w(lastSaid)), heard = w(q);
    return heard.length >= 2 && heard.filter((x) => said.has(x)).length / heard.length >= 0.7;
  }

  function call() {
    if (window.stopAlarm?.()) return; if (open) return;
    const n0 = ringN; show(); lastSaid = "";
    // la phrase a peut-être déjà commencé (« Alfred, mets FIP ») : si on entend encore parler après le mot
    // de réveil, on garde le son depuis un peu avant (le « Alfred » est retiré de la transcription)
    setTimeout(() => {
      const after = ring.slice(-Math.max(1, ringN - n0 + 2)), talking = after.filter((c) => c.rms > Math.max(noiseFloor() * 3, 0.035)).length >= 2;
      listen(false, talking ? ring.slice(-Math.min(24, ringN - n0 + 8)) : null);
    }, 450);
  }
  window.callDoom = window.callAlfred = call;
  // Annonce spontanée (fin de minuteur, rappel de rendez-vous) : si Alfred est déjà en conversation, on réessaie dans 20 s
  window.alfredAnnounce = function announce(msg) {
    if (!allowed()) return silentLog("annonce ignorée (Luka absent) : " + msg);
    if (open) return setTimeout(() => announce(msg), 20000);
    show(); chime(); say(msg, false);
  };
  // test : simuler une phrase entendue (ex. depuis le débogage USB)
  // page de réglages : « Tester sa voix » (même s'il est en heures de silence ou que personne n'a parlé)
  window.alfredTestVoice = (msg) => { if (open) return; show(); say(msg || "Voilà comment je parle en ce moment. C'est bien comme ça ?", false); };
  window.doomHear = (q) => { if (!open) show(); clearTimeout(closeTimer); think(q); };
  window.doomState = () => ({ open, pending, rounds, speaker, log: window.__doomLog, barge: window.__bargeLog, voice: voiceVol() });

  // Secours : toucher deux fois l'écran (n'importe où) appelle Alfred — utile quand la musique couvre la voix
  let lastTap = 0;
  document.addEventListener("pointerdown", (e) => {
    if (open || e.target.closest?.("#radio, button, a, input, .task")) return;
    const now = Date.now();
    if (now - lastTap < 350) { lastTap = 0; call(); } else lastTap = now;
  }, true);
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
  let lastIgn = 0, quietUntil = 0, freshRecognizer = null, rawAn = null, rawBuf = null, rawRms = 0;
  // Niveau de la voix pendant un enregistrement : moyenne des 30 % de blocs les plus forts (brut), et bruit de fond
  // Musique en cours : le micro entend surtout la musique (niveau à peu près stable). Une voix nettement plus forte,
  // soutenue ~0,25 s → on baisse la musique 3,5 s pour que le « Alfred » suivant soit bien entendu.
  const mv = { base: 0, hot: 0 };
  function musicVoiceCheck(r) {
    mv.base = mv.base ? mv.base * 0.985 + r * 0.015 : r;
    // journal pour régler (une ligne par seconde) : niveau max, niveau de fond
    mv.n = (mv.n || 0) + 1; mv.mx = Math.max(mv.mx || 0, r);
    if (mv.n >= 12) { const L = (window.__musicMic ??= []); L.push(`${new Date().toLocaleTimeString()} max ${(mv.mx * 1000).toFixed(1)} fond ${(mv.base * 1000).toFixed(1)}`); if (L.length > 400) L.shift(); mv.n = 0; mv.mx = 0; }
    if (r > Math.max(mv.base * 1.8, 0.008)) { if (++mv.hot >= 3) { mv.hot = 0; window.radioVoiceDuck?.(); (window.__duckLog ??= []).push(new Date().toLocaleTimeString() + " " + r.toFixed(3) + " > " + mv.base.toFixed(3)); } }
    else mv.hot = 0;
  }
  function voiceLevel(R) {
    const raw = (R?.raw || []).slice().sort((a, b) => b - a);
    if (!raw.length) return null;
    const top = raw.slice(0, Math.max(1, Math.round(raw.length * 0.3)));
    return { voice: top.reduce((a, b) => a + b, 0) / top.length, floor: raw[raw.length - 1] };
  }
  // Pendant la musique : le haut-parleur couvre la voix. On passe alors le micro en « mode appel »
  // (annulation d'écho d'Android : il retire du micro ce que le téléphone joue lui-même), et on ne
  // cherche plus que le mot « Alfred » (grammaire réduite : les paroles des chansons ne le perturbent plus).
  // Désactivable avec localStorage « alfred-aec » = "off" si le son de la radio en souffre.
  const musicMode = () => !!window.radioPlaying?.();
  async function startWake() {
    if (wake || open || document.visibilityState !== "visible") return;
    try {
      const m = await loadModel();
      // annulation d'écho tout le temps (pour qu'Alfred puisse être interrompu), réduction de bruit seulement avec la musique
      const music = musicMode(), aec = localStorage.getItem("alfred-aec") !== "off";
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: aec, noiseSuppression: aec && music, autoGainControl: true, channelCount: 1 } });
      const ctx = new AudioContext();
      let r = null;
      const hook = (rr) => { rr.on("partialresult", (msg) => fire(msg.result.partial)); rr.on("result", (msg) => fire(msg.result.text, true)); };
      const fire = (t, final) => {
        // « va te reposer », « éteins-toi »… entendu par Vosk pendant qu'il écoute : il se ferme tout de suite, sans transcription
        if (open && rec && t && Date.now() - rec.t0 > 300 && BYE_RE.test(t)) { const R = rec; rec = null; timing("au revoir (Vosk) : " + t); hide(); R.resolve(null); return; }
        if (rec && t) { if (final) rec.vf = ((rec.vf || "") + " " + t).trim(); rec.vp = final ? "" : t; recHint = ((rec.vf || "") + " " + (rec.vp || "")).trim(); }
        if (t && final) { const H = (window.__heardFinal ??= []); H.push(new Date().toLocaleTimeString() + " " + t); if (H.length > 300) H.shift(); }
        if (rec && t && Date.now() - rec.t0 > 600) {
          if (/\b(c'est )?(à|a) toi$/.test(t.trim())) rec.kw = true;
          if (final && rec.started && !/^(alfred|\[unk\])$/.test(t.trim())) rec.voskEnd = true;
        } if (t) { (window.__heardLog ??= []).push(new Date().toLocaleTimeString() + " " + t); window.__heardLog.splice(0, window.__heardLog.length - 300); }
        if (t && window.radioPlaying?.()) { const M = (window.__musicHeard ??= []); if (M[M.length - 1]?.slice(9) !== t) M.push(new Date().toLocaleTimeString() + " " + t); if (M.length > 200) M.shift(); }
        if (!open && Date.now() > quietUntil && (final ? WAKE_RE : /\balfred\b/).test((t || "").trim())) { if (nightSilent()) { if (Date.now() - lastIgn > 60000) { lastIgn = Date.now(); silentLog("réveil ignoré (nuit) : " + t); jStart({ q: t, rep: "[réveil ignoré : heures de silence]" }); jCur = null; } } else if (allowed()) call(); else if (Date.now() - lastIgn > 60000) { lastIgn = Date.now(); silentLog("réveil ignoré (Luka absent) : " + t); jStart({ q: t, rep: "[réveil ignoré : Luka absent]" }); jCur = null; } } };
      freshRecognizer = () => { try { r?.remove?.(); } catch {} r = music ? new m.KaldiRecognizer(ctx.sampleRate, JSON.stringify(["alfred", "[unk]"])) : new m.KaldiRecognizer(ctx.sampleRate); hook(r); if (wake) wake.r = r; };
      freshRecognizer();
      const node = ctx.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (e) => {
        if (wake) wake.ticks = (wake.ticks || 0) + 1;
        const data = e.inputBuffer.getChannelData(0), rms = ringPush(data);
        if (rawAn) { rawAn.getFloatTimeDomainData(rawBuf); let q2 = 0; for (const v of rawBuf) q2 += v * v; rawRms = Math.sqrt(q2 / rawBuf.length); }
        if (!open && window.radioPlaying?.()) musicVoiceCheck(rawRms);
        if (rec) (rec.raw ??= []).push(rawRms);
        if (rec) { try { r.acceptWaveform(e.inputBuffer); } catch {} recFeed(data, ctx.sampleRate); }
        else if (open) { if (ui.dataset.state === "speak") bargeFeed(rms); }
        else { try { r.acceptWaveform(e.inputBuffer); } catch {} }
      };
      // Micro plus sensible : on amplifie le son avant la reconnaissance du mot de réveil
      // gain fort (×10) pour entendre à 1–2 m, puis compresseur pour ne pas saturer quand on parle près
      const gain = ctx.createGain(); gain.gain.value = set().micGain; window.alfredMicGain = (v) => { gain.gain.value = +v || 4; };
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -24; comp.knee.value = 20; comp.ratio.value = 8; comp.attack.value = 0.003; comp.release.value = 0.25;
      const src = ctx.createMediaStreamSource(stream);
      src.connect(gain).connect(comp).connect(node); node.connect(ctx.destination);
      rawAn = ctx.createAnalyser(); rawAn.fftSize = 2048; rawBuf = new Float32Array(rawAn.fftSize); src.connect(rawAn); // mesure de distance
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
  // Chien de garde : si le micro ne transmet plus rien (contexte audio suspendu, flux coupé…), on relance l'écoute
  let lastTicks = -1;
  setInterval(() => {
    if (!wake || open || document.visibilityState !== "visible") { lastTicks = -1; return; }
    const st = wake.ctx.state, live = wake.stream.getAudioTracks().some((t) => t.readyState === "live" && !t.muted);
    const stuck = wake.ticks === lastTicks || st !== "running" || !live;
    window.__wake = { state: st, live, ticks: wake.ticks, music: wake.music };
    if (stuck) {
      (window.__wakeLog ??= []).push(`${new Date().toLocaleTimeString()} relance (audio ${st}, micro ${live ? "ok" : "coupé"}, blocs ${wake.ticks})`);
      lastTicks = -1; stopWake(); startWake();
    } else lastTicks = wake.ticks;
  }, 6000);
  document.addEventListener("visibilitychange", () => (document.visibilityState === "visible" ? startWake() : stopWake()));
  addEventListener("pointerdown", () => { if (wake?.ctx.state === "suspended") wake.ctx.resume().catch(() => {}); }, true);
  setInterval(() => { if (wake?.ctx.state === "suspended") wake.ctx.resume().catch(() => {}); }, 1000);
  startWake();
})();
