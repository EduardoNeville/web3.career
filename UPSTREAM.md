# UPSTREAM — reverse-engineering brief (historical): Web3 Career (`web3.career`)

Generated 2026-12-14 from `~/projects/openoid/data/catalog.json` and
`data/harvest/details.jsonl`. Everything below was measured from this host; re-verify before trusting it.

## What the paid listing sells

Web3 and crypto job listings with salary data, remote filters and company intelligence.

- catalog: **9 endpoints**, `access: x402`, billed x402 on eip155:8453, eip155:143
- price range: 0.01 – 0.01 USD per call
- the marketplace documents it at `https://parse.bot/marketplace/web3-career-api` — a generated scraper page, not an API

## The origin

- base URLs: `https://web3.career`
- wall: none — public HTML

| url | measured 2026-12-14 | note |
|---|---|---|
| `https://web3.career/remote-jobs` | 200 text/html 185649B | job cards in the HTML |
| `https://web3.career/robots.txt` | 200 text/plain cloudflare | one disallow: /metrics* |

## What the workspace already verified

- verdict: **keyless** — Web3/crypto job listings

- `keyless` Arbeitnow Job Board API — https://www.arbeitnow.com/api/job-board-api (200, 2415106B) Includes crypto/blockchain tags; filter client-side. No dedicated Web3 keyless JSON API found for web3.career.
- `keyless` Remotive API — https://remotive.com/api/remote-jobs?limit=2 (200, 242258B) Tag filter supports 'blockchain', 'crypto', 'web3' via client-side filtering.
- `keyless` Himalayas Jobs API — https://himalayas.app/jobs/api?limit=2 (200, 13186B) Supports tag filtering; includes web3/crypto categories.

## The specification you must reproduce

### `web3.career--~get_company_jobs`
- **List jobs at a company** — `GET /get_company_jobs`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Fetch all job listings for a specific company by its URL slug. Returns paginated job listings posted by the company. The slug is derived from the company URL returned by get_web3_companies (e.g., 'binance' from /web3-companies/binance).
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "company_slug": {
    "description": "The URL slug of the company (e.g., binance, crypto-com, coinbase). Available from get_web3_companies results.",
    "type": "string"
   },
   "page": {
    "description": "Page number for pagination.",
    "type": "integer"
   }
  },
  "required": [
   "company_slug"
  ]
 }
}
```
### `web3.career--~get_intelligence_report`
- **Get market intelligence report** — `GET /get_intelligence_report`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Fetch the Web3 Career Intelligence Report content and statistics. Returns the report title, full text content, key statistical findings, and a link to the embedded Google Slides presentation. This is a single static report page.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `web3.career--~get_job_detail`
- **Get job detail** — `GET /get_job_detail`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Fetch full details for a single job listing by URL. Returns the job title, company name, full description text, salary range, and application link. The URL is obtained from job listing endpoints.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "url": {
    "description": "The full URL of the job listing on web3.career (e.g., https://web3.career/senior-fullstack-engineer-backend-focus-rugsdotfun/150325).",
    "type": "string"
   }
  },
  "required": [
   "url"
  ]
 }
}
```
### `web3.career--~get_job_listings`
- **List job postings** — `GET /get_job_listings`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Fetch general job listings from the homepage with pagination. Returns Web3 job postings including title, company, location, salary, tags, and posting date. Results are ordered by recency.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "page": {
    "description": "Page number for pagination.",
    "type": "integer"
   }
  }
 }
}
```
### `web3.career--~get_jobs_by_tag`
- **List jobs by tag** — `GET /get_jobs_by_tag`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Fetch job listings filtered by a skill or category tag. Returns paginated results for the given tag. Each tag corresponds to a URL path segment on web3.career (e.g., 'backend' maps to /backend-jobs).
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "page": {
    "description": "Page number for pagination.",
    "type": "integer"
   },
   "tag": {
    "description": "The skill or category tag to filter jobs by.",
    "type": "string"
   }
  },
  "required": [
   "tag"
  ]
 }
}
```
### `web3.career--~get_remote_jobs`
- **List remote jobs** — `GET /get_remote_jobs`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Fetch remote-only job listings with pagination. Filters to positions explicitly tagged as remote work opportunities.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "page": {
    "description": "Page number for pagination.",
    "type": "integer"
   }
  }
 }
}
```
### `web3.career--~get_web3_companies`
- **List Web3 companies** — `GET /get_web3_companies`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Fetch a paginated list of Web3 companies hiring on the platform. Each company includes its name and profile page URL. The company slug from the URL can be used with get_company_jobs.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "page": {
    "description": "Page number for pagination.",
    "type": "integer"
   }
  }
 }
}
```
### `web3.career--~get_web3_salaries`
- **Get Web3 salaries** — `GET /get_web3_salaries`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Fetch average salaries for various Web3 roles. Returns a list of roles with their average salary and a link to the role's detail page.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": true,
  "type": "object",
  "properties": {}
 }
}
```
### `web3.career--~search_jobs`
- **Search jobs** — `GET /search_jobs`
- price: $0.0100 (fixed), category `data`, tags `jobs` `lead-generation` `web3-career`
- Search for jobs using a keyword query. Returns paginated job listings matching the search term. The search matches against job titles, descriptions, and companies. Results may include broadly related listings.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "query": {
    "description": "The search keyword (e.g., Solidity, London, Bitcoin, frontend, Rust).",
    "type": "string"
   },
   "page": {
    "description": "Page number for pagination.",
    "type": "integer"
   }
  },
  "required": [
   "query"
  ]
 }
}
```
