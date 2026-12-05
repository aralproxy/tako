import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './config.js';
import { getState, isUserActive, saveNow } from './store.js';
import { protocolInfo } from './protocols.js';
import { error as logError, info as logInfo, warn as logWarn } from './logger.js';

/**
 * Native core supervisor.
 *
 * In `CORE_MODE=native` the panel renders xray-core and sing-box configuration
 * from the same state the UI edits, writes it to disk and supervises the
 * processes. Edge mode is completely unaffected by this module.
 */

const PROCS = {
  xray: { proc: null, restarts: 0, lastExit: null, configPath: null, bin: null, version: null },
  'sing-box': { proc: null, restarts: 0, lastExit: null, configPath: null, bin: null, version: null },
};

let applyTimer = null;
let shuttingDown = false;

const XRAY_PROTOCOLS = new Set(
  Object.entries(PROTOCOL_INFO()).filter(([, v]) => v.core === 'xray').map(([k]) => k),
);
const SINGBOX_PROTOCOLS = new Set(
  Object.entries(PROTOCOL_INFO()).filter(([, v]) => v.core === 'sing-box').map(([k]) => k),
);

function PROTOCOL_INFO() {
  return {
    vless: { core: 'xray' },
    trojan: { core: 'xray' },
    vmess: { core: 'xray' },
    shadowsocks: { core: 'xray' },
    socks: { core: 'xray' },
    http: { core: 'xray' },
    hysteria2: { core: 'sing-box' },
    tuic: { core: 'sing-box' },
    anytls: { core: 'sing-box' },
    shadowtls: { core: 'sing-box' },
    wireguard: { core: 'sing-box' },
  };
}

function activeUsers() {
  return getState().users.filter((u) => isUserActive(u));
}

function usersForInbound(inbound) {
  return activeUsers().filter((u) => !Array.isArray(u.inboundIds) || !u.inboundIds.length || u.inboundIds.includes(inbound.id));
}

function xrayStream(inbound) {
  const stream = { network: inbound.transport === 'httpupgrade' ? 'httpupgrade' : inbound.transport };
  if (inbound.security === 'tls') {
    stream.security = 'tls';
    stream.tlsSettings = {
      certificates: [
        {
          certificateFile: path.join(CONFIG.coreConfDir, 'cert.pem'),
          keyFile: path.join(CONFIG.coreConfDir, 'key.pem'),
        },
      ],
      alpn: String(inbound.settings?.alpn || 'h2,http/1.1').split(',').map((s) => s.trim()),
    };
  } else if (inbound.security === 'reality') {
    stream.security = 'reality';
    stream.realitySettings = {
      show: false,
      dest: inbound.settings?.dest || 'www.microsoft.com:443',
      xver: 0,
      serverNames: String(inbound.settings?.serverNames || 'www.microsoft.com').split(',').map((s) => s.trim()),
      privateKey: inbound.settings?.privateKey || '',
      shortIds: String(inbound.settings?.shortIds || '').split(',').map((s) => s.trim()).filter(Boolean),
    };
  }
  if (inbound.transport === 'ws') {
    stream.wsSettings = { path: inbound.path || '/', headers: {} };
  } else if (inbound.transport === 'grpc') {
    stream.grpcSettings = { serviceName: inbound.settings?.serviceName || 'grpc' };
  } else if (inbound.transport === 'xhttp') {
    stream.xhttpSettings = { path: inbound.path || '/', mode: inbound.settings?.xhttpMode || 'auto' };
  }
  return stream;
}

