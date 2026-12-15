// /web3-companies/<slug> — one company's open jobs, same row layout as the
// listings pages (kept local so this file stands alone).
import { ORIGIN, ToolError, first, pageOf, parseMoney, tagSlug, textOf, web3Html } from '../lib.mjs';

const JOB_ROW = /<tr\b[^>]*\bdata-jobid[\s\S]*?<\/tr>/g;
// Dots are real slugs (gate.io), so they are allowed; leading '.' is not, which
// keeps `..` out of the path the fetch is built from.
const SLUG = /^[a-z0-9][a-z0-9.-]{0,80}$/;

function slugOf(raw) {
  const slug = String(raw ?? '').trim().toLowerCase();
  if (!SLUG.test(slug)) {
    throw new ToolError(
      'invalid_input',
      'company_slug must be a lowercase company slug from get_web3_companies, e.g. binance',
    );
  }
  return slug;
}

// "Taipei , Taiwan" -> "Taipei, Taiwan"; the origin repeats city and country.
function cleanLocation(raw) {
  const parts = textOf(raw).replace(/^\ud83d\udccd\s*/u, '').split(',');
  return [...new Set(parts.map((p) => p.trim()).filter(Boolean))].join(', ');
}

function parseJobRow(tr) {
  const jobId = first(tr, /data-jobid=(\d+)/);
  const title = first(tr, /<h2[^>]*>([\s\S]*?)<\/h2>/);
  const href = first(tr, /href="(\/[^"]+\/\d+)"/);
  if (!jobId || !title || !href) return null;
  const locationPart = first(tr, /class=job-location-mobile[^>]*>([\s\S]*?)(?:<\/div>|<\/td>)/i) ?? '';
  const location = cleanLocation(locationPart);
  const salary = first(tr, /class="?ps-0 mb-0 text-salary"?[^>]*>([\s\S]*?)<\/p>/i);
  const tagsCell = first(tr, /class=cell-tags>([\s\S]*?)<\/td>/) ?? '';
  const postedAt = first(tr, /<time[^>]*datetime=["']([^"']+)["']/);
  const posted = postedAt ? new Date(postedAt.trim().replace(' ', 'T')) : null;
  const companyName = first(tr, /<h3[^>]*>([\s\S]*?)<\/h3>/);
  const age = first(tr, /<time[^>]*>([\s\S]*?)<\/time>/);
  return {
    id: Number(jobId),
    title: textOf(title),
    company: companyName ? textOf(companyName) : null,
    location: location || null,
    remote: /href="\/remote-jobs"/.test(locationPart) || /^remote$/i.test(location),
    salary: salary ? parseMoney(textOf(salary)) : null,
    tags: [...tagsCell.matchAll(/href="\/([^"/]+)-jobs"/g)].map((m) => tagSlug(m[1])).slice(0, 10),
    posted_at: posted && !Number.isNaN(posted.getTime()) ? posted.toISOString() : null,
    age: age ? textOf(age) : null,
    url: ORIGIN + href,
  };
}

function hasNextPage(html, page) {
  const href = first(html, /<a[^>]+href=["']([^"']*[?&]page=\d+[^"']*)["'][^>]*\brel=["']?next\b/i);
  if (!href) return false;
  return Number(new URL(href, ORIGIN).searchParams.get('page')) === page + 1;
}

export default {
  id: 'web3.career--~get_company_jobs',
  provider: 'web3.career',
  name: 'List jobs at a company',
  description:
    'Returns the open jobs of one Web3 company, paginated. Take company_slug from get_web3_companies. Unknown slugs still answer 200 with company null and an empty jobs list, so check count.',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~get_company_jobs',
  input: {
    type: 'object',
    additionalProperties: false,
    required: ['company_slug'],
    properties: {
      company_slug: {
        description:
          'The URL slug of the company (e.g., binance, crypto-com, coinbase). Available from get_web3_companies results.',
        type: 'string',
      },
      page: {
        description: 'Page number for pagination.',
        type: 'integer',
        minimum: 1,
      },
    },
  },
  run: async (input = {}) => {
    const slug = slugOf(input.company_slug);
    const page = pageOf(input.page);
    const html = await web3Html(`/web3-companies/${slug}?page=${page}`);

    // Profile headings are "X Careers" or "X Jobs"; the origin also renders that
    // shape for slugs that do not exist, so only a page with job rows proves it.
    const h1 = textOf(first(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i) ?? '');
    const jobs = (html.match(JOB_ROW) ?? []).map(parseJobRow).filter(Boolean);
    const name = jobs.length ? (h1.match(/^(.+?)\s+(?:careers|jobs)$/i)?.[1] ?? null) : null;
    const company = jobs.length
      ? { ...(name ? { name } : {}), slug, url: `${ORIGIN}/web3-companies/${slug}` }
      : null;

    return { company, page, count: jobs.length, has_more: hasNextPage(html, page), jobs };
  },
};
