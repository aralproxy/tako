import path from 'node:path';

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
}

function normalizeBase(value) {
  if (!value) return '';
  let base = String(value).trim();
  if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
  return base.replace(/\/+$/, '');
}

const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN
  ? normalizeBase(process.env.RAILWAY_PUBLIC_DOMAIN)
  : '';

export const CONFIG = {
  port: Number(process.env.PORT || 8080),
  dataDir: path.resolve(process.env.DATA_DIR || './data'),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  panelName: process.env.PANEL_NAME || 'Tako',
  publicBase: normalizeBase(process.env.PUBLIC_BASE_URL) || railwayDomain,
  sessionHours: Number(process.env.SESSION_HOURS || 48),
  coreMode: String(process.env.CORE_MODE || 'edge').toLowerCase() === 'native' ? 'native' : 'edge',
  coreBinDir: path.resolve(process.env.CORE_BIN_DIR || './core-bin'),
  coreConfDir: path.resolve(process.env.CORE_CONF_DIR || path.join(process.env.DATA_DIR || './data', 'core')),
  coreAutoDownload: bool(process.env.CORE_AUTO_DOWNLOAD, true),
  version: '0.1.0',
};

export const isEdge = () => CONFIG.coreMode === 'edge';

/** Resolve the host/protocol used in generated links. */
export function publicOrigin(req) {
  if (CONFIG.publicBase) {
    try {
      const url = new URL(CONFIG.publicBase);
      return { origin: CONFIG.publicBase, host: url.hostname, https: url.protocol === 'https:' };
    } catch {
      /* fall through */
    }
  }
  const forwarded = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwarded || (req?.secure ? 'https' : 'http');
  const hostHeader = req?.headers?.['x-forwarded-host'] || req?.headers?.host || 'localhost';
  const host = String(hostHeader).split(':')[0];
  return { origin: `${proto}://${hostHeader}`, host, https: proto === 'https' };
}
