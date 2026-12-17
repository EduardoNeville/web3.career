# web3.career — hosted server brief

Brief v1, 2026-12-15. Hosted service `web3-career` on phalanx, registered at `https://gateway.openoid.eduardoneville.com` as provider `web3.career`. Keyless.

## Identity
- provider id: `web3.career`
- directory: `~/projects/openoid-servers/web3.career`
- display name: Web3 Career
- replaces: the paid `web3.career` catalog listing (9 endpoints, $0.01/call, x402)
- category: `data`

## Agent metadata
- keywords: web3 jobs, crypto jobs, blockchain jobs, remote jobs, job listings, web3 salaries, crypto salary, web3 companies, solidity jobs, job search, hiring, web3 career, salary data, job detail
- aliases: web3career, crypto careers, blockchain jobs, web3 job board, web3 career
- not_for: no full-site search over job descriptions (it filters one page by title/company/location/tags), no saved searches, alerts or accounts, no salary time series or company headcount history, no intelligence-report archive, not general non-Web3 jobs (use `idealist` for nonprofit roles)

## Endpoints
9 endpoints, canonical ids `web3_career--<operation>` (for example `web3_career--get_job_listings`; the gateway slug replaces `.` with `_`). The raw repo ids (`web3.career--~<operation>`) are aliases accepted by the gateway; this server's own `/v1/run` takes the repo id. Table generated from `handler.mjs` (descriptions truncated to one line):

| canonical id | name | one-line |
|---|---|---|
| `web3_career--get_company_jobs` | List jobs at a company | Returns the open jobs of one Web3 company, paginated |
| `web3_career--get_intelligence_report` | Get market intelligence report | Fetch the Web3 Career Intelligence Report content and statistics |
| `web3_career--get_job_detail` | Get job detail | Fetch full details for a single web3.career job listing by URL: title, company, full description text, salary range, application link… |
| `web3_career--get_job_listings` | List job postings | Fetch general job listings from the homepage with pagination |
| `web3_career--get_jobs_by_tag` | List jobs by tag | Fetch job listings filtered by a skill or category tag |
| `web3_career--get_remote_jobs` | List remote jobs | Fetch remote-only job listings with pagination |
| `web3_career--get_web3_companies` | List Web3 companies | Returns the Web3 companies hiring on web3.career with rank, industry, open job count, average yearly salary and last posting age |
| `web3_career--get_web3_salaries` | Get Web3 salaries | Fetch average salaries for various Web3 roles |
| `web3_career--search_jobs` | Search jobs | Search for jobs using a keyword query |

## Runtime contract
- `PORT` env (server defaults to 8080; the container sets it explicitly), `HOST` env (defaults to `0.0.0.0`)
- `GET /health` → `{"ok":true,"provider":"web3.career","endpoints":9}`
- `GET /openapi.json` → OpenAPI 3.1 with `POST /v1/run`, the per-endpoint `/v1/run/<id>` routes and schemas in `components.schemas`
- `POST /v1/run` `{"endpoint":"<id>","input":{…}}` → `{"ok":true,"endpoint","data"}` or `{"ok":false,"error":{"code","message"}}`; `POST /v1/run/<id>` accepts the input object as the whole body; body limit 1 MB
- no server-side schema pass: each handler validates its own input and throws `ToolError`; status map: 400 `invalid_input`, 404 `unknown_endpoint`/`not_found`, 429 `rate_limited`, 502 `upstream_error`/`upstream_forbidden`/`fetch_failure`/`timeout`, 500 `internal_error`
- one upstream request per cache miss: allowlisted host only, DNS resolved once per hop and pinned to a validated public IP (private/loopback/link-local/CGNAT/metadata/multicast/reserved IPv4, IPv6 and IPv4-mapped addresses rejected as `upstream_forbidden`; Host header and TLS servername keep the original hostname); every redirect hop is re-resolved and re-validated before connecting (max 5 redirects, then `upstream_error`); gzip/deflate/br responses are decoded with a streaming 3 MB cap; one total 20 s timeout budget spans all redirect hops and the body read
- in-process page cache: 5-minute TTL, true LRU bounded to 64 entries, single-flight for concurrent identical URLs; lookup happens after URL validation and before DNS, and only successful docs are cached; no queue or retry beyond the origin's own 429

## Upstream
- origin host: `https://web3.career` (public HTML pages only; every fetch is pinned to this host, so callers cannot turn the handlers into an SSRF proxy)
- fetch guard: DNS is resolved once per hop, every resolved address is checked against private/loopback/link-local/CGNAT/metadata/multicast/reserved ranges (IPv4, IPv6, and IPv4-mapped IPv6 in dotted or hex form), and the connection uses a custom lookup that returns only that pinned address while Host and TLS servername stay the original hostname; redirects leaving `web3.career`/`www.web3.career` or resolving to a private address are rejected as `upstream_forbidden` before the next request, and a 6th redirect is `upstream_error`
- response limits: `accept-encoding: gzip, deflate, br`, body decoded while streaming and capped at 3 MB decompressed, and one total 20 s deadline across all redirect hops plus body read (never reset per hop)
- User-Agent: `OpenoidWeb3Career/0.1 (+https://openoid.eduardoneville.com)`
- robots.txt: `User-agent: *` with a single `Disallow: /metrics*`; no handler touches `/metrics`, every path used is allowed
- no CAPTCHA, browser impersonation, proxy rotation or session forgery
- quirks: table attributes appear both quoted and bare; job rows carry at most three tag anchors; the origin ignores `?search=`; `/web3-companies` has no working pagination (`page=2` repeats page 1); the intelligence report is a single static 2025 page
- no SLA; the origin is served through Cloudflare and its 429 surfaces as `rate_limited`

## Secrets
None. Keyless.

## Hosting
- compose service `web3-career` in `~/projects/openoid-gateway/deploy/docker-compose.yml` (DNS label: a dot is not allowed in a service name), internal port 8080, healthcheck `/health`
- image `ghcr.io/eduardoneville/openoid-servers:${OPENOID_GW_TAG:-latest}` (one image for all 14 servers, `deploy/Dockerfile.servers`); limits 192 MB / 0.5 CPU; `restart: unless-stopped`
- gateway route `https://gateway.openoid.eduardoneville.com` provider `web3.career`; registry entry generated from `handler.mjs` by `node scripts/build-registry.mjs` in `~/projects/openoid-gateway`
- deploy: push `openoid-gateway` `main` (CI rebuilds both images and runs `docker compose up -d --wait`); recreate the backend after a submodule bump

## Verification
- `node test/smoke.mjs` → live origin plus an ephemeral local HTTP check, prints an `N ok` count (~20 s)
- offline checks: `node test/remote.mjs` (parser) and `node test/contract.mjs` (HTTP/OpenAPI contract, no network)
- contract check (after `PORT=8080 node server.mjs`):
  - `curl -s localhost:8080/health` → `{"ok":true,"provider":"web3.career","endpoints":9}`
  - `curl -s localhost:8080/openapi.json` → OpenAPI document naming all 9 ids
  - `curl -s -X POST localhost:8080/v1/run -H 'content-type: application/json' -d '{"endpoint":"web3.career--~get_job_listings","input":{"page":1}}'` → `{"ok":true,...}`
- both pass before the gateway registers it

## Pointers
`UPSTREAM.md` (reverse-engineering brief, input specs), `README.md` (run it, measured gaps vs paid), `AGENTS.md` (rules for editing this repo).
