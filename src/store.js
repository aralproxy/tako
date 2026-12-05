import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './config.js';
import { hashPassword, randomToken, realityKeypair, uuid } from './crypto.js';

const STATE_FILE = path.join(CONFIG.dataDir, 'state.json');
const STATE_VERSION = 1;

function defaultInbounds() {
  const now = Date.now();
  return [
    {
      id: 'inb_vless_ws',
      tag: 'VLESS-WS',
      protocol: 'vless',
      transport: 'ws',
      security: 'tls',
      port: 443,
      path: '/vless',
      host: '',
      enabled: true,
      settings: { alpn: 'h2,http/1.1', fingerprint: 'chrome' },
      createdAt: now,
    },
    {
      id: 'inb_trojan_ws',
      tag: 'Trojan-WS',
      protocol: 'trojan',
      transport: 'ws',
      security: 'tls',
      port: 443,
      path: '/trojan',
      host: '',
      enabled: true,
      settings: { alpn: 'h2,http/1.1', fingerprint: 'chrome' },
      createdAt: now,
    },
  ];
}

function defaults() {
  return {
    version: STATE_VERSION,
    createdAt: Date.now(),
    settings: {
      panelName: CONFIG.panelName,
      adminPasswordHash: null,
      publicBase: CONFIG.publicBase,
      defaultQuotaGb: 0,
      defaultDays: 30,
      ipLimit: 0,
      allowExpiredSub: false,
      logLevel: 'info',
      telegramBotToken: '',
      telegramAdminIds: '',
      setupDone: false,
    },
    sessionSecret: randomToken(32),
    users: [],
    inbounds: defaultInbounds(),
    nodes: [],
    groups: [],
  };
}

let state = null;
let saveTimer = null;
let dirty = false;

function ensureDir() {
  fs.mkdirSync(CONFIG.dataDir, { recursive: true });
}

function migrate(raw) {
  const base = defaults();
  const merged = {
    ...base,
    ...raw,
    settings: { ...base.settings, ...(raw.settings || {}) },
    users: Array.isArray(raw.users) ? raw.users : [],
    inbounds: Array.isArray(raw.inbounds) && raw.inbounds.length ? raw.inbounds : base.inbounds,
    nodes: Array.isArray(raw.nodes) ? raw.nodes : [],
    groups: Array.isArray(raw.groups) ? raw.groups : [],
  };
  if (!merged.sessionSecret) merged.sessionSecret = base.sessionSecret;
  merged.version = STATE_VERSION;
  return merged;
}

export function loadState() {
  if (state) return state;
  ensureDir();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      state = migrate(raw);
    } catch (err) {
      const backup = `${STATE_FILE}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(STATE_FILE, backup);
      } catch {
        /* ignore */
      }
      console.error(`[state] failed to read state (${err.message}); backed up to ${backup}`);
      state = defaults();
    }
  } else {
    state = defaults();
    if (CONFIG.adminPassword) {
      state.settings.adminPasswordHash = hashPassword(CONFIG.adminPassword);
      state.settings.setupDone = true;
    }
    saveNow();
  }
  if (!state.settings.adminPasswordHash && CONFIG.adminPassword) {
    state.settings.adminPasswordHash = hashPassword(CONFIG.adminPassword);
    state.settings.setupDone = true;
    saveSoon();
  }
  return state;
}

export const getState = () => loadState();

export function saveNow() {
  if (!state) return;
  ensureDir();
  const tmp = `${STATE_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE);
  dirty = false;
}

export function saveSoon() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (dirty) saveNow();
  }, 400);
  if (saveTimer.unref) saveTimer.unref();
}

export function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (dirty) saveNow();
}

/* ------------------------------------------------------------------ */
/* Users                                                               */
/* ------------------------------------------------------------------ */

function makeSubToken() {
  return randomToken(18);
}

export function createUser(input = {}) {
  const s = loadState();
  const id = `usr_${uuid().slice(0, 8)}`;
  const user = {
    id,
    name: String(input.name || `user-${s.users.length + 1}`).slice(0, 64),
    note: String(input.note || '').slice(0, 200),
    uuid: uuid(),
    password: randomToken(12),
    subToken: makeSubToken(),
    quotaBytes: toBytes(input.quotaGb, 0),
    usedBytes: 0,
    upBytes: 0,
    downBytes: 0,
    expiresAt: expiresFromDays(input.days),
    enabled: input.enabled !== false,
    ipLimit: Number(input.ipLimit || 0) || 0,
    groupIds: [],
    createdAt: Date.now(),
    lastOnlineAt: null,
    telegramId: '',
  };
  s.users.push(user);
  saveSoon();
  return user;
}

export function deleteUser(id) {
  const s = loadState();
  const idx = s.users.findIndex((u) => u.id === id);
  if (idx === -1) return false;
  s.users.splice(idx, 1);
  for (const group of s.groups) group.userIds = group.userIds.filter((uid) => uid !== id);
  saveSoon();
  return true;
}

export function toBytes(gb, fallback = 0) {
  const n = Number(gb);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.round(n * 1024 ** 3);
}

export function expiresFromDays(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Date.now() + Math.round(n * 86400 * 1000);
}

/* ------------------------------------------------------------------ */
/* Inbounds                                                            */
/* ------------------------------------------------------------------ */

const LISTEN_BASE = 21000;

export function nextListenPort() {
  const s = loadState();
  const used = new Set(s.inbounds.map((i) => Number(i.port)).filter(Boolean));
  let port = LISTEN_BASE;
  while (used.has(port)) port += 1;
  return port;
}

