#!/usr/bin/env python3
"""Connexion Google unique pour PhoneDash : récupère un refresh token (Agenda lecture + Tasks).
Le client OAuth est lu dans ~/.config/phonedash/google_client.json, le jeton est écrit
dans ~/.config/phonedash/google_token.json (droits 600). Rien n'est envoyé ailleurs qu'à Google."""
import base64, hashlib, http.server, json, os, secrets, subprocess, urllib.parse, urllib.request

CONF = os.path.expanduser("~/.config/phonedash")
client = json.load(open(f"{CONF}/google_client.json"))["installed"]
SCOPES = "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/tasks"
verifier = secrets.token_urlsafe(64)
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
state = secrets.token_urlsafe(16)
result = {}

class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        if q.get("state", [""])[0] != state:
            self.send_response(400); self.end_headers(); return
        result.update({k: v[0] for k, v in q.items()})
        self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8"); self.end_headers()
        self.wfile.write("<h2>C'est bon, tu peux fermer cet onglet.</h2>".encode())
    def log_message(self, *a): pass

srv = http.server.HTTPServer(("127.0.0.1", 0), H)
redirect = f"http://127.0.0.1:{srv.server_port}"
url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
    "client_id": client["client_id"], "redirect_uri": redirect, "response_type": "code",
    "scope": SCOPES, "access_type": "offline", "prompt": "consent", "state": state,
    "code_challenge": challenge, "code_challenge_method": "S256",
    "login_hint": "luka.baudrant@gmail.com"})
print("Ouvre cette page si le navigateur ne s'ouvre pas :\n" + url, flush=True)
subprocess.Popen(["xdg-open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
while "code" not in result and "error" not in result:
    srv.handle_request()
if "error" in result:
    raise SystemExit("Refusé : " + result["error"])
data = urllib.parse.urlencode({"code": result["code"], "client_id": client["client_id"],
    "client_secret": client["client_secret"], "redirect_uri": redirect,
    "grant_type": "authorization_code", "code_verifier": verifier}).encode()
tok = json.load(urllib.request.urlopen("https://oauth2.googleapis.com/token", data))
os.umask(0o077)
json.dump({"refresh_token": tok["refresh_token"], "scope": tok.get("scope")}, open(f"{CONF}/google_token.json", "w"))
os.chmod(f"{CONF}/google_token.json", 0o600)
print("OK, jeton enregistré. Droits :", tok.get("scope"))
