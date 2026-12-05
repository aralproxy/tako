import { protocolInfo, inboundAvailable, runsInEdge } from './protocols.js';

/**
 * Link builders for every supported protocol, plus subscription encoders
 * (plain / base64 / Clash.Meta / sing-box / Xray JSON).
 */

function qs(params) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
}

function hostFor(inbound, ctx) {
  return inbound.host || inbound.settings?.sni || ctx.host;
}

function transportParams(inbound, ctx, extra = {}) {
  const host = hostFor(inbound, ctx);
  const info = protocolInfo(inbound.protocol);
  const tls = inbound.security === 'tls' || inbound.security === 'reality';
  const params = {
    security: inbound.security === 'none' ? 'none' : inbound.security,
    type: inbound.transport,
    ...extra,
  };
  if (tls) {
    params.sni = inbound.settings?.sni || host;
    params.fp = inbound.settings?.fingerprint || 'chrome';
    if (inbound.settings?.alpn) params.alpn = inbound.settings.alpn;
  }
  if (inbound.security === 'reality') {
    params.pbk = inbound.settings?.publicKey || '';
    params.sid = String(inbound.settings?.shortIds || '').split(',')[0];
    params.spx = '/';
  }
  if (inbound.transport === 'ws' || inbound.transport === 'httpupgrade') {
    params.path = inbound.path || '/';
    params.host = host;
  }
  if (inbound.transport === 'grpc') {
    params.serviceName = inbound.settings?.serviceName || 'grpc';
    params.mode = 'gun';
  }
  if (inbound.transport === 'xhttp') {
    params.path = inbound.path || '/';
    params.host = host;
    params.mode = inbound.settings?.xhttpMode || 'auto';
  }
  if (info?.core === 'sing-box' && inbound.transport === 'quic') {
    params.insecure = '0';
  }
  return qs(params);
}

export function buildLink(inbound, user, ctx) {
  const host = hostFor(inbound, ctx);
  const port = Number(inbound.port || 443);
  const tag = user?.name ? `${ctx.panelName}-${user.name}` : inbound.tag;
  const name = `${tag} ${inbound.tag}`;
  const info = protocolInfo(inbound.protocol);
  if (!info) return null;

  switch (inbound.protocol) {
    case 'vless':
      return `vless://${user.uuid}@${host}:${port}?${transportParams(inbound, ctx, { encryption: 'none' })}#${encodeURIComponent(name)}`;
    case 'trojan':
      return `trojan://${encodeURIComponent(user.password)}@${host}:${port}?${transportParams(inbound, ctx)}#${encodeURIComponent(name)}`;
    case 'vmess': {
      const payload = {
        v: '2',
        ps: name,
        add: host,
        port: String(port),
        id: user.uuid,
        aid: '0',
        scy: 'auto',
        net: inbound.transport,
        type: 'none',
        host,
        path: inbound.path || '/',
        tls: inbound.security === 'tls' ? 'tls' : '',
        sni: inbound.settings?.sni || host,
        alpn: inbound.settings?.alpn || '',
        fp: inbound.settings?.fingerprint || 'chrome',
      };
      return `vmess://${Buffer.from(JSON.stringify(payload)).toString('base64')}`;
    }
    case 'shadowsocks': {
      const userinfo = Buffer.from(`${inbound.settings?.method || 'aes-256-gcm'}:${user.password}`).toString('base64url');
      return `ss://${userinfo}@${host}:${port}#${encodeURIComponent(name)}`;
    }
    case 'hysteria2':
      return `hysteria2://${encodeURIComponent(user.password)}@${host}:${port}?sni=${encodeURIComponent(inbound.settings?.sni || host)}&insecure=0#${encodeURIComponent(name)}`;
    case 'tuic':
      return `tuic://${user.uuid}:${user.password}@${host}:${port}?sni=${encodeURIComponent(inbound.settings?.sni || host)}&alpn=h3&congestion_control=${inbound.settings?.congestionControl || 'bbr'}#${encodeURIComponent(name)}`;
    case 'anytls':
      return `anytls://${user.password}@${host}:${port}?sni=${encodeURIComponent(inbound.settings?.sni || host)}&insecure=0#${encodeURIComponent(name)}`;
    case 'shadowtls':
      return `shadowtls://${user.password}@${host}:${port}?sni=${encodeURIComponent(inbound.settings?.sni || host)}&version=3#${encodeURIComponent(name)}`;
    case 'wireguard': {
      const params = qs({
        publickey: inbound.settings?.publicKey || '',
        address: inbound.settings?.clientAddress || '10.66.66.2/32',
        mtu: inbound.settings?.mtu || 1420,
        reserved: inbound.settings?.reserved || '',
      });
      return `wireguard://${encodeURIComponent(user.password)}@${host}:${port}?${params}#${encodeURIComponent(name)}`;
    }
    case 'socks':
      return `socks://${Buffer.from(`${user.name}:${user.password}`).toString('base64url')}@${host}:${port}#${encodeURIComponent(name)}`;
    case 'http':
      return `http://${encodeURIComponent(user.name)}:${encodeURIComponent(user.password)}@${host}:${port}#${encodeURIComponent(name)}`;
    case 'mtproto':
      return `tg://proxy?server=${host}&port=${port}&secret=${inbound.settings?.secret || ''}`;
    default:
      return null;
  }
}

