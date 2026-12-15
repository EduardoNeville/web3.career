// Smoke test: one live call per handler group against web3.career, asserting the
// shape of the typed rows (not just that the call returned), then the catalog
// wiring and the HTTP front door. Prints "N ok" and exits 1 on the first bad shape.
import { ENDPOINTS, HANDLERS, PROVIDER } from '../handler.mjs';
import { createServer } from '../server.mjs';

let passed = 0;
const ok = (cond, msg) => {
  if (!cond) throw new Error(msg);
  passed += 1;
};

const jobDetail = HANDLERS['web3.career--~get_job_detail'];
const jobListings = HANDLERS['web3.career--~get_job_listings'];
const jobsByTag = HANDLERS['web3.career--~get_jobs_by_tag'];
const remoteJobs = HANDLERS['web3.career--~get_remote_jobs'];
const searchJobs = HANDLERS['web3.career--~search_jobs'];
const web3Companies = HANDLERS['web3.career--~get_web3_companies'];
const companyJobs = HANDLERS['web3.career--~get_company_jobs'];
const web3Salaries = HANDLERS['web3.career--~get_web3_salaries'];
const intelligenceReport = HANDLERS['web3.career--~get_intelligence_report'];

// salary is either null (the listing publishes none) or a parsed range.
function salaryOk(salary, where) {
  if (salary === null) return;
  ok(salary && typeof salary === 'object', `${where}: salary ${JSON.stringify(salary)} is neither null nor an object`);
  ok(Number.isFinite(salary.min) && Number.isFinite(salary.max), `${where}: salary min/max must be numbers (raw ${salary.raw})`);
  ok(salary.min <= salary.max, `${where}: salary min ${salary.min} > max ${salary.max} (raw ${salary.raw})`);
  ok(typeof salary.currency === 'string' && typeof salary.period === 'string', `${where}: salary needs currency and period (raw ${salary.raw})`);
}

// The four listing endpoints and the company job pages share one row shape.
function jobRowOk(job, where) {
  ok(job && typeof job === 'object', `${where}: row is not an object`);
  ok(typeof job.title === 'string' && job.title.trim() !== '', `${where}: title ${JSON.stringify(job.title)}`);
  ok(typeof job.company === 'string' && job.company.trim() !== '', `${where}: company ${JSON.stringify(job.company)}`);
  ok(typeof job.url === 'string' && job.url.startsWith('https://web3.career/'), `${where}: url ${JSON.stringify(job.url)}`);
  ok(Number.isInteger(job.id) && job.id > 0, `${where}: id ${job.id}`);
  salaryOk(job.salary, where);
}

function listingOk(d, where, { nonEmpty = true } = {}) {
  ok(d && typeof d === 'object', `${where}: no result object`);
  ok(Array.isArray(d.jobs), `${where}: jobs is not an array`);
  ok(nonEmpty ? d.jobs.length > 0 : true, `${where}: jobs is empty`);
  ok(d.count === d.jobs.length, `${where}: count ${d.count} != jobs.length ${d.jobs.length}`);
  ok(d.page === 1, `${where}: page ${d.page} != 1`);
  ok(typeof d.has_more === 'boolean', `${where}: has_more ${d.has_more} is not a boolean`);
  d.jobs.forEach((job, i) => jobRowOk(job, `${where}[${i}]`));
}

let detailUrl = null;

