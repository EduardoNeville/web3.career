// HTTP front door for the free web3.career stand-in. Node 22 built-ins only,
// no framework, no dependencies.
import { createServer as createHttpServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { ENDPOINTS, HANDLERS, PROVIDER } from './handler.mjs';

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BODY = 1_000_000;

const errorBody = (code, message) => ({ ok: false, error: { code, message } });

const STATUS = {
  invalid_input: 400,
  not_found: 404,
  rate_limited: 429,
  fetch_failure: 502,
  timeout: 502,
  upstream_error: 502,
  upstream_forbidden: 502,
};
const statusFor = (code) => STATUS[code] ?? (String(code).startsWith('upstream_') ? 502 : 500);

// fetchDoc quotes 200 characters of the upstream body on a non-2xx, so only the
// codes whose message is authored in lib.mjs are relayed unchanged.
const clientMessage = (err) =>
  err.code === 'invalid_input' || err.code === 'not_found'
    ? err.message
    : err.code === 'rate_limited'
      ? 'web3.career is rate limiting this host; retry shortly'
      : err.code === 'fetch_failure' || err.code === 'timeout'
        ? 'web3.career could not be reached'
        : 'web3.career failed or returned an unusable page';

// ---------------------------------------------------------------- OpenAPI 3.1
const schemaKey = (id) => id.replace(/[^A-Za-z0-9._-]/g, '_');

const ERROR_RESPONSE = (description) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Error' },
    },
  },
});

const RESULT_RESPONSE = (description) => ({
  description,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['ok', 'endpoint', 'data'],
        properties: {
          ok: { const: true },
          endpoint: { type: 'string' },
          data: { type: 'object', description: 'Endpoint-specific typed payload.' },
        },
      },
    },
  },
});

function openapi() {
  const ids = ENDPOINTS.map((row) => row.id);
  return {
    openapi: '3.1.0',
    info: {
      title: `${PROVIDER.name} (free stand-in)`,
      version: '0.1.0',
      description: PROVIDER.description,
    },
    servers: [{ url: `http://localhost:${PORT}` }],
    paths: {
      '/health': {
        get: {
          operationId: 'health',
          summary: 'Liveness probe',
          responses: {
            200: {
              description: 'Provider id and endpoint count',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['ok', 'provider', 'endpoints'],
                    properties: {
                      ok: { const: true },
                      provider: { type: 'string', enum: [PROVIDER.id] },
                      endpoints: { type: 'integer' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/v1/run': {
        post: {
          operationId: 'run',
          summary: 'Run one catalog endpoint',
          description: 'Runs the endpoint named by `endpoint` with `input` and returns its typed payload.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['endpoint'],
                  additionalProperties: false,
                  properties: {
                    endpoint: { type: 'string', enum: ids },
                    input: { type: 'object', default: {} },
                  },
                },
              },
            },
          },
          responses: {
            200: RESULT_RESPONSE('{ ok: true, endpoint, data }'),
            400: ERROR_RESPONSE('invalid JSON body, missing endpoint or invalid input'),
            404: ERROR_RESPONSE('unknown endpoint'),
            413: ERROR_RESPONSE('request body exceeds 1 MB'),
            429: ERROR_RESPONSE('the origin is rate limiting this host'),
            500: ERROR_RESPONSE('unexpected failure'),
            502: ERROR_RESPONSE('web3.career is unreachable or returned an unusable page'),
          },
        },
      },
      // Convenience route: the whole body is that endpoint's input object.
      ...Object.fromEntries(
        ENDPOINTS.map((row) => [
          `/v1/run/${row.id}`,
          {
            post: {
              operationId: schemaKey(row.id),
              summary: row.name,
              description: row.description,
              tags: [row.category],
              requestBody: {
                required: true,
                content: {
                  'application/json': {
                    schema: { $ref: `#/components/schemas/${schemaKey(row.id)}` },
                  },
                },
              },
              responses: {
                200: RESULT_RESPONSE(`{ ok: true, endpoint: "${row.id}", data }`),
                400: ERROR_RESPONSE('invalid JSON body or invalid input'),
                413: ERROR_RESPONSE('request body exceeds 1 MB'),
                429: ERROR_RESPONSE('the origin is rate limiting this host'),
                500: ERROR_RESPONSE('unexpected failure'),
                502: ERROR_RESPONSE('web3.career is unreachable or returned an unusable page'),
              },
            },
          },
        ]),
      ),
    },
    components: {
      schemas: {
        Error: {
          type: 'object',
          required: ['ok', 'error'],
          properties: {
            ok: { const: false },
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: { code: { type: 'string' }, message: { type: 'string' } },
            },
          },
        },
        ...Object.fromEntries(ENDPOINTS.map((row) => [schemaKey(row.id), row.input])),
      },
    },
  };
}

