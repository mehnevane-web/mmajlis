#!/usr/bin/env sh
cd "$(dirname "$0")" || exit 1
npx --yes wrangler@4 login && npx --yes wrangler@4 deploy