function renderXrayInbound(inbound) {
  const users = usersForInbound(inbound);
  const base = { tag: inbound.tag, listen: '0.0.0.0', port: Number(inbound.port), streamSettings: xrayStream(inbound) };
  switch (inbound.protocol) {
    case 'vless':
      return {
        ...base,
        protocol: 'vless',
        settings: {
          clients: users.map((u) => ({ id: u.uuid, email: `${u.id}@tako`, flow: '' })),
          decryption: 'none',
        },
      };
    case 'vmess':
      return { ...base, protocol: 'vmess', settings: { clients: users.map((u) => ({ id: u.uuid, email: `${u.id}@tako`, alterId: 0 })) } };
    case 'trojan':
      return { ...base, protocol: 'trojan', settings: { clients: users.map((u) => ({ password: u.password, email: `${u.id}@tako` })) } };
    case 'shadowsocks':
      return {
        ...base,
        protocol: 'shadowsocks',
        settings: {
          method: inbound.settings?.method || 'aes-256-gcm',
          password: users[0]?.password || 'tako-fallback',
          network: 'tcp,udp',
        },
      };
    case 'socks':
      return {
        ...base,
        protocol: 'socks',
        settings: { auth: 'password', accounts: users.map((u) => ({ user: u.name, pass: u.password })), udp: true },
      };
    case 'http':
      return {
        ...base,
        protocol: 'http',
        settings: { accounts: users.map((u) => ({ user: u.name, pass: u.password })) },
      };
    default:
      return null;
  }
}

export function buildXrayConfig() {
  const state = getState();
  const inbounds = state.inbounds.filter((i) => i.enabled && XRAY_PROTOCOLS.has(i.protocol));
  const rendered = inbounds.map(renderXrayInbound).filter(Boolean);
  return {
    log: { loglevel: 'warning' },
    inbounds: rendered,
    outbounds: [{ protocol: 'freedom', tag: 'direct' }],
    policy: { levels: { '0': { statsUserOnline: true } } },
    stats: {},
  };
}

function certPaths() {
  return { certificate_path: path.join(CONFIG.coreConfDir, 'cert.pem'), key_path: path.join(CONFIG.coreConfDir, 'key.pem') };
}

function renderSingboxInbound(inbound) {
  const users = usersForInbound(inbound);
  const tls = { enabled: true, ...certPaths(), server_name: inbound.settings?.sni || undefined };
  const listen = '0.0.0.0';
  switch (inbound.protocol) {
    case 'hysteria2':
      return {
        type: 'hysteria2',
        tag: inbound.tag,
        listen,
        listen_port: Number(inbound.port),
        users: users.map((u) => ({ password: u.password })),
        tls,
      };
    case 'tuic':
      return {
        type: 'tuic',
        tag: inbound.tag,
        listen,
        listen_port: Number(inbound.port),
        users: users.map((u) => ({ uuid: u.uuid, password: u.password })),
        congestion_control: inbound.settings?.congestionControl || 'bbr',
        tls,
      };
    case 'anytls':
      return {
        type: 'anytls',
        tag: inbound.tag,
        listen,
        listen_port: Number(inbound.port),
        users: users.map((u) => ({ password: u.password })),
        tls,
      };
    case 'shadowtls':
      return {
        type: 'shadowtls',
        tag: inbound.tag,
        listen,
        listen_port: Number(inbound.port),
        version: 3,
        users: users.map((u) => ({ password: u.password })),
        handshake: { server: inbound.settings?.dest || 'www.microsoft.com', server_port: 443 },
      };
    case 'wireguard':
      return {
        type: 'wireguard',
        tag: inbound.tag,
        listen,
        listen_port: Number(inbound.port),
        private_key: inbound.settings?.privateKey || '',
        peers: users.map((u) => ({ public_key: inbound.settings?.publicKey || '', allowed_ips: ['10.66.66.2/32'] })),
      };
    case 'shadowsocks':
      return {
        type: 'shadowsocks',
        tag: inbound.tag,
        listen,
        listen_port: Number(inbound.port),
        method: inbound.settings?.method || 'aes-256-gcm',
        password: users[0]?.password || 'tako-fallback',
      };
    default:
      return null;
  }
}

