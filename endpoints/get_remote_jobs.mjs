import { web3Html, pageOf } from '../lib.mjs';
import { parseJobRows, hasNextPage } from './get_job_listings.mjs';

export default {
  id: 'web3.career--~get_remote_jobs',
  provider: 'web3.career',
  name: 'List remote jobs',
  description: 'Fetch remote-only job listings with pagination. Filters to positions explicitly tagged as remote work opportunities.',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~get_remote_jobs',
  input: {
    type: 'object',
    additionalProperties: false,
    properties: {
      page: {
        description: 'Page number for pagination.',
        type: 'integer',
      },
    },
  },
  run: async (input = {}) => {
    const page = pageOf(input.page);
    const html = await web3Html(`/remote-jobs?page=${page}`);
    const jobs = parseJobRows(html, { forceRemote: true });
    return { page, count: jobs.length, has_more: hasNextPage(html, page), jobs };
  },
};
