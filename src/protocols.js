import { CONFIG } from './config.js';

/**
 * Protocol registry.
 *
 * `edge` protocols are terminated inside this Node process, so they work on a
 * single-port PaaS host such as Railway where TLS is terminated by the edge and
 * only HTTP(S)/WebSocket reaches the container.
 *
 * Everything else is generated as a config for a native core (xray-core or
 * sing-box) and is only advertised when CORE_MODE=native is running.
 */
export const PROTOCOLS = {
  vless: {
    label: 'VLESS',
    core: 'xray',
    credential: 'uuid',
    transports: ['ws', 'grpc', 'xhttp', 'tcp'],
    securities: ['tls', 'reality', 'none'],
    edge: (transport) => transport === 'ws',
    defaults: { port: 443, transport: 'ws', security: 'tls' },
  },
  trojan: {
    label: 'Trojan',
    core: 'xray',
    credential: 'password',
    transports: ['ws', 'grpc', 'tcp'],
    securities: ['tls', 'none'],
    edge: (transport) => transport === 'ws',
    defaults: { port: 443, transport: 'ws', security: 'tls' },
  },
  vmess: {
    label: 'VMess',
    core: 'xray',
    credential: 'uuid',
    transports: ['ws', 'grpc', 'tcp', 'httpupgrade'],
    securities: ['tls', 'none'],
    edge: () => false,
    defaults: { port: 443, transport: 'ws', security: 'tls' },
  },
  shadowsocks: {
    label: 'Shadowsocks',
    core: 'xray',
    credential: 'password',
    transports: ['tcp'],
    securities: ['none'],
    edge: () => false,
    defaults: { port: 8388, transport: 'tcp', security: 'none' },
  },
  hysteria2: {
    label: 'Hysteria2',
    core: 'sing-box',
    credential: 'password',
    transports: ['quic'],
    securities: ['tls'],
    edge: () => false,
    defaults: { port: 8443, transport: 'quic', security: 'tls' },
  },
  tuic: {
    label: 'TUIC',
    core: 'sing-box',
    credential: 'uuid',
    transports: ['quic'],
    securities: ['tls'],
    edge: () => false,
    defaults: { port: 8444, transport: 'quic', security: 'tls' },
  },
  anytls: {
    label: 'AnyTLS',
    core: 'sing-box',
    credential: 'password',
    transports: ['tcp'],
    securities: ['tls'],
    edge: () => false,
    defaults: { port: 8445, transport: 'tcp', security: 'tls' },
  },
  shadowtls: {
    label: 'ShadowTLS',
    core: 'sing-box',
    credential: 'password',
    transports: ['tcp'],
    securities: ['tls'],
    edge: () => false,
    defaults: { port: 8446, transport: 'tcp', security: 'tls' },
  },
  wireguard: {
    label: 'WireGuard',
    core: 'sing-box',
    credential: 'keypair',
    transports: ['udp'],
    securities: ['none'],
    edge: () => false,
    defaults: { port: 51820, transport: 'udp', security: 'none' },
  },
  socks: {
    label: 'SOCKS5',
    core: 'xray',
    credential: 'password',
    transports: ['tcp'],
    securities: ['none'],
    edge: () => false,
    defaults: { port: 1080, transport: 'tcp', security: 'none' },
  },
  http: {
    label: 'HTTP Proxy',
    core: 'xray',
    credential: 'password',
    transports: ['tcp'],
    securities: ['none'],
    edge: () => false,
    defaults: { port: 8080, transport: 'tcp', security: 'none' },
  },
  mtproto: {
    label: 'MTProto (Telegram)',
    core: 'mtg',
    credential: 'secret',
    transports: ['tcp'],
    securities: ['tls'],
    edge: () => false,
    defaults: { port: 3128, transport: 'tcp', security: 'tls' },
  },
};

export const PROTOCOL_KEYS = Object.keys(PROTOCOLS);

export function protocolInfo(protocol) {
  return PROTOCOLS[protocol] || null;
}

/** Can the current runtime terminate this inbound itself? */
export function runsInEdge(inbound) {
  const info = protocolInfo(inbound?.protocol);
  if (!info) return false;
  return Boolean(info.edge(inbound.transport));
}

/**
 * Whether a config for this inbound should be advertised to clients.
 * Nothing that cannot actually accept a connection is ever handed out.
 */
export function inboundAvailable(inbound) {
  if (!inbound || inbound.enabled === false) return false;
  if (runsInEdge(inbound)) return true;
  return CONFIG.coreMode === 'native';
}

export const CORE_MODES = {
  edge: 'edge (in-process WebSocket tunnels only)',
  native: 'native (xray-core + sing-box child processes)',
};
