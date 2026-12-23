#!/usr/bin/env python3
"""Alfred — agent de l'ordinateur portable (Linux) pour le tableau de bord PhoneDash.

Écoute un canal ntfy secret et ne sait faire QUE ceci :
  video (ouvre une vidéo YouTube en plein écran), ouvrir (un film sur une plateforme de streaming LÉGALE de la liste
  STREAM_HOSTS, en plein écran), lire (un film du disque de la Freebox, dossiers Film et Film Luka seulement, avec mpv,
  en LECTURE SEULE), pause / lecture, son (plus/moins fort, couper, remettre, niveau), fermer.
Identifiants du partage Windows de la Freebox : ~/.config/phonedash/smb_user et smb_pass (jamais dans le code).
Rien d'autre n'est exécuté : les messages inconnus sont ignorés.
Code du canal : ~/.config/phonedash/pc_code. Lancé par le service systemd utilisateur alfred-pc.
"""
import threading
import urllib.parse
import hashlib
import hmac
import json
import os
import pathlib
import socket
import re
import subprocess
import time
import urllib.request

HOME = pathlib.Path.home()
TOPIC = "alfred-pc-" + (HOME / ".config/phonedash/pc_code").read_text().strip()
ME = "portable"
PROFILE = HOME / ".config/alfred-video"
# N'obéit qu'à la maison : Wi-Fi dont le nom est dans ~/.config/phonedash/pc_home_ssid
HOME_SSID = (HOME / ".config/phonedash/pc_home_ssid").read_text().strip()
PROFILE_RE = f"user-data-dir={PROFILE}"


# Commandes signées par le relais (HMAC-SHA256) : clé dans ~/.config/phonedash/pc_sign (même valeur que le secret
# Supabase PC_SIGN_KEY). Si le fichier existe, toute commande non signée, trop vieille (> 90 s) ou rejouée est refusée.
SIGN_FILE = HOME / ".config/phonedash/pc_sign"
SIGN_KEY = SIGN_FILE.read_text().strip().encode() if SIGN_FILE.exists() else b""
# Jetons déjà vus, gardés sur disque : au redémarrage, l'agent relit les messages des 90 dernières secondes
# et rejouait sinon la dernière commande (vu le 23/12 : un film relancé deux fois).
NONCE_FILE = HOME / ".cache/alfred-pc-nonces.json"
try:
    SEEN_NONCES = {k: float(v) for k, v in json.loads(NONCE_FILE.read_text()).items()}
except (OSError, ValueError, AttributeError):
    SEEN_NONCES = {}


def signed_ok(m):
    if not SIGN_KEY:
        return True  # pas encore de clé : ancien fonctionnement
    sig = m.get("sig")
    if not isinstance(sig, str) or not isinstance(m.get("ts"), int) or not isinstance(m.get("n"), str):
        return False
    body = {k: v for k, v in m.items() if k != "sig"}
    canon = json.dumps(dict(sorted(body.items())), separators=(",", ":"), ensure_ascii=False)
    good = hmac.new(SIGN_KEY, canon.encode(), hashlib.sha256).hexdigest()
    now = time.time()
    if not hmac.compare_digest(good, sig) or abs(now - m["ts"]) > 90 or m["n"] in SEEN_NONCES:
        return False
    SEEN_NONCES[m["n"]] = now
    for n, t in list(SEEN_NONCES.items()):
        if now - t > 300:
            del SEEN_NONCES[n]
    try:
        NONCE_FILE.write_text(json.dumps(SEEN_NONCES)); NONCE_FILE.chmod(0o600)
    except OSError:
        pass
    return True


def log(m):
    print(time.strftime("%d/%m %H:%M:%S"), m, flush=True)


def run(*a):
    return subprocess.run(a, capture_output=True, text=True, timeout=10)


def at_home():
    try:  # connexions actives (le nom d'une connexion Wi-Fi est celui du réseau)
        out = run("nmcli", "-t", "-f", "NAME,TYPE", "connection", "show", "--active").stdout
    except Exception:
        return False
    return any(l.rsplit(":", 1) == [HOME_SSID, "802-11-wireless"] for l in out.splitlines())


MPV_SOCK = f"/run/user/{os.getuid()}/alfred-mpv.sock"
SHARE = "smb://192.168.1.254/DD%20Alexandrine/"
MOUNT = pathlib.Path(f"/run/user/{os.getuid()}/gvfs/smb-share:server=192.168.1.254,share=dd%20alexandrine")
FILE_RE = re.compile(r"^(Film|Film Luka)/[^\x00-\x1f]+\.(mkv|mp4|avi|m4v|mov|wmv|ts|m2ts|webm|mpg|mpeg)$", re.I)


