// Shared HTTP and text helpers for the web3.career handlers.
// Node 22 built-ins only; no npm dependencies. Every fetch is pinned to the
// public origin, so callers cannot turn these handlers into an SSRF proxy.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';

export const ORIGIN = 'https://web3.career';
const UA = 'OpenoidWeb3Career/0.1 (+https://openoid.eduardoneville.com)';
const MAX_BYTES = 3_000_000;
const TTL_MS = 5 * 60_000;
const CACHE_MAX = 64;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class ToolError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

const bad = (msg, details) => new ToolError('invalid_input', msg, details);

// ---------------------------------------------------------------- URL guard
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

// ---------------------------------------------------------------- address guard
function parseIPv4(s) {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  const bytes = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    bytes.push(n);
  }
  return bytes;
}

function parseIPv6(s) {
  let text = s.split('%')[0].toLowerCase();
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let groups;
  if (halves.length === 1) {
    if (head.length !== 8) return null;
    groups = head;
  } else {
    const zeros = 8 - head.length - rest.length;
    if (zeros < 1) return null;
    groups = [...head, ...Array(zeros).fill('0'), ...rest];
  }
  if (groups.length !== 8) return null;
  const bytes = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = parseInt(g, 16);
    bytes.push((n >> 8) & 255, n & 255);
  }
  return bytes;
}

function isForbiddenIPv4(bytes) {
  const [a, b, c] = bytes;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local + cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24
  if (a === 192 && b === 168) return true; // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // multicast 224.0.0.0/4 and reserved 240.0.0.0/4 (incl. broadcast)
  return false;
}

function isForbiddenIPv6(bytes) {
  const zeroPrefix = (n) => bytes.slice(0, n).every((x) => x === 0);
  if (zeroPrefix(10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isForbiddenIPv4(bytes.slice(12)); // IPv4-mapped ::ffff:a.b.c.d, dotted or hex form
  }
  if (zeroPrefix(12)) return true; // ::/128 unspecified, ::1/128 loopback, ::/96 IPv4-compatible
  const [b0, b1, b2, b3] = bytes;
  if ((b0 & 0xfe) === 0xfc) return true; // fc00::/7 ULA, includes fd00:ec2::254 metadata
  if (b0 === 0xfe && (b1 & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (b0 === 0xfe && (b1 & 0xc0) === 0xc0) return true; // fec0::/10 site-local
  if (b0 === 0xff) return true; // ff00::/8 multicast
  if (b0 === 0x01 && b1 === 0x00 && b2 === 0 && b3 === 0 && bytes.slice(4, 8).every((x) => x === 0)) return true; // 100::/64 discard
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) return true; // 2001::/32 Teredo
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x00 && b3 === 0x02) return true; // 2001:2::/48 benchmarking
  if (b0 === 0x20 && b1 === 0x01 && b2 === 0x0d && b3 === 0xb8) return true; // 2001:db8::/32 documentation
  return false;
}

function isForbiddenAddress(raw) {
  let s = String(raw ?? '').trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const kind = net.isIP(s);
  if (kind === 4) {
    const bytes = parseIPv4(s);
    return !bytes || isForbiddenIPv4(bytes);
  }
  if (kind === 6) {
    const bytes = parseIPv6(s);
    return !bytes || isForbiddenIPv6(bytes);
  }
  return true; // unparseable addresses are never dialled
}

function pinnedLookup(address, family) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    if (typeof callback !== 'function') return;
    if (options && options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

// Resolve the allowlisted hostname once per hop, validate every returned address,
// and return the single public address the connection must use.
async function resolveAllowedHost(hostname, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new ToolError('timeout', 'web3.career request timed out');
  let timer;
  let result;
  try {
    result = await Promise.race([
      Promise.resolve().then(() => dns.lookup(hostname, { all: true })),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ToolError('timeout', 'web3.career request timed out')), remaining);
      }),
    ]);
  } catch (err) {
    if (err instanceof ToolError) throw err;
    throw new ToolError('fetch_failure', `DNS lookup failed: ${err?.code ?? err?.message ?? err}`);
  } finally {
    clearTimeout(timer);
  }
  const entries = Array.isArray(result) ? result : [result];
  if (!entries.length) throw new ToolError('fetch_failure', 'DNS lookup returned no addresses');
  for (const entry of entries) {
    const address = typeof entry === 'string' ? entry : entry?.address;
    if (!address || isForbiddenAddress(address)) {
      throw new ToolError('upstream_forbidden', 'web3.career resolved to a non-public address');
    }
  }
  const first = entries[0];
  const address = typeof first === 'string' ? first : first.address;
  return { address, family: net.isIP(address) };
}

