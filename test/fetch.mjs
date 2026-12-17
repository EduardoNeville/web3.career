// Offline tests for the hardened fetch layer: DNS pinning and SSRF address
// rejection, redirect re-validation, streaming cap and decompression, the total
// timeout budget, non-2xx mapping and the LRU/single-flight page cache.
// No live network: dns.lookup and http/https.request are stubbed below.
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { ORIGIN, ToolError, assertCareerUrl, fetchDoc, web3Html } from '../lib.mjs';

const realLookup = dns.lookup;
const realHttpRequest = http.request;
const realHttpsRequest = https.request;
const realDateNow = Date.now;

let dnsCalls = [];
let requestCalls = [];
let pendingTimers = new Set();
const defaultDns = async () => [{ address: '104.21.12.34', family: 4 }];
const defaultRoute = () => ({ status: 200, headers: {}, body: '<html>ok</html>' });
let dnsHandler = defaultDns;
let route = defaultRoute;

const fresh = () => {
  dnsCalls = [];
  requestCalls = [];
  dnsHandler = defaultDns;
  route = defaultRoute;
};
const resetStats = () => {
  dnsCalls = [];
  requestCalls = [];
};

const later = (fn, ms) => {
  const timer = setTimeout(() => {
    pendingTimers.delete(timer);
    fn();
  }, ms);
  pendingTimers.add(timer);
  return timer;
};
const cancel = (timer) => {
  if (!timer) return;
  clearTimeout(timer);
  pendingTimers.delete(timer);
};

function makeResponse(spec) {
  let res;
  if (spec.stream) {
    res = spec.stream;
  } else {
    const buf = Buffer.isBuffer(spec.body) ? spec.body : Buffer.from(String(spec.body ?? ''));
    res = Readable.from(buf.length ? [buf] : [], { objectMode: false });
  }
  res.statusCode = spec.status ?? 200;
  res.headers = spec.headers ?? {};
  res.complete = spec.complete ?? true;
  return res;
}

function fakeRequest(transport, options, callback) {
  requestCalls.push({ transport, options });
  const req = new EventEmitter();
  req.destroyed = false;
  let timer = null;
  req.destroy = () => {
    req.destroyed = true;
    cancel(timer);
    timer = null;
  };
  req.end = () => {
    const spec = route(options);
    if (!spec || spec.noResponse) return;
    const deliver = () => {
      timer = null;
      if (req.destroyed) return;
      if (spec.error) {
        req.emit('error', spec.error);
        return;
      }
      callback(makeResponse(spec));
    };
    if (spec.delay) timer = later(deliver, spec.delay);
    else queueMicrotask(deliver);
  };
  return req;
}

