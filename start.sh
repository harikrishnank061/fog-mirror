#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
PORT="${PORT:-8000}"
URL="http://localhost:${PORT}"

echo "Starting Breath on Glass server on ${URL} ..."

if command -v open >/dev/null 2>&1; then
  (sleep 1 && open "${URL}") &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 1 && xdg-open "${URL}") &
fi

if command -v python3 >/dev/null 2>&1; then
  exec python3 -m http.server "${PORT}"
elif command -v node >/dev/null 2>&1; then
  exec node -e "const http = require('http'), fs = require('fs'), path = require('path'); const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' }; http.createServer((req, res) => { const file = path.join(process.cwd(), req.url === '/' ? 'index.html' : req.url.split('?')[0]); if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Not Found'); } res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res); }).listen(${PORT}, () => console.log('Server running on ${URL}'));"
else
  echo "Error: python3 or node is required to run the local server." >&2
  exit 1
fi
