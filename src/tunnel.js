import crypto from 'node:crypto';
import net from 'node:net';
import { WebSocketServer } from 'ws';
import { addTraffic, getState, isUserActive, saveSoon, sweepExpired } from './store.js';
import { normalizeUuid, uuidFromBytes } from './crypto.js';
import { runsInEdge } from './protocols.js';
import { error as logError, info as logInfo, warn as logWarn } from './logger.js';

/**
 * In-process WebSocket tunnel.
 *
 * Terminates VLESS and Trojan over WebSocket inside this Node process, which is
 * what makes the panel usable on Railway: the platform terminates TLS on 443 and
 * forwards HTTP/WebSocket to the container, so no second port or native binary is
 * required. Traffic is accounted, quota/expiry/IP limits are enforced, and each
 * connection is proxied to its real TCP destination.
 */

const NEED_MORE = Symbol('need-more');
const activeConnections = new Map();
const closers = new Set();
const ipRegistry = new Map(); // userId -> Map(ip -> lastSeenMs)
const IP_TTL_MS = 120_000;

let connectionSeq = 0;

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

const normalizePath = (p) => {
  if (!p) return '/';
  const clean = String(p).split('?')[0];
  return clean.startsWith('/') ? clean : `/${clean}`;
};

function formatIpv4(buf, off) {
  return `${buf[off]}.${buf[off + 1]}.${buf[off + 2]}.${buf[off + 3]}`;
}

function formatIpv6(buf, off) {
  const parts = [];
  for (let i = 0; i < 8; i += 1) parts.push(buf.readUInt16BE(off + i * 2).toString(16));
  return parts.join(':');
}

function parseVless(buf) {
  if (buf.length < 18) return NEED_MORE;
  const version = buf[0];
  const uuid = uuidFromBytes(buf.subarray(1, 17));
  let off = 17;
  const addonLen = buf[off];
  off += 1;
  if (buf.length < off + addonLen + 4) return NEED_MORE;
  off += addonLen;
  const cmd = buf[off];
  off += 1;
  const port = buf.readUInt16BE(off);
  off += 2;
  const atyp = buf[off];
  off += 1;
  let host;
  if (atyp === 1) {
    if (buf.length < off + 4) return NEED_MORE;
    host = formatIpv4(buf, off);
    off += 4;
  } else if (atyp === 2) {
    if (buf.length < off + 1) return NEED_MORE;
    const len = buf[off];
    off += 1;
    if (buf.length < off + len) return NEED_MORE;
    host = buf.subarray(off, off + len).toString('utf8');
    off += len;
  } else if (atyp === 3) {
    if (buf.length < off + 16) return NEED_MORE;
    host = formatIpv6(buf, off);
    off += 16;
  } else {
    return { error: `unsupported address type ${atyp}` };
  }
  return { version, uuid, cmd, port, host, payload: buf.subarray(off) };
}

function parseTrojan(buf) {
  if (buf.length < 59) return NEED_MORE;
  const header = buf.subarray(0, 56).toString('latin1');
  if (!/^[0-9a-f]{56}$/i.test(header)) return { error: 'malformed trojan password hash' };
  if (buf[56] !== 0x0d || buf[57] !== 0x0a) return { error: 'malformed trojan CRLF' };
  const hash = header.toLowerCase();
  let off = 58;
  const cmd = buf[off];
  off += 1;
  if (buf.length < off + 1) return NEED_MORE;
  const atyp = buf[off];
  off += 1;
  let host;
  if (atyp === 1) {
    if (buf.length < off + 4) return NEED_MORE;
    host = formatIpv4(buf, off);
    off += 4;
  } else if (atyp === 3) {
    if (buf.length < off + 1) return NEED_MORE;
    const len = buf[off];
    off += 1;
    if (buf.length < off + len) return NEED_MORE;
    host = buf.subarray(off, off + len).toString('utf8');
    off += len;
  } else if (atyp === 4) {
    if (buf.length < off + 16) return NEED_MORE;
    host = formatIpv6(buf, off);
    off += 16;
  } else {
    return { error: `unsupported address type ${atyp}` };
  }
  if (buf.length < off + 4) return NEED_MORE;
  const port = buf.readUInt16BE(off);
  off += 2;
  if (buf[off] !== 0x0d || buf[off + 1] !== 0x0a) return { error: 'malformed trojan address CRLF' };
  off += 2;
  return { hash, cmd, port, host, payload: buf.subarray(off) };
}

