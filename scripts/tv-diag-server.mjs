#!/usr/bin/env node
/**
 * tv-diag-server.mjs — servidor TEMPORAL de diagnóstico del navegador del televisor (no es NovaPlay).
 *
 *   node scripts/tv-diag-server.mjs [--port 3140] [--minutes 60]
 *
 * Sirve docs/control-center/tv-diag/diag.html y clips de prueba (docs/control-center/tv-diag/media/) y guarda el informe
 * que envía la página en data/tv-diag/report-<fecha>.json. No lee la biblioteca, ni perfiles, ni credenciales; no usa
 * Internet; no toca el servidor de NovaPlay (puerto 3000). Se apaga solo al cumplirse --minutes.
 * Endpoints: GET / · GET /ping · GET /sse (5 eventos y cierra: prueba de reconexión) · GET /range-test · GET /media/<clip> · POST /report
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIAG = path.join(ROOT, 'docs', 'control-center', 'tv-diag');
const OUT = path.join(ROOT, 'data', 'tv-diag');
const arg = (f, d) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg('--port', 3140));
const MINUTES = Number(arg('--minutes', 60));
const TYPES = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.html': 'text/html; charset=utf-8' };
const RANGE_BUF = Buffer.alloc(256 * 1024, 7);

function sendFile(req, res, file) {
  let st;
  try { st = fs.statSync(file); } catch { res.writeHead(404).end(); return; }
  const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m) {
    const start = m[1] === '' ? Math.max(0, st.size - Number(m[2])) : Number(m[1]);
    const end = m[1] === '' || m[2] === '' ? st.size - 1 : Math.min(Number(m[2]), st.size - 1);
    if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end(); return; }
    res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': st.size, 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

const HDRS = ['user-agent', 'x-requested-with', 'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'sec-ch-ua-model', 'accept-language'];
const seenHeaders = new Map();
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (req.method === 'GET' && url.pathname === '/') {
    // Un WebView de Android envía X-Requested-With = nombre del paquete de la app que lo aloja.
    const h = Object.fromEntries(HDRS.filter((k) => req.headers[k]).map((k) => [k, String(req.headers[k]).slice(0, 300)]));
    seenHeaders.set(req.socket.remoteAddress?.replace('::ffff:', '') ?? '?', h);
    console.log(`[tv-diag] página abierta desde ${req.socket.remoteAddress?.replace('::ffff:', '')} · X-Requested-With=${h['x-requested-with'] ?? '(ausente)'}`);
  }
  if (req.method === 'GET' && url.pathname === '/') return sendFile(req, res, path.join(DIAG, 'diag.html'));
  if (req.method === 'GET' && url.pathname === '/ping') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }).end(JSON.stringify({ t: Date.now(), host: url.searchParams.has('host') ? os.hostname() : undefined })); return; }
  if (req.method === 'GET' && url.pathname === '/range-test') {
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (!m) { res.writeHead(200, { 'Accept-Ranges': 'bytes', 'Content-Length': RANGE_BUF.length }).end(RANGE_BUF); return; }
    const s = Number(m[1]); const e = Math.min(m[2] === '' ? RANGE_BUF.length - 1 : Number(m[2]), RANGE_BUF.length - 1);
    res.writeHead(206, { 'Content-Range': `bytes ${s}-${e}/${RANGE_BUF.length}`, 'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes' }).end(RANGE_BUF.subarray(s, e + 1));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/sse') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 800\n\n');
    let n = 0;
    const timer = setInterval(() => { res.write(`id: ${++n}\ndata: ${JSON.stringify({ n, t: Date.now() })}\n\n`); if (n >= 5) { clearInterval(timer); res.end(); } }, 400);
    req.on('close', () => clearInterval(timer));
    return;
  }
  if (req.method === 'GET' && url.pathname.startsWith('/media/')) {
    const name = path.basename(url.pathname);
    return sendFile(req, res, path.join(DIAG, 'media', name));
  }
  if (req.method === 'POST' && url.pathname === '/report') {
    let body = ''; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 200_000) req.destroy(); else body += c; });
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        const ra = req.socket.remoteAddress?.replace('::ffff:', '');
        data.server = { receivedAt: new Date().toISOString(), remoteAddress: ra, requestHeaders: seenHeaders.get(ra ?? '') ?? null };
        fs.mkdirSync(OUT, { recursive: true });
        const f = path.join(OUT, `report-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
        fs.writeFileSync(f, JSON.stringify(data, null, 2));
        console.log(`[tv-diag] informe guardado: ${path.relative(ROOT, f)} (desde ${data.server.remoteAddress})`);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      } catch { res.writeHead(400).end(); }
    });
    return;
  }
  res.writeHead(404).end();
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log(`[tv-diag] diagnóstico temporal: ${ips.map((ip) => `http://${ip}:${PORT}`).join('  ')}  (se apaga en ${MINUTES} min)`);
});
setTimeout(() => { console.log('[tv-diag] tiempo cumplido, apagando'); server.close(); process.exit(0); }, MINUTES * 60_000).unref?.();
process.on('SIGTERM', () => { server.close(); process.exit(0); });