// ---------------------------------------------------------------- HTTP
function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return; // keep draining so the 413 can still be written
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        chunks.length = 0;
        reject(Object.assign(new Error(`body exceeds ${MAX_BODY} bytes`), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (!tooLarge) reject(err);
    });
  });
}

async function parseJsonBody(req) {
  let raw;
  try {
    raw = await readBody(req);
  } catch (err) {
    return { error: { status: err.status ?? 400, payload: errorBody('invalid_input', err.message) } };
  }
  try {
    return { value: JSON.parse(raw) };
  } catch {
    return { error: { status: 400, payload: errorBody('invalid_input', 'request body must be JSON') } };
  }
}

async function runHandler(endpointId, input) {
  try {
    return { status: 200, payload: { ok: true, endpoint: endpointId, data: await HANDLERS[endpointId](input) } };
  } catch (err) {
    if (err?.code) return { status: statusFor(err.code), payload: errorBody(err.code, clientMessage(err)) };
    console.error(`[web3.career] ${endpointId} threw ${err?.name ?? 'Error'}: ${err?.message ?? err}`);
    return { status: 500, payload: errorBody('internal_error', 'internal error') };
  }
}

async function runEnvelope(req) {
  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const body = parsed.value;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, payload: errorBody('invalid_input', 'body must be a JSON object with "endpoint" and "input"') };
  }
  if (typeof body.endpoint !== 'string' || !body.endpoint) {
    return { status: 400, payload: errorBody('invalid_input', 'endpoint is required and must be a string') };
  }
  if (!HANDLERS[body.endpoint]) {
    return { status: 404, payload: errorBody('unknown_endpoint', `unknown endpoint: ${body.endpoint}`) };
  }
  const input = body.input ?? {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { status: 400, payload: errorBody('invalid_input', 'input must be an object') };
  }
  return runHandler(body.endpoint, input);
}

async function runDirect(req, endpointId) {
  if (!HANDLERS[endpointId]) {
    return { status: 404, payload: errorBody('unknown_endpoint', `unknown endpoint: ${endpointId}`) };
  }
  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const input = parsed.value ?? {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { status: 400, payload: errorBody('invalid_input', 'input must be an object') };
  }
  return runHandler(endpointId, input);
}

async function route(req) {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'GET' && pathname === '/health') {
    return { status: 200, payload: { ok: true, provider: PROVIDER.id, endpoints: ENDPOINTS.length } };
  }
  if (req.method === 'GET' && pathname === '/openapi.json') {
    return { status: 200, payload: openapi() };
  }
  if (req.method === 'POST' && pathname === '/v1/run') return runEnvelope(req);
  if (req.method === 'POST' && pathname.startsWith('/v1/run/')) {
    let endpointId;
    try {
      endpointId = decodeURIComponent(pathname.slice('/v1/run/'.length));
    } catch {
      return { status: 400, payload: errorBody('invalid_input', 'malformed endpoint path') };
    }
    return runDirect(req, endpointId);
  }
  return { status: 404, payload: errorBody('not_found', 'no such route') };
}

export function createServer() {
  return createHttpServer(async (req, res) => {
    try {
      const { status, payload } = await route(req);
      send(res, status, payload);
    } catch (err) {
      console.error(`[web3.career] request handler threw ${err?.name ?? 'Error'}: ${err?.message ?? err}`);
      if (res.headersSent) res.destroy();
      else send(res, 500, errorBody('internal_error', 'internal error'));
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer().listen(PORT, HOST, () => console.log(`web3.career free stand-in listening on http://${HOST}:${PORT}`));
}