function checkIpLimit(user, ip) {
  if (!user.ipLimit || user.ipLimit <= 0) return true;
  const now = Date.now();
  let registry = ipRegistry.get(user.id);
  if (!registry) {
    registry = new Map();
    ipRegistry.set(user.id, registry);
  }
  for (const [key, seen] of registry) {
    if (now - seen > IP_TTL_MS) registry.delete(key);
  }
  if (registry.has(ip)) {
    registry.set(ip, now);
    return true;
  }
  if (registry.size >= user.ipLimit) return false;
  registry.set(ip, now);
  return true;
}

function findUser(protocol, credential) {
  const users = getState().users;
  if (protocol === 'vless') {
    const uuid = normalizeUuid(credential);
    return users.find((u) => normalizeUuid(u.uuid) === uuid);
  }
  return users.find((u) => u.password === credential);
}

function handleConnection(ws, inbound, req) {
  connectionSeq += 1;
  const id = `c${connectionSeq}`;
  const ip = clientIp(req);
  const startedAt = Date.now();
  let header = null;
  let pending = Buffer.alloc(0);
  let socket = null;
  let connected = false;
  let closed = false;
  let user = null;
  let up = 0;
  let down = 0;
  const queue = [];

  const meta = {
    id,
    ip,
    inbound: inbound.tag,
    inboundId: inbound.id,
    protocol: inbound.protocol,
    startedAt,
    user: null,
    up: 0,
    down: 0,
  };
  activeConnections.set(id, meta);

  const finish = (reason) => {
    if (closed) return;
    closed = true;
    closers.delete(finish);
    activeConnections.delete(id);
    if (socket) socket.destroy();
    if (user && (up || down)) {
      user.upBytes = (user.upBytes || 0) + up;
      user.downBytes = (user.downBytes || 0) + down;
      user.usedBytes = (user.usedBytes || 0) + up + down;
      user.lastOnlineAt = Date.now();
      addTraffic(up + down);
      saveSoon();
    }
    if (reason && reason !== 'normal') logWarn(`tunnel ${id} closed: ${reason}`, { user: user?.name, inbound: inbound.tag });
    try {
      ws.close(1000, 'bye');
    } catch {
      /* ignore */
    }
  };

  const overQuota = () => {
    if (!user) return false;
    if (user.quotaBytes > 0 && (user.usedBytes || 0) + up + down >= user.quotaBytes) return true;
    return false;
  };

  const writeToSocket = (chunk) => {
    if (!chunk || !chunk.length) return;
    if (overQuota()) {
      finish('quota exceeded');
      return;
    }
    up += chunk.length;
    meta.up = up;
    if (connected && socket && !socket.destroyed) {
      socket.write(chunk);
    } else {
      queue.push(chunk);
    }
  };

  const connectUpstream = (target, port) => {
    socket = net.connect({ host: target, port });
    socket.setNoDelay(true);
    socket.on('connect', () => {
      connected = true;
      while (queue.length) {
        const chunk = queue.shift();
        socket.write(chunk);
      }
    });
    socket.on('data', (chunk) => {
      if (closed) return;
      if (overQuota()) {
        finish('quota exceeded');
        return;
      }
      down += chunk.length;
      meta.down = down;
      if (ws.readyState === ws.OPEN) ws.send(chunk, { binary: true });
    });
    socket.on('error', (err) => finish(`upstream error: ${err.message}`));
    socket.on('close', () => finish('upstream closed'));
    socket.setTimeout(0);
  };

  const authorize = (protocol, credential) => {
    user = findUser(protocol, credential);
    if (!user) {
      finish('unknown credential');
      return false;
    }
    if (!isUserActive(user)) {
      finish('user inactive');
      return false;
    }
    if (Array.isArray(user.inboundIds) && user.inboundIds.length && !user.inboundIds.includes(inbound.id)) {
      finish('inbound not granted');
      return false;
    }
    if (!checkIpLimit(user, ip)) {
      finish('ip limit reached');
      return false;
    }
    meta.user = user.name;
    meta.userId = user.id;
    return true;
  };

  const handleHeader = (buf) => {
    const parsed = inbound.protocol === 'vless' ? parseVless(buf) : parseTrojan(buf);
    if (parsed === NEED_MORE) return false;
    if (!parsed || parsed.error) {
      finish(parsed?.error || 'bad header');
      return false;
    }
    if (parsed.cmd !== 1) {
      // Only TCP (CONNECT) is proxied in-process; UDP needs the native core.
      finish(`command ${parsed.cmd} requires native core`);
      return false;
    }
    if (inbound.protocol === 'vless') {
      if (!authorize('vless', parsed.uuid)) return false;
      ws.send(Buffer.from([parsed.version & 0xff, 0]), { binary: true });
    } else if (!authorizeTrojan(parsed.hash)) {
      return false;
    }
    header = parsed;
    const target = parsed.host;
    const port = parsed.port;
    logInfo(`tunnel open ${inbound.tag} -> ${target}:${port}`, { user: user?.name, ip });
    connectUpstream(target, port);
    if (parsed.payload && parsed.payload.length) writeToSocket(parsed.payload);
    return true;
  };

  const authorizeTrojan = (hash) => {
    const users = getState().users;
    const match = users.find((u) => crypto.createHash('sha224').update(String(u.password)).digest('hex') === hash);
    if (!match) {
      finish('unknown credential');
      return false;
    }
    user = match;
    if (!isUserActive(user)) {
      finish('user inactive');
      return false;
    }
    if (Array.isArray(user.inboundIds) && user.inboundIds.length && !user.inboundIds.includes(inbound.id)) {
      finish('inbound not granted');
      return false;
    }
    if (!checkIpLimit(user, ip)) {
      finish('ip limit reached');
      return false;
    }
    meta.user = user.name;
    meta.userId = user.id;
    return true;
  };

  ws.on('message', (data) => {
    if (closed) return;
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!header) {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length > 4096) {
        finish('header too large');
        return;
      }
      if (!handleHeader(pending)) return;
      pending = Buffer.alloc(0);
      return;
    }
    writeToSocket(chunk);
  });

  ws.on('close', () => finish('client closed'));
  ws.on('error', (err) => finish(`ws error: ${err.message}`));
  closers.add(finish);
}