export function buildSingboxConfig() {
  const state = getState();
  const inbounds = state.inbounds.filter((i) => i.enabled && SINGBOX_PROTOCOLS.has(i.protocol));
  return {
    log: { level: 'warn', timestamp: true },
    inbounds: inbounds.map(renderSingboxInbound).filter(Boolean),
    outbounds: [{ type: 'direct', tag: 'direct' }],
    route: { final: 'direct' },
  };
}

function ensureCert() {
  fs.mkdirSync(CONFIG.coreConfDir, { recursive: true });
  const { certificate_path: cert, key_path: key } = certPaths();
  if (fs.existsSync(cert) && fs.existsSync(key)) return;
  return new Promise((resolve) => {
    execFile(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '3650', '-subj', '/CN=tako'],
      (err) => {
        if (err) logWarn(`tls certificate generation skipped: ${err.message}`);
        else logInfo('generated self-signed TLS certificate for native core');
        resolve();
      },
    );
  });
}

function resolveBinary(name) {
  const local = path.join(CONFIG.coreBinDir, name);
  if (fs.existsSync(local)) return local;
  const candidates = [path.join(CONFIG.coreBinDir, `${name}-linux-amd64`), `/usr/local/bin/${name}`, `/usr/bin/${name}`];
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  return null;
}

async function downloadBinary(name) {
  if (!CONFIG.coreAutoDownload) return null;
  const repos = { xray: 'XTLS/Xray-core', 'sing-box': 'SagerNet/sing-box' };
  const repo = repos[name];
  if (!repo) return null;
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { 'user-agent': 'tako-panel', accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`release lookup failed (${res.status})`);
    const release = await res.json();
    const asset = (release.assets || []).find(
      (a) => new RegExp(`linux-${arch}`, 'i').test(a.name) && /\.(zip|tar\.gz)$/i.test(a.name),
    );
    if (!asset) throw new Error('no matching linux asset in latest release');
    fs.mkdirSync(CONFIG.coreBinDir, { recursive: true });
    const archive = path.join(CONFIG.coreBinDir, asset.name);
    const body = Buffer.from(await (await fetch(asset.browser_download_url)).arrayBuffer());
    fs.writeFileSync(archive, body);
    const extract = path.join(CONFIG.coreBinDir, `_extract_${name}`);
    fs.rmSync(extract, { recursive: true, force: true });
    fs.mkdirSync(extract, { recursive: true });
    const args = asset.name.endsWith('.zip') ? ['-o', archive, '-d', extract] : ['-xzf', archive, '-C', extract];
    const unzipBin = asset.name.endsWith('.zip') ? 'unzip' : 'tar';
    await new Promise((resolve, reject) =>
      execFile(unzipBin, args, (err) => (err ? reject(err) : resolve())),
    );
    const found = findFile(extract, name);
    if (!found) throw new Error(`${name} binary not present in archive`);
    const target = path.join(CONFIG.coreBinDir, name);
    fs.copyFileSync(found, target);
    fs.chmodSync(target, 0o755);
    fs.rmSync(extract, { recursive: true, force: true });
    fs.rmSync(archive, { force: true });
    logInfo(`${name} downloaded (${release.tag_name})`);
    return target;
  } catch (err) {
    logWarn(`${name} download failed: ${err.message}`);
    return null;
  }
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findFile(full, name);
      if (nested) return nested;
    } else if (entry.name === name || entry.name.startsWith(name)) {
      return full;
    }
  }
  return null;
}

