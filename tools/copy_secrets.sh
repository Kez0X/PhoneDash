#!/usr/bin/env bash
# Copie un par un les secrets du relais dans le presse-papier (sans les afficher).
set -euo pipefail
C=~/.config/phonedash
get() { python3 -I -c "import json,sys;d=json.load(open(sys.argv[1]));print(eval(sys.argv[2]),end='')" "$1" "$2"; }
for pair in \
  "GOOGLE_CLIENT_ID|$C/google_client.json|d['installed']['client_id']" \
  "GOOGLE_CLIENT_SECRET|$C/google_client.json|d['installed']['client_secret']" \
  "GOOGLE_REFRESH_TOKEN|$C/google_token.json|d['refresh_token']" \
  "FREEBOX_APP_TOKEN|$C/freebox_authorize.json|d['result']['app_token']"; do
  IFS='|' read -r name file expr <<<"$pair"
  get "$file" "$expr" | wl-copy
  read -rp "→ Nom : $name — la valeur est copiée, colle-la puis appuie sur Entrée… " _
done
wl-copy --clear; echo "Terminé, presse-papier vidé."
