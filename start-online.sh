#!/usr/bin/env sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Install Node.js first (Termux: pkg install nodejs)"; exit 1; }
command -v cloudflared >/dev/null || { echo "Install cloudflared first (Termux: pkg install cloudflared / Mac: brew install cloudflared)"; exit 1; }
node server.js &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT INT TERM
sleep 1
echo "Wait for the .trycloudflare.com link and send it to your friend."
cloudflared tunnel --url http://localhost:3000