export function attachTunnel(server) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 32 * 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    const inbounds = getState().inbounds.filter((i) => i.enabled && i.transport === 'ws' && runsInEdge(i));
    const inbound = inbounds.find((i) => normalizePath(i.path) === pathname);
    if (!inbound) {
      // Not a tunnel path: reject cleanly rather than leaving the socket hanging.
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => handleConnection(ws, inbound, req));
  });

  return wss;
}

export function tunnelSnapshot() {
  return [...activeConnections.values()].map((c) => ({
    id: c.id,
    ip: c.ip,
    inbound: c.inbound,
    protocol: c.protocol,
    user: c.user,
    since: c.startedAt,
    up: c.up,
    down: c.down,
  }));
}

export function closeAllTunnels() {
  for (const finish of [...closers]) finish('shutdown');
  closers.clear();
  activeConnections.clear();
}

export function startMaintenance(intervalMs = 30_000) {
  const timer = setInterval(() => {
    const swept = sweepExpired();
    if (swept) logWarn(`disabled ${swept} expired/quota users`);
    const now = Date.now();
    for (const [userId, registry] of ipRegistry) {
      for (const [ip, seen] of registry) if (now - seen > IP_TTL_MS) registry.delete(ip);
      if (!registry.size) ipRegistry.delete(userId);
    }
  }, intervalMs);
  if (timer.unref) timer.unref();
  return timer;
}

export function reportTunnelError(message) {
  logError(message);
}