function spawnCore(name, configPath) {
  const entry = PROCS[name];
  const bin = entry.bin || resolveBinary(name);
  if (!bin) {
    logWarn(`${name} binary not found; inbound configs are generated but not served`);
    return;
  }
  entry.bin = bin;
  entry.configPath = configPath;
  const args = name === 'xray' ? ['run', '-c', configPath] : ['run', '-c', configPath];

  const start = () => {
    if (shuttingDown) return;
    const proc = execFile(bin, args, { maxBuffer: 4 * 1024 * 1024 }, (err) => {
      if (shuttingDown) return;
      entry.lastExit = { at: Date.now(), code: err?.code ?? 0 };
      logWarn(`${name} exited${err ? `: ${err.message.split('\n')[0]}` : ''}`);
      entry.proc = null;
      if (entry.restarts < 10) {
        entry.restarts += 1;
        setTimeout(start, Math.min(30_000, 1000 * 2 ** entry.restarts));
      }
    });
    entry.proc = proc;
    proc.stderr?.on('data', (chunk) => {
      const text = String(chunk).trim();
      if (text) logWarn(`${name}: ${text.slice(0, 400)}`);
    });
    proc.stdout?.on('data', (chunk) => {
      const text = String(chunk).trim();
      if (text) logInfo(`${name}: ${text.slice(0, 400)}`);
    });
    logInfo(`${name} started (pid ${proc.pid})`);
  };
  start();
}

export async function applyCore() {
  if (CONFIG.coreMode !== 'native') return { mode: 'edge', skipped: true };
  getState();
  await ensureCert();
  fs.mkdirSync(CONFIG.coreConfDir, { recursive: true });

  const xrayConfig = buildXrayConfig();
  const singboxConfig = buildSingboxConfig();

  const xrayPath = path.join(CONFIG.coreConfDir, 'xray.json');
  const singboxPath = path.join(CONFIG.coreConfDir, 'singbox.json');
  // Never write a config with zero inbounds: some cores refuse to start.
  if (xrayConfig.inbounds.length) fs.writeFileSync(xrayPath, JSON.stringify(xrayConfig, null, 2));
  else fs.writeFileSync(xrayPath, JSON.stringify({ ...xrayConfig, inbounds: [] }, null, 2));
  fs.writeFileSync(singboxPath, JSON.stringify(singboxConfig, null, 2));

  for (const name of ['xray', 'sing-box']) {
    const entry = PROCS[name];
    if (!entry.bin) entry.bin = resolveBinary(name) || (await downloadBinary(name));
  }

  const restart = (name) => {
    const entry = PROCS[name];
    if (entry.proc) {
      entry.proc.kill('SIGTERM');
      entry.proc = null;
    }
    entry.restarts = 0;
  };

  if (xrayConfig.inbounds.length) {
    restart('xray');
    spawnCore('xray', xrayPath);
  }
  if (singboxConfig.inbounds.length) {
    restart('sing-box');
    spawnCore('sing-box', singboxPath);
  }

  saveNow();
  return { mode: 'native', xray: xrayConfig.inbounds.length, singbox: singboxConfig.inbounds.length };
}

/** Debounced apply, called after any change that affects generated config. */
export function scheduleApply() {
  if (CONFIG.coreMode !== 'native') return;
  if (applyTimer) clearTimeout(applyTimer);
  applyTimer = setTimeout(() => {
    applyTimer = null;
    applyCore().catch((err) => logError(`core apply failed: ${err.message}`));
  }, 1500);
}

export function coreStatus() {
  const out = { mode: CONFIG.coreMode, binaries: {}, processes: {} };
  for (const name of ['xray', 'sing-box']) {
    const entry = PROCS[name];
    const bin = entry.bin || resolveBinary(name);
    out.binaries[name] = { path: bin, found: Boolean(bin) };
    out.processes[name] = {
      running: Boolean(entry.proc),
      pid: entry.proc?.pid || null,
      restarts: entry.restarts,
      lastExit: entry.lastExit,
      config: entry.configPath,
    };
  }
  return out;
}

export function stopCores() {
  shuttingDown = true;
  for (const name of Object.keys(PROCS)) {
    const entry = PROCS[name];
    if (entry.proc) {
      entry.proc.kill('SIGTERM');
      entry.proc = null;
    }
  }
}

export function coreProtocols(protocol) {
  const info = protocolInfo(protocol);
  return info?.core || null;
}
