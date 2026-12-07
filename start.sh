#!/usr/bin/env sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Install Node.js first: https://nodejs.org  (Termux: pkg install nodejs)"; exit 1; }
exec node server.js