export function createInbound(input = {}) {
  const s = loadState();
  const id = `inb_${uuid().slice(0, 8)}`;
  const protocol = String(input.protocol || 'vless');
  const security = String(input.security || 'tls');
  const inbound = {
    id,
    tag: String(input.tag || `${protocol.toUpperCase()}-${String(input.transport || 'ws').toUpperCase()}`).slice(0, 48),
    protocol,
    transport: String(input.transport || 'ws'),
    security,
    port: Number(input.port || (CONFIG.coreMode === 'native' ? nextListenPort() : 443)),
    path: String(input.path || `/ws/${uuid().slice(0, 6)}`),
    host: String(input.host || ''),
    enabled: input.enabled !== false,
    settings: {
      fingerprint: 'chrome',
      alpn: 'h2,http/1.1',
      serviceName: '',
      method: 'aes-256-gcm',
      sni: '',
      dest: 'www.microsoft.com:443',
      serverNames: 'www.microsoft.com',
      shortIds: '',
      congestionControl: 'bbr',
      ...(input.settings || {}),
    },
    nativeOnly: false,
    createdAt: Date.now(),
  };
  if (security === 'reality' && !inbound.settings.privateKey) {
    const keys = realityKeypair();
    inbound.settings.privateKey = keys.privateKey;
    inbound.settings.publicKey = keys.publicKey;
    inbound.settings.shortIds = inbound.settings.shortIds || Math.random().toString(16).slice(2, 10);
  }
  s.inbounds.push(inbound);
  saveSoon();
  return inbound;
}

export function deleteInbound(id) {
  const s = loadState();
  const idx = s.inbounds.findIndex((i) => i.id === id);
  if (idx === -1) return false;
  s.inbounds.splice(idx, 1);
  for (const group of s.groups) group.inboundIds = group.inboundIds.filter((iid) => iid !== id);
  saveSoon();
  return true;
}

/* ------------------------------------------------------------------ */
/* Groups / Nodes                                                      */
/* ------------------------------------------------------------------ */

export function createGroup(input = {}) {
  const s = loadState();
  const group = {
    id: `grp_${uuid().slice(0, 8)}`,
    name: String(input.name || `group-${s.groups.length + 1}`).slice(0, 64),
    token: randomToken(18),
    password: String(input.password || ''),
    userIds: Array.isArray(input.userIds) ? input.userIds : [],
    inboundIds: Array.isArray(input.inboundIds) ? input.inboundIds : [],
    createdAt: Date.now(),
  };
  s.groups.push(group);
  saveSoon();
  return group;
}

export function createNode(input = {}) {
  const s = loadState();
  const node = {
    id: `nod_${uuid().slice(0, 8)}`,
    name: String(input.name || `node-${s.nodes.length + 1}`).slice(0, 64),
    address: String(input.address || '').slice(0, 255),
    port: Number(input.port || 443),
    protocol: String(input.protocol || 'vless'),
    transport: String(input.transport || 'ws'),
    weight: Number(input.weight || 1),
    enabled: input.enabled !== false,
    note: String(input.note || '').slice(0, 200),
    latency: null,
    lastCheck: null,
    createdAt: Date.now(),
  };
  s.nodes.push(node);
  saveSoon();
  return node;
}

/* ------------------------------------------------------------------ */
/* Misc helpers                                                        */
/* ------------------------------------------------------------------ */

export function findUserBySubToken(token) {
  return loadState().users.find((u) => u.subToken === token);
}

export function findGroupByToken(token) {
  return loadState().groups.find((g) => g.token === token);
}

export const usedBytes = (user) => Number(user.usedBytes || 0);

export function isUserActive(user) {
  if (!user.enabled) return false;
  if (user.expiresAt && Number(user.expiresAt) < Date.now()) return false;
  if (user.quotaBytes > 0 && usedBytes(user) >= user.quotaBytes) return false;
  return true;
}

/** Hourly traffic buckets (kept small, persisted with the rest of the state). */
export function addTraffic(bytes) {
  const s = loadState();
  const hour = Math.floor(Date.now() / 3600_000) * 3600_000;
  if (!Array.isArray(s.traffic)) s.traffic = [];
  const last = s.traffic[s.traffic.length - 1];
  if (last && last.hour === hour) last.bytes += bytes;
  else s.traffic.push({ hour, bytes });
  if (s.traffic.length > 48) s.traffic.splice(0, s.traffic.length - 48);
  saveSoon();
}

export function applyUsage(user, upBytes, downBytes) {
  user.upBytes = (user.upBytes || 0) + upBytes;
  user.downBytes = (user.downBytes || 0) + downBytes;
  user.usedBytes = (user.usedBytes || 0) + upBytes + downBytes;
  user.lastOnlineAt = Date.now();
  saveSoon();
}

/** Sweep expired / over-quota users, disabling them but keeping their data. */
export function sweepExpired() {
  const s = loadState();
  let changed = 0;
  for (const user of s.users) {
    if (!user.enabled) continue;
    const expired = user.expiresAt && Number(user.expiresAt) < Date.now();
    const overQuota = user.quotaBytes > 0 && usedBytes(user) >= user.quotaBytes;
    if (expired || overQuota) {
      user.enabled = false;
      user.disabledReason = expired ? 'expired' : 'quota';
      changed += 1;
    }
  }
  if (changed) saveSoon();
  return changed;
}
