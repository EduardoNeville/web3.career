# AGENTS — editing this hosted server

This repo is one of the 14 free stand-in servers behind the Openoid gateway
(`https://gateway.openoid.eduardoneville.com`). Hosting contract + endpoint
metadata: `BRIEF.md`. Upstream reverse-engineering notes: `UPSTREAM.md`.
Human quickstart: `README.md`.

## Commands

```sh
node --check handler.mjs
node --check server.mjs
node test/remote.mjs      # offline parser check
node test/contract.mjs    # offline HTTP/OpenAPI contract checks
node test/smoke.mjs       # live network + ephemeral local server, exits 0, prints an N ok count
```

Contract check: start the server (`PORT=8080 node server.mjs`) and hit
`GET /health`, `GET /openapi.json`, and one `POST /v1/run`
(`{"endpoint":"web3.career--~get_job_listings","input":{"page":1}}`).

## What never to change

- provider id `web3.career`, repo/row ids `web3.career--~<operation>`, and the
  endpoint id → handler mapping in `handler.mjs`; the gateway registry is
  generated from them.
- input field names and `required` lists in each endpoint row's `input` schema
  (`page`, `tag`, `query`, `company_slug`, `url`).
- the HTTP envelope: `{ok:true,endpoint,data}` / `{ok:false,error:{code,message}}`,
  routes `/health`, `/openapi.json`, `/v1/run`, `/v1/run/<id>`, and the status map
  (`invalid_input` 400, `not_found` 404, `rate_limited` 429, upstream 502,
  `internal_error` 500).
- the no-key / no-payment rule, robots.txt compliance, the `OpenoidWeb3Career/0.1`
  User-Agent, the host-pinned URL check in `lib.mjs`, the 5-minute page cache
  (LRU 64) and the 3 MB / 20 s fetch limits.

## Rules

- Node 22+ built-ins only. Zero npm dependencies; do not add `node_modules`.
- One handler per file under `endpoints/`; shared fetch/HTML/money helpers live in
  `lib.mjs`; `handler.mjs` only wires the rows.
- Return typed JSON, never raw HTML; a field the page does not publish is `null`
  or omitted, an empty page is an empty list.

## Where facts live

- `BRIEF.md` — hosting contract, runtime, upstream, verification, agent metadata.
- `UPSTREAM.md` — historical reverse-engineering brief and input specs.
- `README.md` — run instructions and measured gaps vs the paid listing.

## Done means

`node --check handler.mjs` and `node --check server.mjs` pass, `node test/remote.mjs`,
`node test/contract.mjs` and `node test/smoke.mjs` (prints an N ok count) exit 0,
`/health` + `/openapi.json` + one `/v1/run` check pass, and the commit is clean on
`master`.