def close_video():
    run("pkill", "-f", PROFILE_RE)
    run("pkill", "-f", "alfred-mpv.sock")


def mount_share():
    if MOUNT.is_dir():
        return True
    cfg = HOME / ".config/phonedash"
    creds = f"{(cfg / 'smb_user').read_text().strip()}\nWORKGROUP\n{(cfg / 'smb_pass').read_text().strip()}\n"
    subprocess.run(["gio", "mount", SHARE], input=creds, text=True, capture_output=True, timeout=30)
    return MOUNT.is_dir()


def play_file(chemin, suite=None):
    if not isinstance(chemin, str) or ".." in chemin or not FILE_RE.match(chemin):
        log(f"fichier refusé : {chemin!r}")
        return
    # épisodes suivants (enchaînés tout seuls) : mêmes règles que le premier fichier
    suite = [c for c in (suite if isinstance(suite, list) else [])[:12] if isinstance(c, str) and ".." not in c and FILE_RE.match(c)]
    if not mount_share():
        log("partage de la Freebox injoignable")
        return
    f = MOUNT / chemin
    if not f.is_file():
        log(f"fichier introuvable : {chemin!r}")
        return
    close_video()
    time.sleep(0.4)
    # Lecture directe en SMB (libsmbclient) : à travers le dossier monté par gvfs, mpv s'arrêtait au bout de
    # quelques centaines de Ko (« partial file », erreurs d'entrée/sortie dès qu'il saute dans le fichier).
    # L'adresse contient l'identifiant : elle passe par une liste de lecture privée (600), jamais en argument visible.
    cfg = HOME / ".config/phonedash"
    q = lambda x: urllib.parse.quote(x, safe="")
    base = (f"smb://{q((cfg / 'smb_user').read_text().strip())}:{q((cfg / 'smb_pass').read_text().strip())}"
            f"@192.168.1.254/DD%20Alexandrine/")
    pl = pathlib.Path(f"/run/user/{os.getuid()}/alfred-play.m3u")
    pl.touch(mode=0o600); pl.chmod(0o600); pl.write_text("".join(base + urllib.parse.quote(c) + "\n" for c in [chemin, *suite]))
    errlog = open(HOME / ".cache/alfred-mpv.log", "w")  # dernière lecture : pour comprendre un échec
    p = subprocess.Popen(["mpv", "--fs", "--force-window=yes", "--title=Alfred", f"--input-ipc-server={MPV_SOCK}", "--load-unsafe-playlists", "--save-position-on-quit", "--no-write-filename-in-watch-later-config", f"--playlist={pl}"],
                         stdout=errlog, stderr=errlog, start_new_session=True)
    threading.Thread(target=lambda: log(f"mpv terminé (code {p.wait()})"), daemon=True).start()


def mpv_send(*command):
    try:
        with socket.socket(socket.AF_UNIX) as c:
            c.settimeout(2)
            c.connect(MPV_SOCK)
            c.sendall(json.dumps({"command": list(command)}).encode() + b"\n")
        return True
    except OSError:
        return False


def mpv_get(prop):
    try:
        with socket.socket(socket.AF_UNIX) as c:
            c.settimeout(2)
            c.connect(MPV_SOCK)
            c.sendall(json.dumps({"command": ["get_property", prop]}).encode() + b"\n")
            buf = b""
            while b"\n" not in buf:
                chunk = c.recv(65536)
                if not chunk:
                    break
                buf += chunk
            for line in buf.split(b"\n"):
                r = json.loads(line or b"{}")
                if "error" in r and "event" not in r:
                    return r.get("data")
    except (OSError, ValueError):
        pass
    return None


def report_loop():
    """Signale l'épisode en cours (chemin relatif seulement, jamais l'adresse avec l'identifiant) sur le canal « -etat » :
    l'appli Nos films s'en sert pour la reprise partagée quand les épisodes s'enchaînent tout seuls."""
    last = None
    while True:
        time.sleep(15)
        path = mpv_get("path")
        chemin = None
        if isinstance(path, str) and "/DD%20Alexandrine/" in path:
            chemin = urllib.parse.unquote(path.split("/DD%20Alexandrine/", 1)[1])
        if chemin != last:
            last = chemin
            try:
                urllib.request.urlopen(urllib.request.Request(f"https://ntfy.sh/{TOPIC}-etat", data=json.dumps({"cible": ME, "chemin": chemin, "t": int(time.time())}).encode(), method="POST"), timeout=15)
            except OSError as ex:
                log(f"état non envoyé : {ex}")


def mpv_pause():
    return mpv_send("cycle", "pause")