dns.lookup = async (hostname, options) => {
  dnsCalls.push({ hostname, options });
  return dnsHandler(hostname, options);
};
https.request = (options, callback) => fakeRequest('https', options, callback);
http.request = (options, callback) => fakeRequest('http', options, callback);

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok ${name}`);
  } catch (err) {
    console.error(`not ok ${name}: ${err?.stack ?? err}`);
    process.exitCode = 1;
    throw err;
  }
}

try {
  await check('assertCareerUrl keeps the allowlist guard', () => {
    assert.equal(ORIGIN, 'https://web3.career');
    assert.equal(assertCareerUrl('https://web3.career/jobs').hostname, 'web3.career');
    assert.equal(assertCareerUrl('http://www.web3.career/').hostname, 'www.web3.career');
    for (const badUrl of [
      '/jobs',
      'ftp://web3.career/jobs',
      'https://evil.example/jobs',
      'https://user:pass@web3.career/jobs',
      'https://web3.career.evil.example/jobs',
    ]) {
      assert.throws(() => assertCareerUrl(badUrl), (err) => err.code === 'invalid_input');
    }
  });

  await check('literal private IPs are blocked before any DNS lookup', async () => {
    fresh();
    for (const raw of [
      'http://127.0.0.1/',
      'https://10.0.0.1/',
      'https://172.16.0.1/',
      'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:7f00:1]/',
      'https://web3.career@127.0.0.1/',
    ]) {
      assert.throws(() => assertCareerUrl(raw), (err) => err.code === 'invalid_input');
      await assert.rejects(fetchDoc(raw), (err) => err.code === 'invalid_input');
    }
    assert.equal(dnsCalls.length, 0);
    assert.equal(requestCalls.length, 0);
  });

  await check('public web3.career fetch is DNS-pinned with Host and SNI', async () => {
    fresh();
    dnsHandler = async () => [{ address: '104.21.12.34', family: 4 }];
    route = () => ({ status: 200, headers: { 'content-type': 'text/html' }, body: '<h1>hello</h1>' });
    const doc = await fetchDoc('https://web3.career/jobs?page=1');
    assert.equal(doc.finalUrl, 'https://web3.career/jobs?page=1');
    assert.equal(doc.status, 200);
    assert.equal(doc.text, '<h1>hello</h1>');
    assert.equal(doc.bytes, Buffer.byteLength('<h1>hello</h1>'));
    assert.equal(doc.truncated, false);
    assert.equal(typeof doc.elapsedMs, 'number');

    assert.equal(dnsCalls.length, 1);
    assert.equal(dnsCalls[0].hostname, 'web3.career');
    assert.equal(requestCalls.length, 1);
    assert.equal(requestCalls[0].transport, 'https');
    const { options } = requestCalls[0];
    assert.equal(options.hostname, 'web3.career');
    assert.equal(options.servername, 'web3.career');
    assert.equal(options.headers.host, 'web3.career');
    assert.equal(options.headers['accept-encoding'], 'gzip, deflate, br');
    assert.equal(options.headers['user-agent'], 'OpenoidWeb3Career/0.1 (+https://openoid.eduardoneville.com)');
    assert.equal(options.path, '/jobs?page=1');

    assert.equal(typeof options.lookup, 'function');
    const single = await new Promise((resolve, reject) => {
      options.lookup('web3.career', {}, (err, address, family) => (err ? reject(err) : resolve({ address, family })));
    });
    assert.deepEqual(single, { address: '104.21.12.34', family: 4 });
    const all = await new Promise((resolve, reject) => {
      options.lookup('web3.career', { all: true }, (err, list) => (err ? reject(err) : resolve(list)));
    });
    assert.deepEqual(all, [{ address: '104.21.12.34', family: 4 }]);
    // DNS rebinding: the connection lookup never calls DNS again.
    assert.equal(dnsCalls.length, 1);
  });

  await check('public IPv6 resolution is allowed and pinned', async () => {
    fresh();
    dnsHandler = async () => [{ address: '2606:4700:4700::1111', family: 6 }];
    route = () => ({ status: 200, headers: {}, body: 'v6 ok' });
    const doc = await fetchDoc('https://www.web3.career/v6');
    assert.equal(doc.text, 'v6 ok');
    assert.equal(requestCalls[0].options.hostname, 'www.web3.career');
    assert.equal(requestCalls[0].options.servername, 'www.web3.career');
    assert.equal(requestCalls[0].options.headers.host, 'www.web3.career');
    const pinned = await new Promise((resolve, reject) => {
      requestCalls[0].options.lookup('www.web3.career', {}, (err, address, family) => (err ? reject(err) : resolve({ address, family })));
    });
    assert.deepEqual(pinned, { address: '2606:4700:4700::1111', family: 6 });
  });

  await check('private, loopback, link-local, CGNAT, metadata, multicast and mapped IPv6 are rejected', async () => {
    const blocked = [
      '0.0.0.0', '10.1.2.3', '100.64.0.1', '100.100.100.200', '127.0.0.1',
      '169.254.169.254', '172.16.0.5', '192.0.2.1', '192.168.1.1', '198.18.0.1',
      '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
      '::', '::1', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'fec0::1', 'ff02::1',
      '2001:db8::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1',
      '::ffff:a00:1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe',
      '::ffff:192.168.0.1', '::ffff:c0a8:1',
    ];
    for (const address of blocked) {
      fresh();
      const family = address.includes(':') ? 6 : 4;
      dnsHandler = async () => [{ address, family }];
      await assert.rejects(fetchDoc(`https://web3.career/blocked-${encodeURIComponent(address)}`), (err) => {
        assert.equal(err.code, 'upstream_forbidden', `${address} gave ${err.code}`);
        return true;
      });
      assert.equal(requestCalls.length, 0, `${address} was dialled`);
    }
  });

  await check('DNS failures map to fetch_failure and make no request', async () => {
    fresh();
    dnsHandler = async () => {
      const err = new Error('getaddrinfo ENOTFOUND web3.career');
      err.code = 'ENOTFOUND';
      throw err;
    };
    await assert.rejects(fetchDoc('https://web3.career/dns-error'), (err) => err.code === 'fetch_failure');
    assert.equal(requestCalls.length, 0);

    fresh();
    dnsHandler = async () => [];
    await assert.rejects(fetchDoc('https://web3.career/dns-empty'), (err) => err.code === 'fetch_failure');
    assert.equal(requestCalls.length, 0);

    fresh();
    route = () => ({ error: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) });
    await assert.rejects(fetchDoc('https://web3.career/request-error'), (err) => err.code === 'fetch_failure');
  });

  await check('public redirects are followed and re-resolved per hop', async () => {
    fresh();
    const addresses = ['104.21.1.1', '104.21.2.2'];
    dnsHandler = async () => [{ address: addresses.shift() ?? '104.21.9.9', family: 4 }];
    route = (options) => {
      if (options.path === '/r1') return { status: 302, headers: { location: 'https://www.web3.career/r2' }, body: '' };
      if (options.path === '/r2') return { status: 200, headers: {}, body: 'final' };
      throw new Error(`unexpected path ${options.path}`);
    };
    const doc = await fetchDoc('https://web3.career/r1');
    assert.equal(doc.text, 'final');
    assert.equal(doc.finalUrl, 'https://www.web3.career/r2');
    assert.equal(requestCalls.length, 2);
    assert.equal(dnsCalls.length, 2);
    assert.equal(dnsCalls[0].hostname, 'web3.career');
    assert.equal(dnsCalls[1].hostname, 'www.web3.career');

    const first = requestCalls[0].options;
    const second = requestCalls[1].options;
    assert.equal(second.hostname, 'www.web3.career');
    assert.equal(second.servername, 'www.web3.career');
    assert.equal(second.headers.host, 'www.web3.career');
    const pin = (options) => new Promise((resolve, reject) => {
      options.lookup('x', {}, (err, address) => (err ? reject(err) : resolve(address)));
    });
    assert.equal(await pin(first), '104.21.1.1');
    assert.equal(await pin(second), '104.21.2.2');
  });

  await check('redirects leaving the allowlist or hitting a private address are rejected before the next request', async () => {
    const cases = [
      { location: 'https://evil.example/steal' },
      { location: 'http://127.0.0.1/admin' },
      { location: 'http://169.254.169.254/latest/meta-data/' },
      { location: 'https://web3.career@127.0.0.1/' },
      { location: 'https://www.web3.career/private-hop', dns: [['104.21.12.34', 4], ['127.0.0.1', 4]] },
    ];
    for (const testCase of cases) {
      fresh();
      if (testCase.dns) {
        const sequence = [...testCase.dns];
        dnsHandler = async () => {
          const [address, family] = sequence.shift();
          return [{ address, family }];
        };
      }
      route = (options) => (options.path === '/hop'
        ? { status: 302, headers: { location: testCase.location }, body: '' }
        : { status: 200, headers: {}, body: 'should not be reached' });
      await assert.rejects(fetchDoc('https://web3.career/hop'), (err) => {
        assert.equal(err.code, 'upstream_forbidden', `${testCase.location} gave ${err.code}`);
        return true;
      });
      assert.equal(requestCalls.length, 1, `${testCase.location} made a second request`);
      assert.equal(dnsCalls.length, testCase.dns ? 2 : 1, `${testCase.location} DNS calls`);
    }
  });

  await check('at most 5 redirects are followed, the 6th is upstream_error', async () => {
    fresh();
    route = (options) => {
      const match = options.path.match(/^\/([mx])(\d+)$/);
      const n = Number(match[2]);
      if (match[1] === 'm') {
        return n < 5
          ? { status: 302, headers: { location: `/m${n + 1}` }, body: '' }
          : { status: 200, headers: {}, body: 'done' };
      }
      return { status: 302, headers: { location: `/x${n + 1}` }, body: '' };
    };
    const doc = await fetchDoc('https://web3.career/m0');
    assert.equal(doc.text, 'done');
    assert.equal(doc.finalUrl, 'https://web3.career/m5');
    assert.equal(requestCalls.length, 6);
    assert.equal(dnsCalls.length, 6);

    resetStats();
    await assert.rejects(fetchDoc('https://web3.career/x0'), (err) => err.code === 'upstream_error');
    assert.equal(requestCalls.length, 6);
    assert.equal(dnsCalls.length, 6);
  });

  await check('gzip, deflate and br bodies are decoded', async () => {
    const html = `<html><body>${'web3 jobs '.repeat(50)}</body></html>`;
    const encoded = {
      gzip: zlib.gzipSync(html),
      'x-gzip': zlib.gzipSync(html),
      deflate: zlib.deflateSync(html),
      br: zlib.brotliCompressSync(html),
    };
    for (const [encoding, body] of Object.entries(encoded)) {
      fresh();
      route = () => ({ status: 200, headers: { 'content-encoding': encoding }, body });
      const doc = await fetchDoc(`https://web3.career/encoded-${encoding}`);
      assert.equal(doc.text, html, encoding);
      assert.equal(doc.bytes, Buffer.byteLength(html), encoding);
      assert.equal(doc.truncated, false, encoding);
    }
  });

  await check('maxBytes truncates a large streaming body without buffering it all', async () => {
    fresh();
    const chunkSize = 32;
    const totalChunks = 500;
    let produced = 0;
    const stream = new Readable({
      read() {
        if (produced >= totalChunks) {
          this.push(null);
          return;
        }
        produced += 1;
        this.push(Buffer.alloc(chunkSize, 0x61));
      },
    });
    route = () => ({ status: 200, headers: {}, stream });
    const doc = await fetchDoc('https://web3.career/huge', { maxBytes: 100 });
    assert.equal(doc.truncated, true);
    assert.equal(doc.text, 'a'.repeat(100));
    assert.equal(Buffer.byteLength(doc.text), 100);
    assert.equal(doc.bytes, 100);
    assert.ok(produced < totalChunks, `produced ${produced} of ${totalChunks} chunks`);
    assert.ok(produced <= 10, `produced ${produced} chunks, expected an early stop`);

    fresh();
    route = () => ({ status: 200, headers: {}, body: 'abcd' });
    const exact = await fetchDoc('https://web3.career/exact', { maxBytes: 4 });
    assert.equal(exact.truncated, false);
    assert.equal(exact.text, 'abcd');
    assert.equal(exact.bytes, 4);
  });

  await check('timeout while waiting for response headers maps to code timeout', async () => {
    fresh();
    route = () => ({ noResponse: true });
    const started = Date.now();
    await assert.rejects(fetchDoc('https://web3.career/no-response', { timeoutMs: 60 }), (err) => {
      assert.ok(err instanceof ToolError);
      assert.equal(err.code, 'timeout');
      return true;
    });
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 45 && elapsed < 2000, `elapsed ${elapsed}ms`);
  });

  await check('timeout during a stalled body maps to code timeout', async () => {
    fresh();
    const stream = new Readable({ read() {} });
    stream.push('partial body');
    route = () => ({ status: 200, headers: {}, stream });
    await assert.rejects(fetchDoc('https://web3.career/stalled-body', { timeoutMs: 60 }), (err) => {
      assert.equal(err.code, 'timeout');
      return true;
    });
  });

  await check('the timeout budget is shared across redirect hops, not reset per hop', async () => {
    fresh();
    route = (options) => {
      const match = options.path.match(/^\/budget(\d+)$/);
      const n = Number(match[1]);
      return n < 4
        ? { status: 302, headers: { location: `/budget${n + 1}` }, body: '', delay: 35 }
        : { status: 200, headers: {}, body: 'too late' };
    };
    await assert.rejects(fetchDoc('https://web3.career/budget0', { timeoutMs: 100 }), (err) => {
      assert.equal(err.code, 'timeout');
      return true;
    });
  });

  await check('non-2xx responses keep the documented error mapping', async () => {
    fresh();
    const cases = [
      [404, 'not_found', 'Not   Found\nhere'],
      [429, 'rate_limited', 'slow down'],
      [401, 'upstream_forbidden', 'login required'],
      [403, 'upstream_forbidden', 'blocked'],
      [500, 'upstream_error', 'boom\n\n<h1>bad</h1>'],
      [302, 'upstream_error', 'redirect without a location'],
    ];
    for (const [status, code, body] of cases) {
      route = () => ({ status, headers: {}, body });
      await assert.rejects(fetchDoc(`https://web3.career/status-${status}`), (err) => {
        assert.equal(err.code, code, `status ${status}`);
        const collapsed = body.replace(/\s+/g, ' ').trim().slice(0, 200);
        assert.equal(err.message, `web3.career responded ${status}: ${collapsed}`);
        assert.equal(err.details.status, status);
        assert.equal(err.details.body, collapsed);
        return true;
      });
    }
  });

  await check('page cache is a true LRU bounded to 64 entries', async () => {
    fresh();
    route = (options) => ({ status: 200, headers: {}, body: `page ${options.path}` });
    for (let i = 0; i < 64; i += 1) {
      assert.equal(await web3Html(`/lru/${i}`), `page /lru/${i}`);
    }
    assert.equal(requestCalls.length, 64);
    assert.equal(dnsCalls.length, 64);

    resetStats();
    assert.equal(await web3Html('/lru/0'), 'page /lru/0'); // hit, refreshes recency
    assert.equal(requestCalls.length, 0);
    assert.equal(dnsCalls.length, 0);

    resetStats();
    assert.equal(await web3Html('/lru/64'), 'page /lru/64'); // evicts least recent /lru/1
    assert.equal(requestCalls.length, 1);
    assert.equal(dnsCalls.length, 1);

    resetStats();
    assert.equal(await web3Html('/lru/0'), 'page /lru/0'); // refreshed entry survived
    assert.equal(requestCalls.length, 0);

    resetStats();
    assert.equal(await web3Html('/lru/1'), 'page /lru/1'); // was evicted
    assert.equal(requestCalls.length, 1);
    assert.equal(dnsCalls.length, 1);

    resetStats();
    assert.equal(await web3Html('/lru/0'), 'page /lru/0'); // still cached after the refetch
    assert.equal(requestCalls.length, 0);
  });

  await check('page cache entries expire after the 5-minute TTL', async () => {
    fresh();
    let now = 2_000_000_000_000;
    Date.now = () => now;
    try {
      route = () => ({ status: 200, headers: {}, body: 'ttl body' });
      assert.equal(await web3Html('/ttl/page'), 'ttl body');
      assert.equal(requestCalls.length, 1);

      resetStats();
      now += 5 * 60_000 - 1;
      assert.equal(await web3Html('/ttl/page'), 'ttl body');
      assert.equal(requestCalls.length, 0, 'still inside the TTL');
      assert.equal(dnsCalls.length, 0);

      now += 1;
      assert.equal(await web3Html('/ttl/page'), 'ttl body');
      assert.equal(requestCalls.length, 1, 'refetched after the TTL');
      assert.equal(dnsCalls.length, 1);
    } finally {
      Date.now = realDateNow;
    }
  });

  await check('three concurrent web3Html calls share one in-flight fetch', async () => {
    fresh();
    route = (options) => ({ status: 200, headers: {}, body: `<html>${options.path}</html>`, delay: 10 });
    const url = '/single-flight/page';
    const results = await Promise.all([web3Html(url), web3Html(url), web3Html(url)]);
    assert.deepEqual(results, [
      '<html>/single-flight/page</html>',
      '<html>/single-flight/page</html>',
      '<html>/single-flight/page</html>',
    ]);
    assert.equal(requestCalls.length, 1);
    assert.equal(dnsCalls.length, 1);

    resetStats();
    assert.equal(await web3Html(url), '<html>/single-flight/page</html>');
    assert.equal(requestCalls.length, 0, 'cache hit made a request');
    assert.equal(dnsCalls.length, 0, 'cache hit made a DNS lookup');
  });

  await check('web3Html validates before cache lookup and failures are not cached', async () => {
    fresh();
    await assert.rejects(web3Html('https://evil.example/nope'), (err) => err.code === 'invalid_input');
    await assert.rejects(web3Html('https://user:pass@web3.career/nope'), (err) => err.code === 'invalid_input');
    assert.equal(dnsCalls.length, 0);
    assert.equal(requestCalls.length, 0);

    route = () => ({ status: 500, headers: {}, body: 'boom' });
    await assert.rejects(web3Html('/failure/page'), (err) => err.code === 'upstream_error');
    assert.equal(requestCalls.length, 1);

    route = () => ({ status: 200, headers: {}, body: 'recovered' });
    assert.equal(await web3Html('/failure/page'), 'recovered');
    assert.equal(requestCalls.length, 2);
    assert.equal(dnsCalls.length, 2);
  });

  console.log(`${passed} ok`);
} finally {
  dns.lookup = realLookup;
  https.request = realHttpsRequest;
  http.request = realHttpRequest;
  Date.now = realDateNow;
  for (const timer of pendingTimers) clearTimeout(timer);
  pendingTimers.clear();
}
