import { web3Html, pageOf, tagSlug } from '../lib.mjs';
import { parseJobRows, hasNextPage } from './get_job_listings.mjs';

export default {
  id: 'web3.career--~get_jobs_by_tag',
  provider: 'web3.career',
  name: 'List jobs by tag',
  description: 'Fetch job listings filtered by a skill or category tag. Returns paginated results for the given tag. Each tag corresponds to a URL path segment on web3.career (e.g., "backend" maps to /backend-jobs).',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~get_jobs_by_tag',
  input: {
    type: 'object',
    additionalProperties: false,
    required: ['tag'],
    properties: {
      page: {
        description: 'Page number for pagination.',
        type: 'integer',
      },
      tag: {
        description: 'The skill or category tag to filter jobs by.',
        type: 'string',
      },
    },
  },
  run: async (input = {}) => {
    const page = pageOf(input.page);
    const tag = tagSlug(input.tag);
    const html = await web3Html(`/${tag}-jobs?page=${page}`);
    const jobs = parseJobRows(html);
    return { page, count: jobs.length, has_more: hasNextPage(html, page), jobs };
  },
};
