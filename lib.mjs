// Shared HTTP and text helpers for the web3.career handlers.
// Node 22 built-ins only; no npm dependencies. Every fetch is pinned to the
// public origin, so callers cannot turn these handlers into an SSRF proxy.
export const ORIGIN = 'https://web3.career';
const UA = 'OpenoidWeb3Career/0.1 (+https://openoid.eduardoneville.com)';
const MAX_BYTES = 3_000_000;
const TTL_MS = 5 * 60_000;

export class ToolError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const bad = (msg, details) => new ToolError('invalid_input', msg, details);

// ---------------------------------------------------------------- fetch
export function assertCareerUrl(raw) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    throw bad('url must be an absolute http(s) URL on web3.career');
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad('only http and https are allowed');
  if (host !== 'web3.career' && host !== 'www.web3.career') throw bad('url must point at web3.career');
  if (u.username || u.password) throw bad('credentials in the URL are not allowed');
  return u;
}

const CACHE = new Map();

// One page of HTML per handler call. Repeats within the TTL cost zero requests,
// which keeps the smoke test and catalog traffic polite to a public origin.
export async function web3Html(pathAndQuery, { timeoutMs = 20_000, maxBytes = MAX_BYTES } = {}) {
  const url = String(pathAndQuery).startsWith('http') ? String(pathAndQuery) : ORIGIN + pathAndQuery;
  const hit = CACHE.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.text;
  const doc = await fetchDoc(url, { timeoutMs, maxBytes });
  CACHE.set(url, { at: Date.now(), text: doc.text });
  if (CACHE.size > 64) CACHE.delete(CACHE.keys().next().value);
  return doc.text;
}

export async function fetchDoc(rawUrl, { timeoutMs = 20_000, maxBytes = MAX_BYTES } = {}) {
  const url = assertCareerUrl(rawUrl);
  const started = Date.now();
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((err) => {
    throw new ToolError('fetch_failure', `${err.name}: ${err.message}`);
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const truncated = buf.length > maxBytes;
  const text = buf.subarray(0, maxBytes).toString('utf8');
  if (res.status >= 400) {
    const head = text.replace(/\s+/g, ' ').trim().slice(0, 200);
    const code = res.status === 404 ? 'not_found'
      : res.status === 429 ? 'rate_limited'
      : res.status === 401 || res.status === 403 ? 'upstream_forbidden'
      : 'upstream_error';
    throw new ToolError(code, `web3.career responded ${res.status}${head ? `: ${head}` : ''}`, { status: res.status, body: head });
  }
  return { finalUrl: res.url || url.href, status: res.status, text, bytes: buf.length, truncated, elapsedMs: Date.now() - started };
}

// ---------------------------------------------------------------- text
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '-', ndash: '-', hellip: '...', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"' };

const safeChar = (code) => { try { return String.fromCodePoint(code); } catch { return ''; } };

export function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

// Collapse an HTML fragment to one line of readable text.
export function textOf(html) {
  return decodeEntities(String(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function htmlToText(html) {
  return decodeEntities(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|section|article|li|tr|h[1-6]|header|footer|nav|blockquote|pre)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export const first = (html, re) => {
  const m = String(html).match(re);
  return m ? m[1] : null;
};

export const attr = (html, name) => first(html, new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'));

export function pageOf(v, max = 500) {
  const n = Number(v ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > max) throw bad(`page must be an integer between 1 and ${max}`);
  return n;
}

// "backend", "Backend", "/backend-jobs" -> "backend"; keeps compound tags such as dev+entry-level.
export function tagSlug(tag) {
  const s = String(tag ?? '').trim().toLowerCase().replace(/^\/+|\/+$/g, '').replace(/-jobs$/, '');
  if (!/^[a-z0-9][a-z0-9+._-]{0,80}$/.test(s)) throw bad('tag must be a single web3.career tag slug, e.g. backend');
  return s;
}

// ---------------------------------------------------------------- money
const CURRENCY = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' };

// "$44k - $56k" -> { raw, currency: 'USD', min: 44000, max: 56000, period: 'year' }
// Values stay in whole currency units, never strings or guesses.
export function parseMoney(raw) {
  if (raw == null) return null;
  const s = String(raw).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const currency = Object.entries(CURRENCY).find(([sym]) => s.includes(sym))?.[1] ?? null;
  const values = [];
  for (const m of s.matchAll(/([€$£¥])?\s*(\d[\d,]*(?:\.\d+)?)\s*([kK])?/g)) {
    const digits = m[2];
    if (!digits) continue;
    let n = Number(digits.replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    if (m[3]) n *= 1000;
    values.push(Math.round(n));
  }
  if (!values.length) return null;
  const period = /hour|\bhr\b/i.test(s) ? 'hour'
    : /month|\bmo\b/i.test(s) ? 'month'
    : 'year';
  return {
    raw: s,
    currency,
    min: values[0],
    max: values.length > 1 ? values[values.length - 1] : values[0],
    period,
  };
}