const groups = [
  ['listings (live web3.career)', async () => {
    const d = await jobListings({ page: 1 });
    listingOk(d, 'get_job_listings');
    detailUrl = d.jobs[0].url;
  }],

  ['remote jobs (live web3.career)', async () => {
    const d = await remoteJobs({ page: 1 });
    listingOk(d, 'get_remote_jobs');
    ok(d.jobs.every((job) => job.remote === true), 'get_remote_jobs returned a row not flagged remote');
  }],

  ['jobs by tag (live web3.career)', async () => {
    const d = await jobsByTag({ tag: 'backend', page: 1 });
    listingOk(d, 'get_jobs_by_tag');
    ok(d.jobs.some((job) => job.tags.includes('backend')), 'get_jobs_by_tag("backend") returned no row tagged backend');
  }],

  ['search (live web3.career)', async () => {
    const d = await searchJobs({ query: 'solidity', page: 1 });
    // The origin ignores ?search=, so an empty page is a legitimate answer.
    listingOk(d, 'search_jobs', { nonEmpty: false });
    const text = (job) => `${job.title} ${job.company} ${job.location} ${job.tags.join(' ')}`.toLowerCase();
    ok(d.jobs.every((job) => text(job).includes('solidity')), 'search_jobs returned a row that does not mention the query');
  }],

  ['job detail (live web3.career)', async () => {
    ok(typeof detailUrl === 'string', 'no job url collected from get_job_listings');
    const d = await jobDetail({ url: detailUrl });
    ok(d.url === detailUrl, `get_job_detail echoed ${d.url}, expected ${detailUrl}`);
    ok(Number.isInteger(d.id) && detailUrl.endsWith(`/${d.id}`), `id ${d.id} does not match the url ${detailUrl}`);
    ok(typeof d.title === 'string' && d.title.trim() !== '', `title ${JSON.stringify(d.title)}`);
    ok(typeof d.company === 'string' && d.company.trim() !== '', `company ${JSON.stringify(d.company)}`);
    ok(typeof d.description === 'string' && d.description.length > 200, `description is ${d.description?.length} chars, expected > 200`);
    ok(typeof d.apply_url === 'string' && d.apply_url.startsWith('https://web3.career/'), `apply_url ${JSON.stringify(d.apply_url)}`);
    ok(typeof d.remote === 'boolean', `remote ${d.remote} is not a boolean`);
    ok(Array.isArray(d.tags), 'tags is not an array');
    salaryOk(d.salary, 'get_job_detail');
  }],

  ['companies (live web3.career)', async () => {
    const d = await web3Companies({ page: 1 });
    ok(Array.isArray(d.companies) && d.companies.length > 0, 'companies is empty');
    ok(d.count === d.companies.length, `count ${d.count} != companies.length ${d.companies.length}`);
    d.companies.forEach((c, i) => {
      const where = `get_web3_companies[${i}]`;
      ok(typeof c.slug === 'string' && c.slug.trim() !== '', `${where}: slug ${JSON.stringify(c.slug)}`);
      ok(typeof c.name === 'string' && c.name.trim() !== '', `${where}: name ${JSON.stringify(c.name)}`);
      ok(typeof c.url === 'string' && c.url.startsWith('https://web3.career/web3-companies/'), `${where}: url ${JSON.stringify(c.url)}`);
      ok(typeof c.jobs_count === 'number' && c.jobs_count >= 0, `${where}: jobs_count ${c.jobs_count}`);
      salaryOk(c.average_salary, where);
    });
    ok(d.companies.some((c) => c.slug === 'binance'), 'binance is missing from the company table');
  }],

  ['company jobs (live web3.career)', async () => {
    const d = await companyJobs({ company_slug: 'binance', page: 1 });
    ok(d.company && typeof d.company === 'object', 'company is null for binance');
    ok(d.company.slug === 'binance', `company.slug ${d.company?.slug}`);
    ok(typeof d.company.url === 'string' && d.company.url.startsWith('https://web3.career/web3-companies/'), `company.url ${JSON.stringify(d.company?.url)}`);
    listingOk(d, 'get_company_jobs');
    ok(d.jobs.every((job) => job.company === d.company.name), 'a company job row names a different company');
  }],

  ['salaries (live web3.career)', async () => {
    const d = await web3Salaries({});
    ok(Array.isArray(d.roles) && d.roles.length > 0, 'roles is empty');
    ok(d.count === d.roles.length, `count ${d.count} != roles.length ${d.roles.length}`);
    d.roles.forEach((r, i) => {
      const where = `get_web3_salaries[${i}]`;
      ok(typeof r.role === 'string' && r.role.trim() !== '', `${where}: role ${JSON.stringify(r.role)}`);
      ok(typeof r.url === 'string' && r.url.includes('/web3-salaries/'), `${where}: url ${JSON.stringify(r.url)}`);
      for (const key of ['average_salary', 'min_salary', 'max_salary']) salaryOk(r[key], `${where}.${key}`);
    });
    ok(d.roles.some((r) => r.average_salary && Number.isFinite(r.average_salary.min)), 'no role carries a parsed average salary');
  }],

  ['intelligence report (live web3.career)', async () => {
    const d = await intelligenceReport({});
    ok(typeof d.title === 'string' && d.title.trim() !== '', `title ${JSON.stringify(d.title)}`);
    ok(typeof d.content === 'string' && d.content.length > 500, `content is ${d.content?.length} chars, expected > 500`);
    ok(Array.isArray(d.statistics) && d.statistics.length > 0, 'statistics is empty');
    ok(typeof d.slides_url === 'string' && d.slides_url.includes('docs.google.com'), `slides_url ${JSON.stringify(d.slides_url)}`);
  }],

  ['catalog wiring', async () => {
    ok(PROVIDER.id === 'web3.career', `provider id ${PROVIDER.id}`);
    ok(ENDPOINTS.length === 9, `${ENDPOINTS.length} endpoints, expected 9`);
    ok(ENDPOINTS.every((e) => e.price_micros === 0 && e.provider === 'web3.career' && e.category === 'data'), 'every row must be a free data row of this provider');
    ok(ENDPOINTS.every((e) => e.handler === e.id), 'handler must equal the endpoint id');
    ok(ENDPOINTS.every((e) => ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'].every((t) => e.tags.includes(t))), 'a row is missing a required tag');
    ok(ENDPOINTS.every((e) => typeof HANDLERS[e.handler] === 'function'), 'every handler id must be wired');
    ok(ENDPOINTS.every((e) => e.input?.type === 'object'), 'every row needs a JSON-schema input object');
  }],

  ['http server', async () => {
    const srv = createServer();
    await new Promise((resolve) => srv.listen(0, resolve));
    const base = `http://127.0.0.1:${srv.address().port}`;
    const post = (path, body) =>
      fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    try {
      const health = await fetch(`${base}/health`).then((r) => r.json());
      ok(health.ok === true && health.provider === 'web3.career' && health.endpoints === 9, `health ${JSON.stringify(health)}`);

      const spec = await fetch(`${base}/openapi.json`).then((r) => r.json());
      ok(spec.openapi === '3.1.0' && spec.info?.title, `openapi version ${spec.openapi}`);
      ok(Object.keys(spec.paths).length === ENDPOINTS.length + 2, `openapi has ${Object.keys(spec.paths).length} paths`);

      const run = await post('/v1/run', { endpoint: 'web3.career--~get_job_listings', input: { page: 1 } });
      const body = await run.json();
      ok(run.status === 200 && body.ok === true && body.endpoint === 'web3.career--~get_job_listings', `run status ${run.status}`);
      ok(Array.isArray(body.data?.jobs) && body.data.jobs.length > 0, 'run returned no jobs');

      const missing = await post('/v1/run', { endpoint: 'web3.career--~nope' });
      const missingBody = await missing.json();
      ok(missing.status === 404 && missingBody.ok === false && missingBody.error?.code === 'unknown_endpoint', `unknown endpoint status ${missing.status}`);

      const badInput = await post('/v1/run', { endpoint: 'web3.career--~get_jobs_by_tag', input: {} });
      const badInputBody = await badInput.json();
      ok(badInput.status === 400 && badInputBody.error?.code === 'invalid_input', `missing tag status ${badInput.status}`);

      const badJson = await fetch(`${base}/v1/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
      ok(badJson.status === 400 && (await badJson.json()).ok === false, `bad JSON status ${badJson.status}`);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  }],
];

for (const [name, run] of groups) {
  try {
    await run();
    console.log(`ok ${name}`);
  } catch (err) {
    console.error(`not ok ${name}: ${err.message}`);
    process.exit(1);
  }
}

console.log(`${passed} ok`);