def video(vid):
    if not re.fullmatch(r"[\w-]{11}", vid or ""):
        return
    close_video()
    time.sleep(0.6)
    subprocess.Popen(
        ["google-chrome", f"--user-data-dir={PROFILE}", f"--app=https://kez0x.github.io/PhoneDash/pc/player.html?v={vid}",
         "--start-fullscreen", "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


# Plateformes autorisées pour « ouvrir » (même liste que le relais) : aucun autre lien n'est ouvert.
STREAM_HOSTS = re.compile(r"^https://([\w-]+\.)*(tf1\.fr|tf1plus\.fr|m6\.fr|m6plus\.fr|6play\.fr|france\.tv|arte\.tv|pluto\.tv|rakuten\.tv|crunchyroll\.com|animationdigitalnetwork\.com|adn\.fr|youtube\.com|netflix\.com|primevideo\.com|amazon\.fr|disneyplus\.com|canalplus\.com|max\.com|paramountplus\.com|apple\.com|molotov\.tv|filmo\.fr|lacinetek\.com|mubi\.com|justwatch\.com)(/|$)")


def open_stream(url):
    if not isinstance(url, str) or not STREAM_HOSTS.match(url) or any(c in url for c in " \n\r\t\"'<>"):
        log(f"lien refusé : {url!r}")
        return
    close_video()
    time.sleep(0.6)
    # même profil Chrome que les vidéos : les connexions aux plateformes (compte gratuit) y restent
    subprocess.Popen(
        ["google-chrome", f"--user-data-dir={PROFILE}", f"--app={url}", "--start-fullscreen",
         "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


def play_pause():
    if mpv_pause():
        return
    # seulement le Chrome de la vidéo (son nom MPRIS contient son numéro de processus)
    pids = set(run("pgrep", "-f", PROFILE_RE).stdout.split())
    names = re.findall(r"org\.mpris\.MediaPlayer2\.chrom\w*\.instance(\d+)", run("busctl", "--user", "list", "--no-legend").stdout)
    for pid in names:
        if pid in pids:
            for n in re.findall(rf"org\.mpris\.MediaPlayer2\.chrom\w*\.instance{pid}\b", run("busctl", "--user", "list", "--no-legend").stdout):
                run("gdbus", "call", "--session", "--dest", n, "--object-path", "/org/mpris/MediaPlayer2",
                    "--method", "org.mpris.MediaPlayer2.Player.PlayPause")


SINK = "@DEFAULT_AUDIO_SINK@"


def volume(sign):
    run("wpctl", "set-mute", SINK, "0")
    run("wpctl", "set-volume", "-l", "1.0", SINK, f"10%{sign}")


def set_volume(niveau):
    run("wpctl", "set-mute", SINK, "0")
    run("wpctl", "set-volume", SINK, f"{max(0, min(100, int(niveau or 50))) / 100:.2f}")


ACTIONS = {
    "pause": play_pause, "lecture": play_pause, "fermer": close_video,
    "avancer": lambda: mpv_send("seek", 10), "reculer": lambda: mpv_send("seek", -10),
    "plus_fort": lambda: volume("+"), "moins_fort": lambda: volume("-"),
    "couper_son": lambda: run("wpctl", "set-mute", SINK, "1"),
    "remettre_son": lambda: run("wpctl", "set-mute", SINK, "0"),
}


def main():
    since, seen = "90s", set()
    log(f"démarrage ({ME})")
    threading.Thread(target=report_loop, daemon=True).start()
    while True:
        try:
            with urllib.request.urlopen(f"https://ntfy.sh/{TOPIC}/json?since={since}", timeout=120) as r:
                for line in r:
                    e = json.loads(line)
                    if e.get("event") != "message" or e["id"] in seen:
                        continue
                    seen.add(e["id"])
                    since = e["id"]
                    if time.time() - e.get("time", 0) > 90:
                        continue
                    try:
                        m = json.loads(e.get("message", ""))
                    except ValueError:
                        continue
                    if m.get("cible") != ME:
                        continue
                    if not signed_ok(m):
                        log(f"commande NON signée ou invalide, refusée : {m.get('cmd')}")
                        continue
                    if not at_home():
                        log(f"ignoré hors de la maison : {m.get('cmd')}")
                        continue
                    log(f"{m.get('cmd')} {m.get('title', '')}")
                    if m.get("cmd") == "video":
                        video(m.get("id"))
                    elif m.get("cmd") == "ouvrir":
                        open_stream(m.get("url"))
                    elif m.get("cmd") == "lire":
                        play_file(m.get("chemin"), m.get("suite"))
                    elif m.get("cmd") == "regler_volume":
                        set_volume(m.get("niveau"))
                    elif m.get("cmd") in ACTIONS:
                        ACTIONS[m["cmd"]]()
        except Exception as ex:  # coupure réseau, veille… on se reconnecte
            log(f"connexion : {ex}")
            time.sleep(5)


if __name__ == "__main__":
    main()
