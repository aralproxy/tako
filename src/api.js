import express from 'express';
import net from 'node:net';
import QRCode from 'qrcode';
import { CONFIG, publicOrigin } from './config.js';
import {
  createGroup,
  createInbound,
  createNode,
  createUser,
  deleteInbound,
  deleteUser,
  expiresFromDays,
  findGroupByToken,
  findUserBySubToken,
  getState,
  isUserActive,
  nextListenPort,
  saveNow,
  saveSoon,
  toBytes,
} from './store.js';
import { PROTOCOLS, PROTOCOL_KEYS, inboundAvailable, runsInEdge } from './protocols.js';
import { buildLink, encodeSubscription, SUB_FORMATS, userLinks } from './links.js';
import { hashPassword, signToken, uuid, verifyPassword, verifyToken, randomToken, shortId } from './crypto.js';
import { closeAllTunnels, tunnelSnapshot } from './tunnel.js';
import { coreStatus, scheduleApply } from './core.js';
import { recentLogs } from './logger.js';
import { renderSubPage } from './subpage.js';

const COOKIE = 'tako_session';
const loginAttempts = new Map();

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function setSession(res, req, secret) {
  const token = signToken({ role: 'admin' }, secret, CONFIG.sessionHours);
  const secure = publicOrigin(req).https ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${CONFIG.sessionHours * 3600}${secure}`);
}

function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function requireAuth(req, res, next) {
  const state = getState();
  const token = parseCookies(req)[COOKIE] || req.headers['x-tako-token'];
  const payload = verifyToken(token, state.sessionSecret);
  if (!payload) return res.status(401).json({ error: 'unauthorized' });
  req.admin = payload;
  return next();
}

const fmt = (bytes) => {
  const n = Number(bytes || 0);
  if (n <= 0) return 0;
  return Math.round((n / 1024 ** 3) * 100) / 100;
};

function userDto(user) {
  return {
    id: user.id,
    name: user.name,
    note: user.note,
    enabled: user.enabled,
    active: isUserActive(user),
    disabledReason: user.disabledReason || null,
    uuid: user.uuid,
    password: user.password,
    subToken: user.subToken,
    quotaBytes: user.quotaBytes,
    quotaGb: fmt(user.quotaBytes),
    usedBytes: user.usedBytes,
    usedGb: fmt(user.usedBytes),
    upBytes: user.upBytes || 0,
    downBytes: user.downBytes || 0,
    expiresAt: user.expiresAt,
    ipLimit: user.ipLimit,
    createdAt: user.createdAt,
    lastOnlineAt: user.lastOnlineAt,
    inboundIds: user.inboundIds || [],
  };
}

function inboundDto(inbound) {
  const state = getState();
  return {
    ...inbound,
    available: inboundAvailable(inbound),
    edge: runsInEdge(inbound),
    users: state.users.filter(
      (u) => !Array.isArray(u.inboundIds) || !u.inboundIds.length || u.inboundIds.includes(inbound.id),
    ).length,
    protocolLabel: PROTOCOLS[inbound.protocol]?.label || inbound.protocol,
  };
}

function subBase(req) {
  const origin = publicOrigin(req);
  return CONFIG.publicBase || origin.origin;
}

function tcpCheck(host, port, timeout = 5000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = new net.Socket();
    let done = false;
    const finish = (ok, message) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ host, port, ok, latency: ok ? Date.now() - started : null, message });
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => finish(true, 'connected'));
    socket.once('timeout', () => finish(false, 'timeout'));
    socket.once('error', (err) => finish(false, err.code || err.message));
    socket.connect(Number(port), host);
  });
}

function sanitizeSettings(body) {
  const state = getState();
  const s = state.settings;
  if (typeof body.panelName === 'string' && body.panelName.trim()) s.panelName = body.panelName.trim().slice(0, 48);
  if (typeof body.publicBase === 'string') s.publicBase = body.publicBase.trim().replace(/\/+$/, '');
  if (body.defaultQuotaGb !== undefined) s.defaultQuotaGb = Math.max(0, Number(body.defaultQuotaGb) || 0);
  if (body.defaultDays !== undefined) s.defaultDays = Math.max(0, Number(body.defaultDays) || 0);
  if (body.ipLimit !== undefined) s.ipLimit = Math.max(0, Number(body.ipLimit) || 0);
  if (typeof body.telegramBotToken === 'string') s.telegramBotToken = body.telegramBotToken.trim();
  if (typeof body.telegramAdminIds === 'string') s.telegramAdminIds = body.telegramAdminIds.trim();
  saveSoon();
  return s;
}

export function createApiRouter() {
  const router = express.Router();
  router.use(express.json({ limit: '2mb' }));

  /* ----------------------------- auth ----------------------------- */

  router.get('/bootstrap', (req, res) => {
    const state = getState();
    res.json({
      panelName: state.settings.panelName,
      version: CONFIG.version,
      coreMode: CONFIG.coreMode,
      setupRequired: !state.settings.adminPasswordHash,
      authenticated: Boolean(verifyToken(parseCookies(req)[COOKIE], state.sessionSecret)),
      publicBase: subBase(req),
      protocols: PROTOCOL_KEYS.map((key) => ({
        key,
        label: PROTOCOLS[key].label,
        transports: PROTOCOLS[key].transports,
        securities: PROTOCOLS[key].securities,
        edge: PROTOCOLS[key].edge('ws'),
      })),
      subFormats: Object.entries(SUB_FORMATS).map(([key, value]) => ({ key, label: value.label })),
    });
  });

  router.post('/setup', (req, res) => {
    const state = getState();
    if (state.settings.adminPasswordHash) return res.status(409).json({ error: 'already-initialized' });
    const password = String(req.body?.password || '');
    if (password.length < 6) return res.status(400).json({ error: 'password-too-short' });
    state.settings.adminPasswordHash = hashPassword(password);
    state.settings.setupDone = true;
    saveNow();
    setSession(res, req, state.sessionSecret);
    res.json({ ok: true });
  });

  router.post('/login', (req, res) => {
    const ip = req.ip || 'unknown';
    const attempt = loginAttempts.get(ip) || { count: 0, until: 0 };
    if (attempt.until > Date.now()) {
      return res.status(429).json({ error: 'too-many-attempts', retryIn: Math.ceil((attempt.until - Date.now()) / 1000) });
    }
    const state = getState();
    const password = String(req.body?.password || '');
    if (!state.settings.adminPasswordHash) return res.status(409).json({ error: 'setup-required' });
    if (!verifyPassword(password, state.settings.adminPasswordHash)) {
      attempt.count += 1;
      if (attempt.count >= 6) {
        attempt.until = Date.now() + 60_000;
        attempt.count = 0;
      }
      loginAttempts.set(ip, attempt);
      return res.status(401).json({ error: 'invalid-password' });
    }
    loginAttempts.delete(ip);
    setSession(res, req, state.sessionSecret);
    res.json({ ok: true });
  });

  router.post('/logout', requireAuth, (req, res) => {
    clearSession(res);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    const state = getState();
    res.json({ ok: true, panelName: state.settings.panelName, version: CONFIG.version, coreMode: CONFIG.coreMode });
  });

  /* --------------------------- overview --------------------------- */

  router.get('/overview', requireAuth, (req, res) => {
    const state = getState();
    const origin = publicOrigin(req);
    const now = Date.now();
    const users = state.users;
    const totals = {
      users: users.length,
      activeUsers: users.filter((u) => isUserActive(u)).length,
      expiredUsers: users.filter((u) => u.expiresAt && u.expiresAt < now).length,
      disabledUsers: users.filter((u) => !u.enabled).length,
      trafficBytes: users.reduce((acc, u) => acc + (u.usedBytes || 0), 0),
      upBytes: users.reduce((acc, u) => acc + (u.upBytes || 0), 0),
      downBytes: users.reduce((acc, u) => acc + (u.downBytes || 0), 0),
      online: tunnelSnapshot().length,
    };
    const topUsers = [...users]
      .sort((a, b) => (b.usedBytes || 0) - (a.usedBytes || 0))
      .slice(0, 5)
      .map((u) => ({ id: u.id, name: u.name, usedBytes: u.usedBytes || 0 }));
    res.json({
      panelName: state.settings.panelName,
      version: CONFIG.version,
      coreMode: CONFIG.coreMode,
      core: coreStatus(),
      host: origin.host,
      publicBase: CONFIG.publicBase || origin.origin,
      rootMode: origin,
      totals,
      topUsers,
      traffic: Array.isArray(state.traffic) ? state.traffic.slice(-24) : [],
      inbounds: state.inbounds.map(inboundDto),
      connections: tunnelSnapshot(),
      groups: state.groups.length,
      nodes: state.nodes.length,
    });
  });

  /* ---------------------------- users ----------------------------- */

  router.get('/users', requireAuth, (req, res) => {
    res.json({ users: getState().users.map(userDto) });
  });

  router.post('/users', requireAuth, (req, res) => {
    const state = getState();
    const body = req.body || {};
    const user = createUser({
      name: body.name,
      note: body.note,
      quotaGb: body.quotaGb ?? state.settings.defaultQuotaGb,
      days: body.days ?? state.settings.defaultDays,
      ipLimit: body.ipLimit ?? state.settings.ipLimit,
      enabled: body.enabled,
    });
    if (Array.isArray(body.inboundIds)) user.inboundIds = body.inboundIds;
    saveSoon();
    res.status(201).json({ user: userDto(user) });
  });

  router.patch('/users/:id', requireAuth, (req, res) => {
    const state = getState();
    const user = state.users.find((u) => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'not-found' });
    const body = req.body || {};
    if (typeof body.name === 'string' && body.name.trim()) user.name = body.name.trim().slice(0, 64);
    if (typeof body.note === 'string') user.note = body.note.slice(0, 200);
    if (typeof body.enabled === 'boolean') {
      user.enabled = body.enabled;
      if (body.enabled) user.disabledReason = null;
    }
    if (body.quotaGb !== undefined) user.quotaBytes = toBytes(body.quotaGb, 0);
    if (body.ipLimit !== undefined) user.ipLimit = Math.max(0, Number(body.ipLimit) || 0);
    if (body.extendDays !== undefined) {
      const base = Math.max(Date.now(), Number(user.expiresAt) || 0);
      user.expiresAt = base + Number(body.extendDays) * 86400 * 1000;
    }
    if (body.expiresAt === null) user.expiresAt = null;
    if (typeof body.expiresAt === 'number') user.expiresAt = body.expiresAt;
    if (Array.isArray(body.inboundIds)) user.inboundIds = body.inboundIds;
    if (body.resetUsage) {
      user.usedBytes = 0;
      user.upBytes = 0;
      user.downBytes = 0;
    }
    saveSoon();
    scheduleApply();
    res.json({ user: userDto(user) });
  });

  router.post('/users/:id/regenerate', requireAuth, (req, res) => {
    const state = getState();
    const user = state.users.find((u) => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'not-found' });
    user.uuid = uuid();
    user.password = randomToken(12);
    user.subToken = randomToken(18);
    saveSoon();
    scheduleApply();
    res.json({ user: userDto(user) });
  });

  router.delete('/users/:id', requireAuth, (req, res) => {
    const ok = deleteUser(req.params.id);
    if (!ok) return res.status(404).json({ error: 'not-found' });
    scheduleApply();
    res.json({ ok: true });
  });

  router.get('/users/:id/links', requireAuth, async (req, res) => {
    const state = getState();
    const user = state.users.find((u) => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'not-found' });
    const ctx = { ...publicOrigin(req), panelName: state.settings.panelName };
    const links = userLinks(user, state.inbounds, ctx);
    const withQr = await Promise.all(
      links.map(async (entry) => ({
        ...entry,
        qr: await QRCode.toDataURL(entry.link, { margin: 1, width: 220, color: { dark: '#0b0a08', light: '#ffffff' } }),
      })),
    );
    const base = subBase(req);
    res.json({
      links: withQr,
      unavailable: state.inbounds
        .filter((i) => i.enabled && !inboundAvailable(i))
        .map((i) => ({ id: i.id, tag: i.tag, reason: 'native-core-required' })),
      subscriptions: Object.fromEntries(
        Object.keys(SUB_FORMATS).map((format) => [format, `${base}/sub/${user.subToken}${format === 'base64' ? '' : `/${format}`}`]),
      ),
      page: `${base}/p/${user.subToken}`,
    });
  });

  /* --------------------------- inbounds --------------------------- */

  router.get('/inbounds', requireAuth, (req, res) => {
    res.json({ inbounds: getState().inbounds.map(inboundDto), coreMode: CONFIG.coreMode });
  });

  router.post('/inbounds', requireAuth, (req, res) => {
    const body = req.body || {};
    if (!PROTOCOL_KEYS.includes(body.protocol)) return res.status(400).json({ error: 'unknown-protocol' });
    const inbound = createInbound({
      tag: body.tag,
      protocol: body.protocol,
      transport: body.transport,
      security: body.security,
      port: body.port,
      path: body.path,
      host: body.host,
      enabled: body.enabled,
      settings: body.settings,
    });
    scheduleApply();
    res.status(201).json({ inbound: inboundDto(inbound) });
  });

  router.patch('/inbounds/:id', requireAuth, (req, res) => {
    const state = getState();
    const inbound = state.inbounds.find((i) => i.id === req.params.id);
    if (!inbound) return res.status(404).json({ error: 'not-found' });
    const body = req.body || {};
    if (typeof body.tag === 'string' && body.tag.trim()) inbound.tag = body.tag.trim().slice(0, 48);
    if (typeof body.enabled === 'boolean') inbound.enabled = body.enabled;
    if (typeof body.path === 'string' && body.path.startsWith('/')) inbound.path = body.path.slice(0, 120);
    if (body.port !== undefined) inbound.port = Math.max(1, Math.min(65535, Number(body.port) || inbound.port));
    if (typeof body.host === 'string') inbound.host = body.host.slice(0, 255);
    if (body.settings && typeof body.settings === 'object') inbound.settings = { ...inbound.settings, ...body.settings };
    saveSoon();
    scheduleApply();
    res.json({ inbound: inboundDto(inbound) });
  });

  router.delete('/inbounds/:id', requireAuth, (req, res) => {
    if (!deleteInbound(req.params.id)) return res.status(404).json({ error: 'not-found' });
    scheduleApply();
    res.json({ ok: true });
  });

  router.post('/inbounds/preview-port', requireAuth, (req, res) => {
    res.json({ port: CONFIG.coreMode === 'native' ? nextListenPort() : 443 });
  });

  /* ---------------------------- groups ---------------------------- */

  router.get('/groups', requireAuth, (req, res) => {
    const state = getState();
    const base = subBase(req);
    res.json({
      groups: state.groups.map((g) => ({
        ...g,
        page: `${base}/p/${g.token}`,
        users: g.userIds.length,
        inbounds: g.inboundIds.length,
      })),
    });
  });

  router.post('/groups', requireAuth, (req, res) => {
    const group = createGroup(req.body || {});
    res.status(201).json({ group });
  });

  router.patch('/groups/:id', requireAuth, (req, res) => {
    const state = getState();
    const group = state.groups.find((g) => g.id === req.params.id);
    if (!group) return res.status(404).json({ error: 'not-found' });
    const body = req.body || {};
    if (typeof body.name === 'string' && body.name.trim()) group.name = body.name.trim().slice(0, 64);
    if (typeof body.password === 'string') group.password = body.password;
    if (Array.isArray(body.userIds)) group.userIds = body.userIds;
    if (Array.isArray(body.inboundIds)) group.inboundIds = body.inboundIds;
    saveSoon();
    res.json({ group });
  });

  router.delete('/groups/:id', requireAuth, (req, res) => {
    const state = getState();
    const idx = state.groups.findIndex((g) => g.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'not-found' });
    state.groups.splice(idx, 1);
    saveSoon();
    res.json({ ok: true });
  });

  router.get('/groups/:id/links', requireAuth, async (req, res) => {
    const state = getState();
    const group = state.groups.find((g) => g.id === req.params.id);
    if (!group) return res.status(404).json({ error: 'not-found' });
    const ctx = { ...publicOrigin(req), panelName: state.settings.panelName };
    const inbounds = group.inboundIds.length
      ? state.inbounds.filter((i) => group.inboundIds.includes(i.id))
      : state.inbounds;
    const links = [];
    for (const user of state.users.filter((u) => group.userIds.includes(u.id))) {
      for (const entry of userLinks(user, inbounds, ctx)) links.push({ ...entry, user: user.name });
    }
    res.json({ links, page: `${subBase(req)}/p/${group.token}` });
  });

  /* ----------------------------- nodes ---------------------------- */

  router.get('/nodes', requireAuth, (req, res) => {
    res.json({ nodes: getState().nodes });
  });

  router.post('/nodes', requireAuth, (req, res) => {
    res.status(201).json({ node: createNode(req.body || {}) });
  });

  router.patch('/nodes/:id', requireAuth, (req, res) => {
    const node = getState().nodes.find((n) => n.id === req.params.id);
    if (!node) return res.status(404).json({ error: 'not-found' });
    const body = req.body || {};
    for (const key of ['name', 'address', 'note', 'protocol', 'transport']) {
      if (typeof body[key] === 'string') node[key] = body[key].slice(0, 255);
    }
    if (body.port !== undefined) node.port = Number(body.port) || node.port;
    if (body.weight !== undefined) node.weight = Number(body.weight) || 1;
    if (typeof body.enabled === 'boolean') node.enabled = body.enabled;
    saveSoon();
    res.json({ node });
  });

  router.delete('/nodes/:id', requireAuth, (req, res) => {
    const state = getState();
    const idx = state.nodes.findIndex((n) => n.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'not-found' });
    state.nodes.splice(idx, 1);
    saveSoon();
    res.json({ ok: true });
  });

  router.post('/nodes/:id/check', requireAuth, async (req, res) => {
    const node = getState().nodes.find((n) => n.id === req.params.id);
    if (!node) return res.status(404).json({ error: 'not-found' });
    const result = await tcpCheck(node.address, node.port);
    node.latency = result.latency;
    node.lastCheck = Date.now();
    node.online = result.ok;
    saveSoon();
    res.json({ node, result });
  });

  /* ---------------------------- scanner --------------------------- */

  router.post('/scan', requireAuth, async (req, res) => {
    const targets = Array.isArray(req.body?.targets) ? req.body.targets.slice(0, 30) : [];
    if (!targets.length) return res.status(400).json({ error: 'no-targets' });
    const results = await Promise.all(
      targets.map((t) => tcpCheck(String(t.host || '').trim(), Number(t.port) || 443, 4000)),
    );
    res.json({ results });
  });

  /* ---------------------------- settings -------------------------- */

  router.get('/settings', requireAuth, (req, res) => {
    const state = getState();
    const { adminPasswordHash, ...safe } = state.settings;
    res.json({ settings: safe, publicBase: CONFIG.publicBase || subBase(req), coreMode: CONFIG.coreMode, core: coreStatus() });
  });

  router.put('/settings', requireAuth, (req, res) => {
    const state = getState();
    const body = req.body || {};
    sanitizeSettings(body);
    if (body.newPassword) {
      if (String(body.newPassword).length < 6) return res.status(400).json({ error: 'password-too-short' });
      if (!verifyPassword(String(body.currentPassword || ''), state.settings.adminPasswordHash)) {
        return res.status(403).json({ error: 'invalid-current-password' });
      }
      state.settings.adminPasswordHash = hashPassword(String(body.newPassword));
      state.sessionSecret = randomToken(32);
      saveNow();
      setSession(res, req, state.sessionSecret);
    }
    res.json({ ok: true, settings: { ...getState().settings, adminPasswordHash: undefined } });
  });

  /* ------------------------------ logs ---------------------------- */

  router.get('/logs', requireAuth, (req, res) => {
    res.json({ logs: recentLogs(Math.min(500, Number(req.query.limit) || 200)) });
  });

  router.post('/connections/kill', requireAuth, (req, res) => {
    closeAllTunnels();
    res.json({ ok: true });
  });

  /* --------------------------- backup ----------------------------- */

  router.get('/backup', requireAuth, (req, res) => {
    const state = getState();
    const clone = JSON.parse(JSON.stringify(state));
    delete clone.settings.adminPasswordHash;
    delete clone.sessionSecret;
    if (clone.settings.telegramBotToken) clone.settings.telegramBotToken = '';
    res.setHeader('Content-Disposition', `attachment; filename="tako-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.type('application/json').send(JSON.stringify(clone, null, 2));
  });

  router.post('/restore', requireAuth, (req, res) => {
    const state = getState();
    const incoming = req.body?.state || req.body;
    if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.users)) {
      return res.status(400).json({ error: 'invalid-backup' });
    }
    state.users = incoming.users;
    state.inbounds = Array.isArray(incoming.inbounds) ? incoming.inbounds : state.inbounds;
    state.nodes = Array.isArray(incoming.nodes) ? incoming.nodes : [];
    state.groups = Array.isArray(incoming.groups) ? incoming.groups : [];
    if (incoming.settings) {
      const { adminPasswordHash, ...rest } = incoming.settings;
      state.settings = { ...state.settings, ...rest };
    }
    saveNow();
    scheduleApply();
    res.json({ ok: true });
  });

  /* ------------------------- public: subs -------------------------- */

  const buildPublic = async (req, user, inbounds) => {
    const state = getState();
    const ctx = { ...publicOrigin(req), panelName: state.settings.panelName };
    return { links: userLinks(user, inbounds, ctx), ctx };
  };

  router.get('/public/qr', async (req, res) => {
    const data = String(req.query.data || '');
    if (!data) return res.status(400).json({ error: 'missing-data' });
    const png = await QRCode.toBuffer(data, { margin: 1, width: 260 });
    res.type('png').send(png);
  });

  router.get('/sub/:token/:format?', async (req, res) => {
    const state = getState();
    const user = findUserBySubToken(req.params.token);
    if (!user) return res.status(404).type('text/plain').send('not found');
    if (!isUserActive(user) && !state.settings.allowExpiredSub) {
      return res.status(403).type('text/plain').send('subscription inactive');
    }
    const { links } = await buildPublic(req, user, state.inbounds);
    const format = req.params.format || 'base64';
    if (!SUB_FORMATS[format]) return res.status(404).type('text/plain').send('unknown format');
    const body = encodeSubscription(format, links, user, { ...publicOrigin(req), panelName: state.settings.panelName }, state.inbounds);
    const headers = {
      'profile-title': `${state.settings.panelName} · ${user.name}`,
      'profile-update-interval': '12',
      'subscription-userinfo': `upload=${user.upBytes || 0}; download=${user.downBytes || 0}; total=${user.quotaBytes || 0}; expire=${user.expiresAt ? Math.floor(user.expiresAt / 1000) : 0}`,
      'profile-web-page-url': `${subBase(req)}/p/${user.subToken}`,
      'cache-control': 'no-store',
    };
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    res.type(SUB_FORMATS[format].mime).send(body);
  });

  router.get('/p/:token', async (req, res) => {
    const state = getState();
    const user = findUserBySubToken(req.params.token);
    const group = user ? null : findGroupByToken(req.params.token);
    if (!user && !group) return res.status(404).type('text/html').send('<h1>404</h1>');

    if (group) {
      if (group.password) {
        const supplied = String(req.query.pw || '');
        if (supplied !== group.password) {
          return res
            .status(401)
            .type('text/html')
            .send(
              renderSubPage({
                user: null,
                links: [],
                panelName: state.settings.panelName,
                status: { active: true },
                passwordRequired: true,
                groupName: group.name,
              }).replace(
                '<form class="gate" method="post">',
                `<form class="gate" method="get" action="/p/${group.token}">`,
              ),
            );
        }
      }
      const ctx = { ...publicOrigin(req), panelName: state.settings.panelName };
      const inbounds = group.inboundIds.length ? state.inbounds.filter((i) => group.inboundIds.includes(i.id)) : state.inbounds;
      const links = [];
      for (const member of state.users.filter((u) => group.userIds.includes(u.id))) {
        for (const entry of userLinks(member, inbounds, ctx)) {
          links.push({
            ...entry,
            tag: `${member.name} · ${entry.tag}`,
            qr: await QRCode.toDataURL(entry.link, { margin: 1, width: 220 }),
          });
        }
      }
      return res.type('text/html').send(
        renderSubPage({
          user: null,
          links,
          panelName: state.settings.panelName,
          status: { active: true },
          groupName: group.name,
          subUrl: `${subBase(req)}/p/${group.token}`,
        }),
      );
    }

    const { links } = await buildPublic(req, user, state.inbounds);
    const withQr = await Promise.all(
      links.map(async (entry) => ({ ...entry, qr: await QRCode.toDataURL(entry.link, { margin: 1, width: 220 }) })),
    );
    return res.type('text/html').send(
      renderSubPage({
        user,
        links: withQr,
        panelName: state.settings.panelName,
        status: { active: isUserActive(user) },
        subUrl: `${subBase(req)}/sub/${user.subToken}`,
      }),
    );
  });

  router.get('/public/link/:userId/:inboundId', requireAuth, (req, res) => {
    const state = getState();
    const user = state.users.find((u) => u.id === req.params.userId);
    const inbound = state.inbounds.find((i) => i.id === req.params.inboundId);
    if (!user || !inbound) return res.status(404).json({ error: 'not-found' });
    const link = buildLink(inbound, user, { ...publicOrigin(req), panelName: state.settings.panelName });
    res.json({ link });
  });

  return router;
}

export const shortIdHelper = shortId;