/** All configs a user can use right now (only working ones are returned). */
export function userLinks(user, inbounds, ctx) {
  const out = [];
  for (const inbound of inbounds) {
    if (!inboundAvailable(inbound)) continue;
    const link = buildLink(inbound, user, ctx);
    if (!link) continue;
    out.push({
      inboundId: inbound.id,
      tag: inbound.tag,
      protocol: inbound.protocol,
      transport: inbound.transport,
      security: inbound.security,
      edge: runsInEdge(inbound),
      link,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Subscription encoders                                               */
/* ------------------------------------------------------------------ */

const plainText = (links) => links.map((l) => l.link).join('\n') + (links.length ? '\n' : '');

export function encodeBase64(links) {
  return Buffer.from(plainText(links), 'utf8').toString('base64');
}

const yaml = (value) => JSON.stringify(value);

function clashProxy(entry, inbound, user, ctx) {
  const server = hostFor(inbound, ctx);
  const base = { name: entry.tag, server, port: Number(inbound.port || 443), udp: true };
  const tls = inbound.security === 'tls' || inbound.security === 'reality';
  switch (inbound.protocol) {
    case 'vless':
      return {
        ...base,
        type: 'vless',
        uuid: user.uuid,
        tls,
        servername: inbound.settings?.sni || server,
        flow: '',
        network: inbound.transport,
        'client-fingerprint': inbound.settings?.fingerprint || 'chrome',
        ...(inbound.transport === 'ws'
          ? { 'ws-opts': { path: inbound.path || '/', headers: { Host: server } } }
          : {}),
        ...(inbound.transport === 'grpc' ? { 'grpc-opts': { 'grpc-service-name': inbound.settings?.serviceName || 'grpc' } } : {}),
      };
    case 'trojan':
      return {
        ...base,
        type: 'trojan',
        password: user.password,
        sni: inbound.settings?.sni || server,
        network: inbound.transport,
        'skip-cert-verify': false,
        ...(inbound.transport === 'ws'
          ? { 'ws-opts': { path: inbound.path || '/', headers: { Host: server } } }
          : {}),
      };
    case 'vmess':
      return {
        ...base,
        type: 'vmess',
        uuid: user.uuid,
        alterId: 0,
        cipher: 'auto',
        tls,
        servername: inbound.settings?.sni || server,
        network: inbound.transport,
        'ws-opts': { path: inbound.path || '/', headers: { Host: server } },
      };
    case 'shadowsocks':
      return { ...base, type: 'ss', cipher: inbound.settings?.method || 'aes-256-gcm', password: user.password };
    case 'hysteria2':
      return {
        ...base,
        type: 'hysteria2',
        password: user.password,
        sni: inbound.settings?.sni || server,
        'skip-cert-verify': false,
      };
    case 'tuic':
      return {
        ...base,
        type: 'tuic',
        uuid: user.uuid,
        password: user.password,
        sni: inbound.settings?.sni || server,
        'congestion-controller': inbound.settings?.congestionControl || 'bbr',
        'udp-relay-mode': 'native',
        alpn: ['h3'],
      };
    case 'anytls':
      return { ...base, type: 'anytls', password: user.password, sni: inbound.settings?.sni || server };
    case 'socks':
      return { ...base, type: 'socks5', username: user.name, password: user.password };
    case 'http':
      return { ...base, type: 'http', username: user.name, password: user.password };
    default:
      return null;
  }
}

export function encodeClash(links, user, ctx, inbounds) {
  const proxies = [];
  for (const entry of links) {
    const inbound = inbounds.find((i) => i.id === entry.inboundId);
    if (!inbound) continue;
    const proxy = clashProxy(entry, inbound, user, ctx);
    if (proxy) proxies.push(proxy);
  }
  const names = proxies.map((p) => p.name);
  const lines = [];
  lines.push('# Tako subscription (Clash.Meta / Mihomo)');
  lines.push('mixed-port: 7890');
  lines.push('allow-lan: false');
  lines.push('mode: rule');
  lines.push('log-level: info');
  lines.push('proxies:');
  if (!proxies.length) lines.push('  []');
  for (const proxy of proxies) {
    const entries = Object.entries(proxy).map(([k, v], idx) => {
      const value = typeof v === 'object' && v !== null ? yaml(v) : typeof v === 'string' ? yaml(v) : String(v);
      return `${idx === 0 ? '  - ' : '    '}${k}: ${value}`;
    });
    lines.push(entries.join('\n'));
  }
  lines.push('proxy-groups:');
  lines.push('  - name: PROXY');
  lines.push('    type: select');
  lines.push(`    proxies: [${['DIRECT', ...names].map((n) => yaml(n)).join(', ')}]`);
  lines.push('rules:');
  lines.push('  - MATCH,PROXY');
  return lines.join('\n') + '\n';
}

function singboxOutbound(entry, inbound, user, ctx) {
  const server = hostFor(inbound, ctx);
  const tls = { enabled: true, server_name: inbound.settings?.sni || server };
  switch (inbound.protocol) {
    case 'vless':
      return {
        type: 'vless',
        tag: entry.tag,
        server,
        server_port: Number(inbound.port || 443),
        uuid: user.uuid,
        ...(inbound.security !== 'none' ? { tls } : {}),
        ...(inbound.transport === 'ws'
          ? { transport: { type: 'ws', path: inbound.path || '/', headers: { Host: server } } }
          : {}),
      };
    case 'trojan':
      return {
        type: 'trojan',
        tag: entry.tag,
        server,
        server_port: Number(inbound.port || 443),
        password: user.password,
        tls,
        ...(inbound.transport === 'ws' ? { transport: { type: 'ws', path: inbound.path || '/', headers: { Host: server } } } : {}),
      };
    case 'vmess':
      return {
        type: 'vmess',
        tag: entry.tag,
        server,
        server_port: Number(inbound.port || 443),
        uuid: user.uuid,
        security: 'auto',
        tls,
        transport: { type: 'ws', path: inbound.path || '/', headers: { Host: server } },
      };
    case 'shadowsocks':
      return {
        type: 'shadowsocks',
        tag: entry.tag,
        server,
        server_port: Number(inbound.port || 443),
        method: inbound.settings?.method || 'aes-256-gcm',
        password: user.password,
      };
    case 'hysteria2':
      return {
        type: 'hysteria2',
        tag: entry.tag,
        server,
        server_port: Number(inbound.port || 443),
        password: user.password,
        tls,
      };
    case 'tuic':
      return {
        type: 'tuic',
        tag: entry.tag,
        server,
        server_port: Number(inbound.port || 443),
        uuid: user.uuid,
        password: user.password,
        congestion_control: inbound.settings?.congestionControl || 'bbr',
        tls,
      };
    case 'anytls':
      return { type: 'anytls', tag: entry.tag, server, server_port: Number(inbound.port || 443), password: user.password, tls };
    case 'wireguard':
      return {
        type: 'wireguard',
        tag: entry.tag,
        server,
        server_port: Number(inbound.port || 443),
        local_address: [inbound.settings?.clientAddress || '10.66.66.2/32'],
        private_key: user.password,
        peer_public_key: inbound.settings?.publicKey || '',
        mtu: Number(inbound.settings?.mtu || 1420),
      };
    default:
      return null;
  }
}

export function encodeSingbox(links, user, ctx, inbounds) {
  const outbounds = [];
  for (const entry of links) {
    const inbound = inbounds.find((i) => i.id === entry.inboundId);
    if (!inbound) continue;
    const outbound = singboxOutbound(entry, inbound, user, ctx);
    if (outbound) outbounds.push(outbound);
  }
  outbounds.push({ type: 'selector', tag: 'proxy', outbounds: outbounds.map((o) => o.tag), default: outbounds[0]?.tag });
  outbounds.push({ type: 'direct', tag: 'direct' });
  return JSON.stringify({ log: { level: 'info' }, outbounds, route: { final: 'proxy' } }, null, 2);
}

function xrayOutbound(entry, inbound, user, ctx) {
  const server = hostFor(inbound, ctx);
  const port = Number(inbound.port || 443);
  const stream = { network: inbound.transport };
  if (inbound.security === 'tls') {
    stream.security = 'tls';
    stream.tlsSettings = { serverName: inbound.settings?.sni || server, alpn: ['h2', 'http/1.1'], fingerprint: 'chrome' };
  } else if (inbound.security === 'reality') {
    stream.security = 'reality';
    stream.realitySettings = {
      serverName: inbound.settings?.sni || server,
      publicKey: inbound.settings?.publicKey || '',
      shortId: String(inbound.settings?.shortIds || '').split(',')[0],
      fingerprint: inbound.settings?.fingerprint || 'chrome',
      spiderX: '/',
    };
  }
  if (inbound.transport === 'ws') {
    stream.wsSettings = { path: inbound.path || '/', headers: { Host: server } };
  } else if (inbound.transport === 'grpc') {
    stream.grpcSettings = { serviceName: inbound.settings?.serviceName || 'grpc', multiMode: false };
  } else if (inbound.transport === 'xhttp') {
    stream.xhttpSettings = { path: inbound.path || '/', host: server, mode: 'auto' };
  }

  const settings = {};
  if (inbound.protocol === 'vless' || inbound.protocol === 'vmess') {
    settings.vnext = [{ address: server, port, users: [{ id: user.uuid, encryption: 'none', security: 'auto' }] }];
  } else if (inbound.protocol === 'trojan') {
    settings.servers = [{ address: server, port, password: user.password }];
  } else if (inbound.protocol === 'shadowsocks') {
    settings.servers = [{ address: server, port, method: inbound.settings?.method || 'aes-256-gcm', password: user.password }];
  } else if (inbound.protocol === 'socks') {
    settings.servers = [{ address: server, port, users: [{ user: user.name, pass: user.password }] }];
  } else if (inbound.protocol === 'http') {
    settings.servers = [{ address: server, port, users: [{ user: user.name, pass: user.password }] }];
  } else {
    return null;
  }
  return { tag: entry.tag, protocol: inbound.protocol, settings, streamSettings: stream };
}

export function encodeXray(links, user, ctx, inbounds) {
  const outbounds = [];
  for (const entry of links) {
    const inbound = inbounds.find((i) => i.id === entry.inboundId);
    if (!inbound) continue;
    const outbound = xrayOutbound(entry, inbound, user, ctx);
    if (outbound) outbounds.push(outbound);
  }
  return JSON.stringify(
    {
      log: { loglevel: 'warning' },
      outbounds: [...outbounds, { protocol: 'freedom', tag: 'direct' }],
    },
    null,
    2,
  );
}

export const SUB_FORMATS = {
  base64: { label: 'Base64 (v2rayNG / Streisand / NekoBox)', mime: 'text/plain; charset=utf-8' },
  clash: { label: 'Clash.Meta / Mihomo YAML', mime: 'text/yaml; charset=utf-8' },
  singbox: { label: 'sing-box JSON', mime: 'application/json; charset=utf-8' },
  xray: { label: 'Xray JSON', mime: 'application/json; charset=utf-8' },
};

export function encodeSubscription(format, links, user, ctx, inbounds) {
  switch (format) {
    case 'clash':
      return encodeClash(links, user, ctx, inbounds);
    case 'singbox':
      return encodeSingbox(links, user, ctx, inbounds);
    case 'xray':
      return encodeXray(links, user, ctx, inbounds);
    default:
      return encodeBase64(links);
  }
}
