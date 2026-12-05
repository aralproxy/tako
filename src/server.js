import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { CONFIG } from './config.js';
import { flush, getState, loadState } from './store.js';
import { createApiRouter } from './api.js';
import { attachTunnel, startMaintenance } from './tunnel.js';
import { applyCore, scheduleApply, stopCores } from './core.js';
import { info, warn } from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

loadState();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
  next();
});

const api = createApiRouter();
app.use('/api', api);
app.use(api); // public subscription + page routes (/sub, /p, /public)

app.get('/healthz', (req, res) => {
  res.json({
    ok: true,
    panel: CONFIG.panelName,
    version: CONFIG.version,
    coreMode: CONFIG.coreMode,
    uptime: Math.round(process.uptime()),
    users: getState().users.length,
    inbounds: getState().inbounds.length,
  });
});

app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h', index: false }));

app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.get(/^\/(?!api|sub|p|healthz).*/, (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'not-found' });
  return res.status(404).type('text/plain').send('not found');
});

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  return res.status(500).json({ error: 'internal-error', message: err.message });
});

const server = http.createServer(app);
attachTunnel(server);
startMaintenance(30_000);

server.listen(CONFIG.port, '0.0.0.0', async () => {
  info(`${CONFIG.panelName} panel v${CONFIG.version} listening on 0.0.0.0:${CONFIG.port} (${CONFIG.coreMode} mode)`);
  info(`state directory: ${CONFIG.dataDir}`);
  if (!getState().settings.adminPasswordHash) {
    warn('no admin password set — open the panel to complete setup, or set ADMIN_PASSWORD and restart');
  }
  if (CONFIG.coreMode === 'native') {
    applyCore().catch((err) => warn(`native core start failed: ${err.message}`));
  }
});

setInterval(() => scheduleApply(), 60 * 60 * 1000).unref();

function shutdown(signal) {
  info(`received ${signal}, shutting down`);
  flush();
  stopCores();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (err) => console.error('uncaught', err));
process.on('unhandledRejection', (err) => console.error('unhandled', err));

// Keep a writable data directory in front of any accidental read-only mount.
if (!fs.existsSync(CONFIG.dataDir)) fs.mkdirSync(CONFIG.dataDir, { recursive: true });