// ---------------------------------------------------------------- fetch
export async function fetchDoc(rawUrl, { timeoutMs = 20_000, maxBytes = MAX_BYTES } = {}) {
  const initial = assertCareerUrl(rawUrl);
  const started = Date.now();
  const deadline = started + timeoutMs;
  let current = initial;
  let redirects = 0;
  for (;;) {
    const pinned = await resolveAllowedHost(current.hostname, deadline);
    const res = await requestHop(current, { ...pinned, deadline, maxBytes });
    const location = getHeader(res.headers, 'location');
    if (REDIRECT_STATUSES.has(res.status) && typeof location === 'string' && location.trim() !== '') {
      if (redirects >= MAX_REDIRECTS) {
        throw new ToolError('upstream_error', `web3.career redirected more than ${MAX_REDIRECTS} times`);
      }
      redirects += 1;
      current = redirectTarget(current, location.trim());
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      const head = res.text.replace(/\s+/g, ' ').trim().slice(0, 200);
      const code = res.status === 404 ? 'not_found'
        : res.status === 429 ? 'rate_limited'
        : res.status === 401 || res.status === 403 ? 'upstream_forbidden'
        : 'upstream_error';
      throw new ToolError(code, `web3.career responded ${res.status}${head ? `: ${head}` : ''}`, { status: res.status, body: head });
    }
    return {
      finalUrl: current.href,
      status: res.status,
      text: res.text,
      bytes: res.bytes,
      truncated: res.truncated,
      elapsedMs: Date.now() - started,
    };
  }
}

function getHeader(headers, name) {
  if (!headers) return undefined;
  const wanted = String(name).toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) {
      const value = headers[key];
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return undefined;
}

function redirectTarget(base, location) {
  try {
    return assertCareerUrl(new URL(location, base).href);
  } catch (err) {
    throw new ToolError('upstream_forbidden', `web3.career redirected outside the allowed host: ${err?.message ?? err}`);
  }
}

function requestHop(url, { address, family, deadline, maxBytes }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let req = null;
    let response = null;
    let bodyRead = null;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimer();
      const toolErr = err instanceof ToolError
        ? err
        : new ToolError('fetch_failure', `${err?.name ?? 'Error'}: ${err?.message ?? err}`);
      try { bodyRead?.abort(); } catch {}
      try { req?.destroy(); } catch {}
      try { response?.destroy?.(); } catch {}
      reject(toolErr);
    };
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      clearTimer();
      resolve(value);
    };

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      fail(new ToolError('timeout', 'web3.career request timed out'));
      return;
    }
    timer = setTimeout(() => fail(new ToolError('timeout', 'web3.career request timed out')), remaining);

    const transport = url.protocol === 'https:' ? https : http;
    const options = {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: {
        host: url.host,
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml',
        'accept-encoding': 'gzip, deflate, br',
      },
      lookup: pinnedLookup(address, family),
      agent: false,
    };
    if (url.protocol === 'https:') options.servername = url.hostname;

    try {
      req = transport.request(options, (res) => {
        response = res;
        if (settled) {
          try { res.destroy?.(); } catch {}
          return;
        }
        bodyRead = startBodyRead(res, maxBytes);
        bodyRead.promise.then((body) => {
          succeed({
            status: res.statusCode ?? 0,
            headers: res.headers ?? {},
            text: body.text,
            bytes: body.bytes,
            truncated: body.truncated,
          });
        }, fail);
      });
      req.on('error', (err) => fail(err));
      req.end();
    } catch (err) {
      fail(err);
    }
  });
}

