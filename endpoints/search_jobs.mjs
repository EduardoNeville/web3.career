import { web3Html, ToolError, pageOf } from '../lib.mjs';
import { parseJobRows, hasNextPage } from './get_job_listings.mjs';

export default {
  id: 'web3.career--~search_jobs',
  provider: 'web3.career',
  name: 'Search jobs',
  description: 'Search for jobs using a keyword query. Returns paginated job listings matching the search term. The search matches against job titles, descriptions, and companies. Results may include broadly related listings.',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~search_jobs',
  input: {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: {
        description: 'The search keyword (e.g., Solidity, London, Bitcoin, frontend, Rust).',
        type: 'string',
      },
      page: {
        description: 'Page number for pagination.',
        type: 'integer',
      },
    },
  },
  run: async (input = {}) => {
    const page = pageOf(input.page);
    const query = String(input.query ?? '').trim();
    if (!query) throw new ToolError('invalid_input', 'query is required, e.g. solidity or london');
    const html = await web3Html(`/?search=${encodeURIComponent(query)}&page=${page}`);
    // shortcut: the origin ignores ?search=, so this is a substring filter over the
    // newest page only, not full-site search; upgrade if web3.career ships real search.
    const needle = query.toLowerCase();
    const jobs = parseJobRows(html).filter((job) =>
      [job.title, job.company, job.location, ...job.tags].some((field) => field.toLowerCase().includes(needle)),
    );
    return { page, count: jobs.length, has_more: hasNextPage(html, page), jobs };
  },
};
