const MAX_LOGS = 500;
const logs = [];
const listeners = new Set();

export function log(level, message, meta) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    ts: Date.now(),
    level,
    message: String(message),
    meta: meta || null,
  };
  logs.push(entry);
  if (logs.length > MAX_LOGS) logs.shift();
  for (const listener of listeners) {
    try {
      listener(entry);
    } catch {
      /* ignore listener failures */
    }
  }
  if (process.env.NODE_ENV !== 'test') {
    const stamp = new Date(entry.ts).toISOString();
    console.log(`${stamp} [${level}] ${entry.message}`);
  }
  return entry;
}

export const info = (msg, meta) => log('info', msg, meta);
export const warn = (msg, meta) => log('warn', msg, meta);
export const error = (msg, meta) => log('error', msg, meta);

export function recentLogs(limit = 200) {
  return logs.slice(-limit).reverse();
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
