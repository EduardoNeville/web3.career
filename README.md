# web3.career

Free stand-in for the paid `web3.career` API listing in the Openoid catalog
(9 endpoints, `access: x402`, $0.01/call). It serves the same endpoint ids, names
and input parameter names at price 0, anonymously, with no key.

Every handler reads one public HTML page from `https://web3.career` and returns
typed JSON. `BRIEF.md` holds the measured origin data; `AGENTS.md` holds the
contract.

## What this replaces

| endpoint | paid version | here |
|---|---|---|
| `web3.career--~get_job_listings` | one page of the homepage job table | same table: title, company, location, salary, tags, posting date, url |
| `web3.career--~get_remote_jobs` | one page of `/remote-jobs` | same page; every row carries `remote: true` |
| `web3.career--~get_jobs_by_tag` | one page of `/<tag>-jobs` | same page; `tag` is normalised (`backend`, `/backend-jobs`) |
| `web3.career--~search_jobs` | keyword search over titles, companies and descriptions | a case-insensitive substring filter over one page of listings: title, company, location, tags (see gaps) |
| `web3.career--~get_job_detail` | one listing by URL: title, company, description, salary, apply link | JSON-LD `JobPosting` plus the rendered page: description, compensation, location, tags, apply link |
| `web3.career--~get_web3_companies` | the companies hiring on the platform | the `/web3-companies` ranking table: rank, industry, open jobs, average salary |
| `web3.career--~get_company_jobs` | one company's open jobs by slug | `/web3-companies/<slug>` job table, paginated |
| `web3.career--~get_web3_salaries` | average salary per Web3 role | the four salary tables on `/web3-salaries`: average, min and max per role |
| `web3.career--~get_intelligence_report` | the market intelligence report and its slides | the same static report page: title, body text, statistic lines, Google Slides URL |

Nothing is invented: a field the page does not publish is `null` (or `[]`), and an
empty page is an empty list. `lib.mjs` holds the shared fetch, HTML→text, `parseMoney`
and URL-validation helpers; `endpoints/` holds one handler per endpoint and
`handler.mjs` re-exports them in the shape of Openoid's `src/free-data.mjs`.

## How to run

Node 22, no dependencies, nothing to install.

```sh
npm start        # node server.mjs — listens on $PORT or 8080
npm test         # node test/smoke.mjs — live calls to web3.career, prints "N ok"
```

```sh
curl -s localhost:8080/health
# {"ok":true,"provider":"web3.career","endpoints":9}

curl -s localhost:8080/openapi.json | head -c 200

curl -s localhost:8080/v1/run -H 'content-type: application/json' \
  -d '{"endpoint":"web3.career--~get_job_listings","input":{"page":1}}'

curl -s localhost:8080/v1/run -H 'content-type: application/json' \
  -d '{"endpoint":"web3.career--~get_jobs_by_tag","input":{"tag":"backend","page":1}}'

curl -s localhost:8080/v1/run -H 'content-type: application/json' \
  -d '{"endpoint":"web3.career--~get_company_jobs","input":{"company_slug":"binance","page":1}}'

# The documented per-endpoint route takes the input object as the whole body.
curl -s localhost:8080/v1/run/web3.career--~get_job_detail \
  -H 'content-type: application/json' \
  -d '{"url":"https://web3.career/defi-trader-acera/156720"}'
```

Responses are `{ ok: true, endpoint, data }`. Failures are
`{ ok: false, error: { code, message } }` with `invalid_input` → 400, `not_found` →
404, `rate_limited` → 429, `upstream_*`/`fetch_failure` → 502, anything unexpected
→ 500 `internal_error`. Request bodies are capped at 1 MB and must be JSON.

## robots.txt, User-Agent, caching

- `https://web3.career/robots.txt` is `User-agent: *` with a single
  `Disallow: /metrics*`. No handler touches `/metrics`; every path used here is
  allowed for `*`. No CAPTCHA, browser impersonation, proxy or session forgery.
- One upstream request per handler call, 20 s timeout, 3 MB cap.
- Requests carry a descriptive User-Agent:
  `OpenoidWeb3Career/0.1 (+https://openoid.eduardoneville.com)`.
- `lib.mjs` memoises each page for 5 minutes (300 s), so the smoke test and repeated
  catalog calls cost one request per distinct URL per window. That is the whole
  politeness strategy — there is no queue and no backoff beyond the origin's own
  `429`, which is surfaced as `rate_limited`.

## Missing versus the paid version

- **Search is not full-site search.** The origin ignores `?search=`; the site's
  search box only routes to tag, city and company pages. `search_jobs` therefore
  filters the newest page (page 1 is the homepage set, later pages the normal set,
  so the two can overlap) and matches on title, company, location and tags — not
  on descriptions. Reach tags and cities properly with `get_jobs_by_tag`.
- **No history or trend series.** Every endpoint is one page as it looks now. There
  are no salary time series, no posting history, no company headcount history.
- **No saved searches, alerts, accounts or auth.** Every call is anonymous and
  stateless; nothing is stored server-side.
- **The intelligence report is one static 2025 page.** `content`, `statistics` and
  `slides_url` are whatever that page currently embeds; there is no per-quarter
  archive and no structured dataset behind the slides.
- **Salaries are the public snapshot.** `get_web3_salaries` returns the published
  average/min/max per role as whole yearly currency units; it is not a distribution,
  a percentile or a per-company breakdown.
- **Company coverage is the ranking table.** `get_web3_companies` returns the
  companies listed on `/web3-companies` (100 rows today) plus whatever slug you pass
  to `get_company_jobs`. An unknown slug answers 200 with `company: null`,
  `count: 0`, `jobs: []` — check `count`.
- **Job rows carry what the table shows.** Upstream renders at most three tag
  anchors per row plus a `+N` badge whose hidden tags are not in the HTML, so tags
  can be a subset; estimated salaries keep only the numeric range; company logos and
  `data-logo-letter` are dropped.
- **HTML scraping can break.** These handlers parse the live markup; a site redesign
  or an A/B template turns rows `null` or empty, it does not corrupt data. Re-run
  `npm test` to find out.
- **Rate limits and no SLA.** The origin is a public website served through
  Cloudflare; there is no quota, no retry budget and no uptime guarantee. A `429`
  from web3.career reaches the caller as `rate_limited`.
