mkdir -p ~/.termux/boot
cat > ~/.termux/boot/salon <<'B'
#!/data/data/com.termux/files/usr/bin/sh
# relais du salon (Fire TV) : relancé à chaque démarrage du téléphone
termux-wake-lock
sleep 20
pgrep -f salon.py >/dev/null || exec python ~/salon.py >/dev/null 2>&1
B
chmod 700 ~/.termux/boot/salon
ls -l ~/.termux/boot/ && echo "== DÉMARRAGE AUTO OK"
