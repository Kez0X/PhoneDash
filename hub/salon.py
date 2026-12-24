#!/usr/bin/env python3
"""Relais du salon : tourne dans Termux sur le téléphone du tableau de bord (toujours allumé, à la maison).

Écoute le canal ntfy des PC (le même secret PC_TOPIC) et n'agit que sur les commandes « cible: salon »,
SIGNÉES par le relais Supabase (même clé que les PC : HMAC-SHA256, ±90 s, jeton à usage unique).
Il pilote la Fire TV du salon par ADB sur le Wi-Fi de la maison :
  lire   → VLC ouvre le fichier du disque de la Freebox (partage Windows, lecture seule)
  pause / lecture / avancer / reculer (10 s) / fermer
  appli (netflix, francetv, m6, tf1) / ouvrir (lien d'un film sur l'une de ces plateformes) / plus_fort / moins_fort / couper_son / remettre_son → touches de la télécommande

Fichiers privés (dans le dossier de Termux, 600) : ~/.phonedash/{topic, sign, smb_user, smb_pass, tv}
"""
import hashlib
import http.server
import secrets
import socket
import threading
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


NOW = {"liste": [], "chemin": None}  # ce qui a été envoyé à la télé (pour reconnaître l'épisode en cours)


def my_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((TV.split(":")[0], 9))
        return s.getsockname()[0]


