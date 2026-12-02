#!/usr/bin/env sh
set -e
cd "$(dirname "$0")"

if command -v node >/dev/null 2>&1; then
  exec node serve.mjs 8000 --open
fi

if command -v python3 >/dev/null 2>&1; then
  echo "打开 http://127.0.0.1:8000/"
  exec python3 -m http.server 8000 --bind 127.0.0.1
fi

echo "需要 Node.js 或 Python 3。"
exit 1
