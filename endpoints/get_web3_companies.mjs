// /web3-companies — the top-100 hiring companies table.
import { ORIGIN, first, pageOf, parseMoney, textOf, web3Html } from '../lib.mjs';

const COMPANY_ROW = /<tr\b[\s\S]*?<\/tr>/g;

// href and <h3> in the same anchor, so the industry tag links cannot be mistaken
// for the company link.
const NAME_LINK = /<a[^>]+href="\/web3-companies\/([^"/?#]+)"[^>]*>\s*<h3[^>]*>([\s\S]*?)<\/h3>/i;

function parseCompanyRow(tr) {
  const link = tr.match(NAME_LINK);
  if (!link) return null;
  const slug = link[1];
  const jobsCount = first(tr, /<p[^>]*>\s*([\d,]+)\s*<\/p>/);
  const salary = first(tr, /<p[^>]*>\s*([$€£¥][^<]*?)\s*<\/p>/);
  const posted = first(tr, /<p[^>]*>\s*(\d+\s*[a-z]+\s+ago)\s*<\/p>/i);
  const industry = first(tr, /<td>\s*<a[^>]+href="\/web3-companies\/tag\/[^"]+"[^>]*>([\s\S]*?)<\/a>/);
  return {
    rank: Number(first(tr, /<h2[^>]*>\s*(\d+)\s*<\/h2>/)) || null,
    name: textOf(link[2]),
    slug,
    url: `${ORIGIN}/web3-companies/${slug}`,
    industry: industry ? textOf(industry) || null : null,
    jobs_count: jobsCount ? Number(jobsCount.replace(/,/g, '')) : null,
    average_salary: salary ? parseMoney(salary) : null,
    last_job_posted: posted ? posted.replace(/\s+/g, ' ').trim() : null,
  };
}

// The table has no page links today (page=2 repeats page 1), so has_more stays
// false unless the origin starts publishing a page N+1 link.
function hasNextPage(html, page) {
  const href = first(html, /<a[^>]+href=["']([^"']*[?&]page=\d+[^"']*)["'][^>]*\brel=["']?next\b/i);
  if (!href) return false;
  return Number(new URL(href, ORIGIN).searchParams.get('page')) === page + 1;
}

export default {
  id: 'web3.career--~get_web3_companies',
  provider: 'web3.career',
  name: 'List Web3 companies',
  description:
    'Returns the Web3 companies hiring on web3.career with rank, industry, open job count, average yearly salary and last posting age. The slug and url feed get_company_jobs.',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~get_web3_companies',
  input: {
    type: 'object',
    additionalProperties: false,
    properties: {
      page: {
        description: 'Page number for pagination.',
        type: 'integer',
        minimum: 1,
      },
    },
  },
  run: async (input = {}) => {
    const page = pageOf(input.page);
    const html = await web3Html(`/web3-companies?page=${page}`);
    const companies = (html.match(COMPANY_ROW) ?? []).map(parseCompanyRow).filter(Boolean);
    return { page, count: companies.length, has_more: hasNextPage(html, page), companies };
  },
};
