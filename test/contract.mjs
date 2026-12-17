// Offline contract test for the HTTP front door, OpenAPI document, error status
// map and message redaction. Binds only 127.0.0.1 and never contacts web3.career.
import assert from 'node:assert/strict';
import http from 'node:http';
import { ENDPOINTS, HANDLERS } from '../handler.mjs';
import { createServer } from '../server.mjs';

const schemaKey = (id) => id.replace(/[^A-Za-z0-9._-]/g, '_');

const srv = createServer();
await new Promise((resolve, reject) => {
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', resolve);
});
const port = srv.address().port;
const base = `http://127.0.0.1:${port}`;

const post = (path, body) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

async function postJson(path, body) {
  const res = await post(path, body);
  return { res, body: await res.json() };
}

// Raw request for malformed paths and oversized bodies that fetch() would
// normalise or stream differently.
function rawRequest(method, path, body = '') {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ res, status: res.statusCode, json });
        });
      },
    );
    req.setTimeout(5000, () => req.destroy(new Error(`timed out: ${method} ${path}`)));
    req.on('error', reject);
    req.end(body);
  });
}

try {
  // GET /health
  {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /^application\/json/);
    assert.deepEqual(await res.json(), { ok: true, provider: 'web3.career', endpoints: 9 });
  }

  // GET /openapi.json
  {
    const res = await fetch(`${base}/openapi.json`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /^application\/json/);
    const spec = await res.json();

    assert.equal(spec.openapi, '3.1.0');
    assert.equal(ENDPOINTS.length, 9);
    const expectedPaths = ['/health', '/v1/run', ...ENDPOINTS.map((row) => `/v1/run/${row.id}`)];
    assert.deepEqual(Object.keys(spec.paths).sort(), expectedPaths.sort());

    assert.equal(Object.keys(spec.components.schemas).length, 10);
    assert.ok(spec.components.schemas.Error, 'Error schema missing');
    for (const row of ENDPOINTS) {
      assert.deepEqual(spec.components.schemas[schemaKey(row.id)], row.input, `schema for ${row.id}`);
    }
    for (const [id, required] of Object.entries({
      'web3.career--~get_job_detail': ['url'],
      'web3.career--~get_jobs_by_tag': ['tag'],
      'web3.career--~get_company_jobs': ['company_slug'],
      'web3.career--~search_jobs': ['query'],
    })) {
      assert.deepEqual(spec.components.schemas[schemaKey(id)].required, required, `required for ${id}`);
    }

    const envelope = spec.paths['/v1/run'].post;
    for (const code of ['200', '400', '404', '413', '429', '500', '502']) {
      assert.ok(envelope.responses[code], `/v1/run missing ${code}`);
    }
    assert.equal(envelope.requestBody.required, true);
    for (const row of ENDPOINTS) {
      const op = spec.paths[`/v1/run/${row.id}`].post;
      for (const code of ['200', '400', '413', '429', '500', '502']) {
        assert.ok(op.responses[code], `${row.id} missing ${code}`);
      }
      assert.equal(op.requestBody.required, true, `${row.id} requestBody.required`);
    }
  }

  // POST /v1/run request-shape errors
  {
    const unknown = await postJson('/v1/run', { endpoint: 'web3.career--~nope' });
    assert.equal(unknown.res.status, 404);
    assert.equal(unknown.body.ok, false);
    assert.equal(unknown.body.error.code, 'unknown_endpoint');

    const missing = await postJson('/v1/run', {});
    assert.equal(missing.res.status, 400);
    assert.equal(missing.body.error.code, 'invalid_input');

    const badJson = await postJson('/v1/run', '{');
    assert.equal(badJson.res.status, 400);
    assert.equal(badJson.body.error.code, 'invalid_input');

    const arrayBody = await postJson('/v1/run', []);
    assert.equal(arrayBody.res.status, 400);
    assert.equal(arrayBody.body.error.code, 'invalid_input');

    const badInput = await postJson('/v1/run', { endpoint: ENDPOINTS[0].id, input: [] });
    assert.equal(badInput.res.status, 400);
    assert.equal(badInput.body.error.code, 'invalid_input');
  }

  // Direct route validation fails before any fetch.
  {
    const evil = await postJson('/v1/run/web3.career--~get_job_detail', { url: 'https://evil.example/x/1' });
    assert.equal(evil.res.status, 400);
    assert.equal(evil.body.error.code, 'invalid_input');

    const noTag = await postJson('/v1/run/web3.career--~get_jobs_by_tag', {});
    assert.equal(noTag.res.status, 400);
    assert.equal(noTag.body.error.code, 'invalid_input');

    const unknown = await postJson('/v1/run/web3.career--~__nope', {});
    assert.equal(unknown.res.status, 404);
    assert.equal(unknown.body.error.code, 'unknown_endpoint');

    const empty = await postJson('/v1/run/web3.career--~get_job_listings', '');
    assert.equal(empty.res.status, 400);
    assert.equal(empty.body.error.code, 'invalid_input');
  }

  // Malformed percent-encoded path
  {
    const { status, json } = await rawRequest('POST', '/v1/run/%E0%A4%A', '{}');
    assert.equal(status, 400);
    assert.equal(json?.ok, false);
    assert.equal(json?.error?.code, 'invalid_input');
  }

  // Body over 1 MB (exactly 1,000,001 bytes) -> 413; server must still answer.
  {
    const oversize = 'x'.repeat(1_000_001);
    const { status, json } = await rawRequest('POST', '/v1/run', oversize);
    assert.equal(status, 413);
    assert.equal(json?.ok, false);
    assert.equal(json?.error?.code, 'invalid_input');

    const direct = await rawRequest('POST', '/v1/run/web3.career--~get_job_listings', oversize);
    assert.equal(direct.status, 413);
    assert.equal(direct.json?.ok, false);
    assert.equal(direct.json?.error?.code, 'invalid_input');

    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, provider: 'web3.career', endpoints: 9 });
  }

  // Unknown route GET/POST
  {
    const getUnknown = await fetch(`${base}/nope`);
    assert.equal(getUnknown.status, 404);
    assert.equal((await getUnknown.json()).error.code, 'not_found');

    const postUnknown = await postJson('/nope', {});
    assert.equal(postUnknown.res.status, 404);
    assert.equal(postUnknown.body.error.code, 'not_found');
  }

  // Error status map and client message redaction via injected handlers.
  {
    const generic = {
      rate_limited: 'web3.career is rate limiting this host; retry shortly',
      fetch_failure: 'web3.career could not be reached',
      timeout: 'web3.career could not be reached',
      upstream_error: 'web3.career failed or returned an unusable page',
      upstream_forbidden: 'web3.career failed or returned an unusable page',
      mystery_code: 'web3.career failed or returned an unusable page',
    };
    const cases = [
      ['invalid_input', 400, 'authored invalid input'],
      ['not_found', 404, 'authored not found'],
      ['rate_limited', 429, 'SECRET rate limit body'],
      ['fetch_failure', 502, 'SECRET fetch failure'],
      ['timeout', 502, 'SECRET timeout'],
      ['upstream_error', 502, 'SECRET upstream 500 page'],
      ['upstream_forbidden', 502, 'SECRET 403 page'],
      ['mystery_code', 500, 'SECRET mystery'],
    ];
    const injected = [];
    try {
      for (const [code, expectedStatus, message] of cases) {
        const id = `web3.career--~__test_${code}`;
        HANDLERS[id] = async () => {
          throw Object.assign(new Error(message), { code });
        };
        injected.push(id);

        const { res, body } = await postJson('/v1/run', { endpoint: id });
        assert.equal(res.status, expectedStatus, `${code} status`);
        assert.equal(body.ok, false);
        assert.equal(body.error.code, code, `${code} code preserved`);
        if (code === 'invalid_input' || code === 'not_found') {
          assert.equal(body.error.message, message, `${code} authored message`);
        } else {
          assert.ok(!body.error.message.includes('SECRET'), `${code} leaked upstream message`);
          assert.equal(body.error.message, generic[code], `${code} generic message`);
        }
      }

      const noCode = 'web3.career--~__test_no_code';
      HANDLERS[noCode] = async () => {
        throw new Error('SECRET no code');
      };
      injected.push(noCode);

      const { res, body } = await postJson('/v1/run', { endpoint: noCode });
      assert.equal(res.status, 500);
      assert.equal(body.ok, false);
      assert.equal(body.error.code, 'internal_error');
      assert.equal(body.error.message, 'internal error');
      assert.ok(!body.error.message.includes('SECRET'));
    } finally {
      for (const id of injected) delete HANDLERS[id];
    }
  }

  console.log('contract ok');
} finally {
  await new Promise((resolve) => srv.close(resolve));
}