// Read the response as it arrives, decoding gzip/deflate/br and stopping once
// the decompressed body passes maxBytes, so huge bodies are never buffered.
function startBodyRead(res, maxBytes) {
  const decoders = [];
  let stream = res;
  let settled = false;
  let resolveFn;
  let rejectFn;
  const promise = new Promise((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  const destroyStreams = () => {
    for (const decoder of decoders) {
      try { decoder.destroy(); } catch {}
    }
    try { res.destroy?.(); } catch {}
  };
  const fail = (err) => {
    if (settled) return;
    settled = true;
    const toolErr = err instanceof ToolError
      ? err
      : new ToolError('fetch_failure', `${err?.name ?? 'Error'}: ${err?.message ?? err}`);
    rejectFn(toolErr);
    destroyStreams();
  };

  const encHeader = getHeader(res.headers, 'content-encoding');
  const encodings = String(encHeader ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).reverse();
  try {
    for (const enc of encodings) {
      if (enc === 'identity') continue;
      const decoder = enc === 'gzip' || enc === 'x-gzip' ? zlib.createGunzip()
        : enc === 'deflate' ? zlib.createUnzip()
        : enc === 'br' ? zlib.createBrotliDecompress()
        : null;
      if (!decoder) throw new ToolError('fetch_failure', `unsupported content-encoding: ${enc}`);
      decoders.push(decoder);
      stream = stream.pipe(decoder);
    }
  } catch (err) {
    fail(err);
    return { promise, abort: destroyStreams };
  }

  const chunks = [];
  let seen = 0;
  let kept = 0;
  const finish = (truncated) => {
    if (settled) return;
    settled = true;
    resolveFn({ text: Buffer.concat(chunks).toString('utf8'), bytes: kept, truncated });
  };
  const onData = (chunk) => {
    if (settled) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    seen += buf.length;
    if (kept < maxBytes) {
      const take = Math.min(buf.length, maxBytes - kept);
      if (take > 0) {
        chunks.push(buf.subarray(0, take));
        kept += take;
      }
    }
    if (seen > maxBytes) {
      finish(true);
      destroyStreams();
    }
  };
  const onEnd = () => {
    if (settled) return;
    if (res.complete === false) {
      fail(new Error('response aborted before completion'));
      return;
    }
    finish(false);
  };
  const onError = (err) => fail(err);
  for (const s of [res, ...decoders]) s.on('error', onError);
  if (typeof res.on === 'function') res.on('aborted', () => fail(new Error('response aborted')));
  stream.on('data', onData);
  stream.on('end', onEnd);
  return { promise, abort: destroyStreams };
}

// ---------------------------------------------------------------- page cache
const CACHE = new Map();
const INFLIGHT = new Map();

function cacheGet(key) {
  const entry = CACHE.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at >= TTL_MS) {
    CACHE.delete(key);
    return null;
  }
  CACHE.delete(key);
  CACHE.set(key, entry); // refresh recency
  return entry;
}

function cacheSet(key, doc) {
  CACHE.delete(key);
  CACHE.set(key, { at: Date.now(), doc });
  while (CACHE.size > CACHE_MAX) CACHE.delete(CACHE.keys().next().value);
}

// One page of HTML per handler call. Repeats within the TTL cost zero requests,
// concurrent calls for the same URL share one in-flight fetch, and the cache
// stays bounded as a true LRU.
export async function web3Html(pathAndQuery, { timeoutMs = 20_000, maxBytes = MAX_BYTES } = {}) {
  const url = String(pathAndQuery).startsWith('http') ? String(pathAndQuery) : ORIGIN + pathAndQuery;
  const validated = assertCareerUrl(url);
  const key = validated.href;
  const hit = cacheGet(key);
  if (hit) return hit.doc.text;
  let pending = INFLIGHT.get(key);
  if (!pending) {
    pending = fetchDoc(key, { timeoutMs, maxBytes }).then((doc) => {
      cacheSet(key, doc);
      INFLIGHT.delete(key);
      return doc;
    }, (err) => {
      INFLIGHT.delete(key);
      throw err;
    });
    INFLIGHT.set(key, pending);
  }
  const doc = await pending;
  return doc.text;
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
