#!/usr/bin/env python3
"""Relais du salon : tourne dans Termux sur le téléphone du tableau de bord (toujours allumé, à la maison).

Écoute le canal ntfy des PC (le même secret PC_TOPIC) et n'agit que sur les commandes « cible: salon »,
SIGNÉES par le relais Supabase (même clé que les PC : HMAC-SHA256, ±90 s, jeton à usage unique).
Il pilote la Fire TV du salon par ADB sur le Wi-Fi de la maison :
  lire   → VLC ouvre le fichier du disque de la Freebox (partage Windows, lecture seule)
  pause / lecture / avancer / reculer (10 s) / fermer / plus_fort / moins_fort / couper_son / remettre_son → touches de la télécommande

Fichiers privés (dans le dossier de Termux, 600) : ~/.phonedash/{topic, sign, smb_user, smb_pass, tv}
"""
import hashlib
import hmac
import json
import pathlib
import re
import subprocess
import time
import urllib.parse
import urllib.request

CFG = pathlib.Path.home() / ".phonedash"
TOPIC = (CFG / "topic").read_text().strip()
SIGN_KEY = (CFG / "sign").read_text().strip().encode()
TV = (CFG / "tv").read_text().strip() if (CFG / "tv").exists() else "192.168.1.153:5555"
LOG = CFG / "salon.log"
NONCE_FILE = CFG / "nonces.json"
FILE_RE = re.compile(r"^(Film|Film Luka)/[^\x00]+\.(mkv|mp4|avi|m4v|mov|wmv|ts|m2ts|webm|mpg|mpeg)$", re.I)
KEYS = {"pause": "85", "lecture": "85", "avancer": "90", "reculer": "89", "plus_fort": "24", "moins_fort": "25", "couper_son": "164", "remettre_son": "164"}

try:
    SEEN = {k: float(v) for k, v in json.loads(NONCE_FILE.read_text()).items()}
except (OSError, ValueError, AttributeError):
    SEEN = {}


def log(msg):
    line = time.strftime("%d/%m %H:%M:%S ") + msg
    print(line, flush=True)
    with LOG.open("a") as f:
        f.write(line + "\n")


def signed_ok(m):
    sig, ts, n = m.get("sig"), m.get("ts"), m.get("n")
    if not isinstance(sig, str) or not isinstance(ts, (int, float)) or not isinstance(n, str):
        return False
    body = {k: v for k, v in m.items() if k != "sig"}
    canon = json.dumps(dict(sorted(body.items())), separators=(",", ":"), ensure_ascii=False)
    good = hmac.new(SIGN_KEY, canon.encode(), hashlib.sha256).hexdigest()
    now = time.time()
    if not hmac.compare_digest(good, sig) or abs(now - ts) > 90 or n in SEEN:
        return False
    SEEN[n] = now
    for k, t in list(SEEN.items()):
        if now - t > 300:
            del SEEN[k]
    NONCE_FILE.write_text(json.dumps(SEEN))
    NONCE_FILE.chmod(0o600)
    return True


def adb(*args, timeout=20):
    subprocess.run(["adb", "connect", TV], capture_output=True, timeout=15)
    r = subprocess.run(["adb", "-s", TV, *args], capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0 or "error" in (r.stderr or "").lower():
        log(f"adb {args[:2]} : {(r.stderr or r.stdout).strip()[:200]}")
    return r


def play(chemin):
    if not isinstance(chemin, str) or ".." in chemin or not FILE_RE.match(chemin):
        log(f"fichier refusé : {chemin!r}")
        return
    q = lambda x: urllib.parse.quote(x, safe="")
    url = (f"smb://{q((CFG / 'smb_user').read_text().strip())}:{q((CFG / 'smb_pass').read_text().strip())}"
           f"@192.168.1.254/DD%20Alexandrine/{urllib.parse.quote(chemin)}")
    adb("shell", "input", "keyevent", "224")  # réveille la télé si elle est en veille
    adb("shell", "am", "force-stop", "org.videolan.vlc")  # un film déjà en cours : VLC ignorerait le nouveau
    time.sleep(1)
    adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-t", "video/*", "-d", f"'{url}'",
        "-n", "org.videolan.vlc/org.videolan.vlc.gui.video.VideoPlayerActivity")


def main():
    since, seen = "90s", set()
    log("démarrage (salon)")
    while True:
        try:
            with urllib.request.urlopen(f"https://ntfy.sh/{TOPIC}/json?since={since}", timeout=120) as r:
                for line in r:
                    e = json.loads(line)
                    if e.get("event") != "message" or e["id"] in seen:
                        continue
                    seen.add(e["id"])
                    since = e["id"]
                    try:
                        m = json.loads(e.get("message", ""))
                    except ValueError:
                        continue
                    if m.get("cible") != "salon":
                        continue
                    if not signed_ok(m):
                        log(f"commande NON signée ou invalide, refusée : {m.get('cmd')}")
                        continue
                    cmd = m.get("cmd")
                    log(f"{cmd} {m.get('title', '')}")
                    if cmd == "lire":
                        play(m.get("chemin"))
                    elif cmd == "fermer":
                        adb("shell", "am", "force-stop", "org.videolan.vlc")
                        adb("shell", "input", "keyevent", "3")
                    elif cmd in KEYS:
                        adb("shell", "input", "keyevent", KEYS[cmd])
        except Exception as ex:  # coupure réseau, veille… on se reconnecte
            log(f"connexion : {ex}")
            time.sleep(5)


if __name__ == "__main__":
    main()
