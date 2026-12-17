# web3.career

Free stand-in for the paid `web3.career` API listing in the Openoid catalog
(9 endpoints, `access: x402`, $0.01/call). It serves the same endpoint ids, names
and input parameter names at price 0, anonymously, with no key. Endpoint list,
runtime contract and hosting facts are in [`BRIEF.md`](BRIEF.md); the paid-listing
spec is in [`UPSTREAM.md`](UPSTREAM.md).

Every handler reads one public HTML page from `https://web3.career` and returns
typed JSON. Nothing is invented: a field the page does not publish is `null` (or
`[]`), and an empty page is an empty list.

## How to run

Node 22, no dependencies, nothing to install.

```sh
npm start         # node server.mjs — listens on $PORT or 8080
npm test          # node test/smoke.mjs — live calls, prints an N ok count
npm run test:remote # node test/remote.mjs — offline parser check
node test/contract.mjs # offline HTTP/OpenAPI contract checks
```

```sh
curl -s localhost:8080/v1/run -H 'content-type: application/json' \
  -d '{"endpoint":"web3.career--~get_job_listings","input":{"page":1}}'
```

Responses are `{ ok: true, endpoint, data }`; failures are
`{ ok: false, error: { code, message } }` with `invalid_input` → 400 (413 when the
body exceeds 1 MB), `unknown_endpoint`/`not_found` → 404, `rate_limited` → 429,
`upstream_error`/`upstream_forbidden`/`fetch_failure`/`timeout` → 502, anything
unexpected → 500 `internal_error`. Request bodies are capped at 1 MB and must be JSON.
`robots.txt` allows every path used here (`/metrics*` is disallowed and untouched);
one upstream request per cache miss, 5-minute LRU 64 page cache with single-flight
for concurrent identical URLs, IP-pinned allowlisted fetch with per-hop DNS
validation and redirect re-validation (max 5), streaming 3 MB response cap and one
total 20 s timeout budget, descriptive `OpenoidWeb3Career/0.1` User-Agent —
details in `BRIEF.md`.

## Missing versus the paid version

- **Search is not full-site search.** The origin ignores `?search=`; the site's
  search box only routes to tag, city and company pages. `search_jobs` filters the
  newest page and matches on title, company, location and tags — not on
  descriptions. Reach tags and cities properly with `get_jobs_by_tag`.
- **No history or trend series.** Every endpoint is one page as it looks now: no
  salary time series, no posting history, no company headcount history.
- **No saved searches, alerts, accounts or auth.** Every call is anonymous and
  stateless.
- **The intelligence report is one static 2025 page.** `content`, `statistics` and
  `slides_url` are whatever that page currently embeds; there is no per-quarter
  archive and no structured dataset behind the slides.
- **Salaries are the public snapshot.** `get_web3_salaries` returns the published
  average/min/max per role as whole yearly currency units, not a distribution,
  percentile or per-company breakdown.
- **Company coverage is the ranking table.** `get_web3_companies` returns the
  companies listed on `/web3-companies` (100 rows today) plus whatever slug you
  pass to `get_company_jobs`. An unknown slug answers 200 with `company: null`,
  `count: 0`, `jobs: []` — check `count`.
- **Job rows carry what the table shows.** Upstream renders at most three tag
  anchors per row plus a `+N` badge whose hidden tags are not in the HTML, so tags
  can be a subset; estimated salaries keep only the numeric range. Rows served by
  `get_remote_jobs` are always flagged remote because `/remote-jobs` is
  remote-filtered upstream, even when the row's remote tag is hidden in the `+N`
  badge.
- **HTML scraping can break.** These handlers parse live markup; a site redesign or
  an A/B template turns rows `null` or empty, never corrupted data. Re-run
  `npm test` to find out.
- **Rate limits and no SLA.** The origin is a public website behind Cloudflare;
  there is no quota, retry budget or uptime guarantee. A `429` reaches the caller as
  `rate_limited`.
