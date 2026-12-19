// « Doom », l'assistant vocal du tableau de bord.
// Réveil : le mot « Doom », reconnu SUR le téléphone (Vosk, hors ligne, rien n'est envoyé).
// Ensuite seulement : la question part à la reconnaissance vocale de Chrome, puis au relais (Gemini),
// et la réponse est lue à voix haute pendant que les yeux s'animent.
// Secours : appui long (1 s) sur l'horloge.
(() => {
  const RELAY = "https://gcbmaihnulhvhtfyfvfr.supabase.co/functions/v1/dash";
  const MODEL_URL = "models/vosk-fr.tar.gz";
  // Mot de réveil « Doom » : pas un mot français, le modèle l'entend « doum », « dom », « doume »…
  const WAKE_RE = /\b(doo?m|dou+m+e?|dhoum|dome?)\b/;
  const VOSK_JS = "https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js";
  const $ = (id) => document.getElementById(id);

  // ---------- Écran ----------
  const ui = document.createElement("div");
  ui.id = "claude";
  ui.innerHTML = `<div class="c-face"><div class="c-eye"></div><div class="c-eye"></div></div>
    <div class="c-dots"><i></i><i></i><i></i></div><div class="c-text"></div>`;
  document.body.appendChild(ui);
  const face = ui.querySelector(".c-face"), text = ui.querySelector(".c-text");
  const setState = (s) => (ui.dataset.state = s);
  let open = false, history = [], closeTimer = null;

  function show() {
    open = true; clearTimeout(closeTimer);
    document.body.classList.add("claude-on");
    text.textContent = ""; setState("wake");
    chime();
  }
  function hide() {
    open = false; speechSynthesis.cancel(); speakId++;
    try { rec?.abort(); } catch {}
    document.body.classList.remove("claude-on");
    setState("off"); history = [];
    setTimeout(startWake, 800);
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

  // ---------- Écoute de la question (Chrome) ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  function listen(followUp) {
    if (!SR) { say("La reconnaissance vocale n'est pas disponible sur ce téléphone."); return; }
    setState("listen");
    rec = new SR(); rec.lang = "fr-FR"; rec.interimResults = true; rec.maxAlternatives = 1;
    let final = "";
    rec.onresult = (e) => {
      const r = [...e.results].map((x) => x[0].transcript).join(" ");
      text.textContent = r; face.classList.add("hear"); setTimeout(() => face.classList.remove("hear"), 150);
      if (e.results[e.results.length - 1].isFinal) final = r;
    };
    rec.onerror = () => {};
    rec.onend = () => {
      rec = null;
      if (!open) return;
      if (final.trim()) think(final.trim());
      else if (followUp) hide();
      else { text.textContent = "Je t'écoute… (touche l'écran pour fermer)"; closeTimer = setTimeout(hide, 4000); }
    };
    rec.start();
  }

  // ---------- Réflexion (relais → Gemini) ----------
  function context() {
    const t = (sel) => document.querySelector(sel)?.textContent.trim().replace(/\s+/g, " ") ?? "";
    const o = window.DASH_OUTFIT;
    return [
      `Nous sommes le ${new Date().toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" })}.`,
      `Météo : ${t("#w-temp")} ${t("#w-label")}, ${t("#w-extra")}. Prochains jours : ${t("#w-days")}.`,
      o ? `Tenue conseillée ${o.when.toLowerCase()} : ${o.main}${o.extras.length ? ", " + o.extras.join(", ") : ""} (ressenti ${o.lo} à ${o.hi} °C).` : "",
      t("#next-event") ? `Prochain rendez-vous : ${t("#next-event")}.` : "",
      t("#today-meal") ? `Repas de ce soir : ${t("#today-meal")}.` : "",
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
      if (/^(oui|ouais|ok|okay|vas-y|d'accord|c'est bon|exact|confirme|parfait|yes)/i.test(q.trim())) {
        try { const d = await post({ action: "do", op }); if (d.error) throw new Error(d.error); say(d.ok.text, false); }
        catch { say("Je n'ai pas réussi à le faire, désolé.", false); }
      } else say("D'accord, je ne change rien.", false);
      return;
    }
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
  function androidSay(msg) {
    return new Promise((ok) => {
      const u = new SpeechSynthesisUtterance(msg);
      u.lang = "fr-FR"; u.rate = 1.05;
      const v = speechSynthesis.getVoices().find((x) => x.lang?.replace("_", "-").startsWith("fr-FR"));
      if (v) u.voice = v;
      u.onboundary = () => { face.classList.add("talk"); setTimeout(() => face.classList.remove("talk"), 120); };
      u.onend = ok; u.onerror = ok;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    });
  }
  async function say(msg, thenListen) {
    if (!open) return;
    const id = ++speakId;
    setState("speak"); text.textContent = msg;
    // 1re phrase à part : Doom commence à parler pendant que la suite se prépare
    const m = msg.match(/^(.+?[.!?…])\s+(.+)$/s);
    const parts = m && m[1].length > 12 ? [m[1], m[2]] : [msg];
    const bufs = parts.map((p) => ttsBuf(p));
    try {
      for (const b of bufs) await playBuf(await b, id);
    } catch {
      if (id === speakId) await androidSay(msg); // quota Gemini épuisé ou réseau : voix du téléphone
    }
    if (!open || id !== speakId) return;
    thenListen ? listen(true) : (closeTimer = setTimeout(hide, 3000));
  }

  function call() { if (open) return; stopWake(); show(); setTimeout(() => listen(false), 450); }
  window.callDoom = call;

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
  async function startWake() {
    if (wake || open || document.visibilityState !== "visible") return;
    try {
      const m = await loadModel();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });
      const ctx = new AudioContext();
      const r = new m.KaldiRecognizer(ctx.sampleRate);
      const fire = (t) => { window.__heard = t; if (WAKE_RE.test(t || "")) { stopWake(); call(); } };
      r.on("partialresult", (msg) => fire(msg.result.partial));
      r.on("result", (msg) => fire(msg.result.text));
      const node = ctx.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (e) => { try { r.acceptWaveform(e.inputBuffer); } catch {} };
      // Micro plus sensible : on amplifie le son avant la reconnaissance du mot de réveil
      // gain fort (×10) pour entendre à 1–2 m, puis compresseur pour ne pas saturer quand on parle près
      const gain = ctx.createGain(); gain.gain.value = 10;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -24; comp.knee.value = 20; comp.ratio.value = 8; comp.attack.value = 0.003; comp.release.value = 0.25;
      ctx.createMediaStreamSource(stream).connect(gain).connect(comp).connect(node); node.connect(ctx.destination);
      wake = { stream, ctx, node, r };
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
  document.addEventListener("visibilitychange", () => (document.visibilityState === "visible" ? startWake() : stopWake()));
  startWake();
})();
