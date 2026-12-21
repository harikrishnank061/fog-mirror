@echo off
echo Starting Breath on Glass server on http://localhost:8000 ...
start http://localhost:8000
node -e "const http = require('http'); const fs = require('fs'); const path = require('path'); const server = http.createServer((req, res) => { let file = path.join(__dirname, req.url === '/' ? 'index.html' : req.url.split('?')[0]); if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Not Found'); } const ext = path.extname(file); const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' }; res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Access-Control-Allow-Origin': '*' }); fs.createReadStream(file).pipe(res); }); server.listen(8000, () => console.log('Server running on http://localhost:8000'));"
pause
