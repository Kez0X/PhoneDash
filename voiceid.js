// Reconnaissance du locuteur (empreinte vocale), entièrement sur le téléphone : rien n'est envoyé.
// Modèle WavLM « speaker verification » (Transformers.js, ~100 Mo téléchargés une seule fois puis gardés en cache).
// Empreintes enregistrées dans localStorage « voiceprints » : { Luka: [[…], …], Alexandrine: […] }.
// Sert à savoir qui parle, et plus tard au niveau de sécurité des actions sensibles (voix reconnue + mot de passe).
(() => {
  const TJS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/dist/transformers.min.js";
  const MODEL = "Xenova/wavlm-base-plus-sv";
  const KEY = "voiceprints";
  const THRESHOLD = () => +(localStorage.getItem("voice-threshold") || 0.8); // à ajuster d'après les scores du journal
  let loading = null;

  function load() {
    return (loading ??= (async () => {
      const T = await import(TJS);
      T.env.allowLocalModels = false;
      const processor = await T.AutoProcessor.from_pretrained(MODEL);
      const model = await T.AutoModel.from_pretrained(MODEL, { dtype: "q8" });
      return { processor, model };
    })().catch((e) => { loading = null; throw e; }));
  }
  // ~1,5 s de calcul par seconde de son sur le Poco : on n'analyse qu'un extrait (après le tout début)
  async function embed(pcm16k, maxSec = 2) {
    const { processor, model } = await load();
    const skip = pcm16k.length > 16000 * (maxSec + 0.3) ? 4800 : 0;
    pcm16k = pcm16k.subarray(skip, skip + 16000 * maxSec);
    const { embeddings } = await model(await processor(pcm16k));
    const v = Array.from(embeddings.data), n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  }
  const cos = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const prints = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };

  window.VoiceId = {
    load,
    enrolled: () => Object.keys(prints()),
    async add(name, pcm) { const p = prints(); (p[name] ??= []).push(await embed(pcm, 3)); p[name] = p[name].slice(-8); localStorage.setItem(KEY, JSON.stringify(p)); return p[name].length; },
    forget(name) { const p = prints(); delete p[name]; localStorage.setItem(KEY, JSON.stringify(p)); },
    // → { name, score, scores } ; name vide si personne n'atteint le seuil
    async identify(pcm) {
      const p = prints(); if (!Object.keys(p).length || !pcm || pcm.length < 16000 * 0.8) return null;
      const e = await embed(pcm), scores = {};
      for (const [n, list] of Object.entries(p)) scores[n] = Math.max(...list.map((x) => cos(x, e)));
      const [best, score] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
      const r = { name: score >= THRESHOLD() ? best : "", score: +score.toFixed(3), scores };
      window.__voice = { ...r, t: Date.now() };
      return r;
    },
    // pour la sécurité plus tard : la dernière phrase vient-elle bien de cette personne ?
    verified: (name, maxAgeMs = 30000) => !!window.__voice && window.__voice.name === name && Date.now() - window.__voice.t < maxAgeMs,
  };
  // si des empreintes existent, on prépare le modèle en arrière-plan
  if (Object.keys(prints()).length) setTimeout(() => load().catch(() => {}), 15000);
})();