def serve_once(body, seconds=60):
    """Sert la liste de lecture UNE fois, sur le Wi-Fi de la maison, à une adresse aléatoire, pendant 60 s au plus
    (elle contient l'identifiant du partage : jamais écrite sur la télé)."""
    token = secrets.token_hex(16)

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            ok = self.path == f"/{token}.m3u" and self.client_address[0] == TV.split(":")[0]
            self.send_response(200 if ok else 404)
            self.send_header("Content-Type", "audio/x-mpegurl")
            self.end_headers()
            if ok:
                self.wfile.write(body.encode())
                threading.Thread(target=srv.shutdown, daemon=True).start()

        def log_message(self, *a):
            pass

    srv = http.server.HTTPServer(("0.0.0.0", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    threading.Timer(seconds, srv.shutdown).start()
    return f"http://{my_ip()}:{srv.server_port}/{token}.m3u"


def vlc_playing():
    out = adb("shell", "dumpsys", "activity", "activities").stdout or ""
    return any("VideoPlayerActivity" in l for l in out.splitlines() if "mResumedActivity" in l or "ResumedActivity" in l)


def play(chemin, suite=None):
    if not isinstance(chemin, str) or ".." in chemin or not FILE_RE.match(chemin):
        log(f"fichier refusé : {chemin!r}")
        return
    suite = [c for c in (suite if isinstance(suite, list) else [])[:12] if isinstance(c, str) and ".." not in c and FILE_RE.match(c)]
    q = lambda x: urllib.parse.quote(x, safe="")
    base = (f"smb://{q((CFG / 'smb_user').read_text().strip())}:{q((CFG / 'smb_pass').read_text().strip())}"
            f"@192.168.1.254/DD%20Alexandrine/")
    NOW["liste"], NOW["chemin"] = [chemin, *suite], chemin
    adb("shell", "input", "keyevent", "224")  # réveille la télé si elle est en veille
    adb("shell", "am", "force-stop", "org.videolan.vlc")  # un film déjà en cours : VLC ignorerait le nouveau
    time.sleep(1)
    if suite:  # les épisodes s'enchaînent : VLC lit une liste de lecture servie une seule fois par ce téléphone
        body = "#EXTM3U\n" + "".join(base + urllib.parse.quote(c) + "\n" for c in NOW["liste"])
        adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-t", "audio/x-mpegurl", "-d", f"'{serve_once(body)}'", "-p", "org.videolan.vlc")
        time.sleep(10)
        if vlc_playing():
            report(chemin)
            return
        log("liste de lecture refusée par VLC : je lance l'épisode seul")
        adb("shell", "am", "force-stop", "org.videolan.vlc")
        time.sleep(1)
    adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-t", "video/*", "-d", f"'{base + urllib.parse.quote(chemin)}'",
        "-n", "org.videolan.vlc/org.videolan.vlc.gui.video.VideoPlayerActivity")
    report(chemin)


# applis de streaming de la télé (trouvées sur la Fire TV au premier usage : le nom exact du paquet varie)
APPS = {"netflix": r"netflix", "francetv": r"francetv|pluzz", "m6": r"m6|6play", "tf1": r"tf1"}
URL_APP = [(r"netflix\.com", "netflix"), (r"france\.tv", "francetv"), (r"m6\.fr|m6plus\.fr|6play\.fr", "m6"), (r"tf1\.fr|tf1plus\.fr", "tf1")]
STREAM_URL = re.compile(r"^https://([\w-]+\.)*(netflix\.com|france\.tv|m6\.fr|m6plus\.fr|6play\.fr|tf1\.fr|tf1plus\.fr)(/[^\s'\"]*)?$")
PKG = {}


def app_pkg(nom):
    if nom not in PKG:
        pkgs = [l.split(":", 1)[1].strip() for l in (adb("shell", "pm", "list", "packages").stdout or "").splitlines() if ":" in l]
        hit = [p for p in pkgs if re.search(APPS[nom], p, re.I) and "amazon" not in p]
        if hit:
            PKG[nom] = sorted(hit, key=len)[0]
    return PKG.get(nom)


def open_app(nom, url=None):
    pkg = app_pkg(nom)
    if not pkg:
        log(f"appli {nom} introuvable sur la télé")
        return
    adb("shell", "input", "keyevent", "224")
    adb("shell", "am", "force-stop", "org.videolan.vlc")  # un film du disque en cours : on le ferme
    NOW["liste"], NOW["chemin"] = [], None
    if url:  # lien direct vers le film (Netflix le comprend ; sinon l'appli s'ouvre sur son accueil)
        r = adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", f"'{url}'", "-p", pkg)
        if r.returncode == 0 and "Error" not in (r.stdout + r.stderr):
            return
    for cat in ("android.intent.category.LEANBACK_LAUNCHER", "android.intent.category.LAUNCHER"):
        r = adb("shell", "monkey", "-p", pkg, "-c", cat, "1")
        if "No activities found" not in (r.stdout + r.stderr):
            return


def report(chemin):
    try:
        urllib.request.urlopen(urllib.request.Request(f"https://ntfy.sh/{TOPIC}-etat", data=json.dumps({"cible": "salon", "chemin": chemin, "t": int(time.time())}).encode(), method="POST"), timeout=15)
    except OSError as ex:
        log(f"état non envoyé : {ex}")


def heartbeat_loop():
    """Signe de vie toutes les 10 min : l'appli et Alfred préviennent si le relais s'est arrêté (Android l'a tué le 24/12)."""
    while True:
        try:
            urllib.request.urlopen(urllib.request.Request(f"https://ntfy.sh/{TOPIC}-etat", data=json.dumps({"cible": "salon", "vivant": 1}).encode(), method="POST"), timeout=15)
        except OSError:
            pass
        time.sleep(600)


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def watch_loop():
    """Quand les épisodes s'enchaînent, retrouve celui qui passe (titre de la lecture en cours dans VLC) et le signale."""
    while True:
        time.sleep(30)
        if len(NOW["liste"]) < 2:
            continue
        try:
            out = adb("shell", "dumpsys", "media_session").stdout or ""
        except Exception:
            continue
        m = re.search(r"package=org\.videolan\.vlc.*?description=([^,\n]+)", out, re.S)
        if not m:
            continue
        d = norm(m.group(1))
        stems = [(c, norm(c.rsplit("/", 1)[-1].rsplit(".", 1)[0])) for c in NOW["liste"]]
        hit = [c for c, st in stems if st == d] or [c for c, st in stems if st and (st in d or d in st)]
        if len(hit) == 1 and hit[0] != NOW["chemin"]:  # « épisode 1 » ne doit pas se confondre avec « épisode 10 »
            NOW["chemin"] = hit[0]
            report(hit[0])


def main():
    since, seen = "90s", set()
    log("démarrage (salon)")
    threading.Thread(target=watch_loop, daemon=True).start()
    threading.Thread(target=heartbeat_loop, daemon=True).start()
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
                        play(m.get("chemin"), m.get("suite"))
                    elif cmd == "fermer":
                        NOW["liste"], NOW["chemin"] = [], None
                        report(None)
                        adb("shell", "am", "force-stop", "org.videolan.vlc")
                        adb("shell", "input", "keyevent", "3")
                    elif cmd == "appli" and m.get("nom") in APPS:
                        open_app(m["nom"])
                    elif cmd == "ouvrir" and isinstance(m.get("url"), str) and STREAM_URL.match(m["url"]):
                        nom = next((n for rx, n in URL_APP if re.search(rx, m["url"])), None)
                        if nom:
                            open_app(nom, m["url"])
                    elif cmd in KEYS:
                        adb("shell", "input", "keyevent", KEYS[cmd])
        except Exception as ex:  # coupure réseau, veille… on se reconnecte
            log(f"connexion : {ex}")
            time.sleep(5)


if __name__ == "__main__":
    main()
