import { web3Html, textOf, parseMoney, pageOf, ORIGIN } from '../lib.mjs';

// Listing table attributes are written both quoted and bare on web3.career,
// so every lookup has to tolerate both forms.
const bareAttr = (html, name) => {
  const m = String(html).match(new RegExp(`\\b${name}=("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[2] ?? m[3] ?? m[4]) : null;
};

// Text of the <td> whose class list starts with `cls`, minus its markup.
const cellText = (row, cls) => {
  const at = row.search(new RegExp(`\\bclass=("|')?${cls}\\b`, 'i'));
  if (at < 0) return null;
  const body = row.slice(row.indexOf('>', at) + 1, row.indexOf('</td>', at));
  return textOf(body) || null;
};

const locationOf = (row) => {
  const at = row.search(/<span[^>]*\bclass=("|')?job-location-mobile\b/i);
  if (at < 0) return '';
  const rest = row.slice(at);
  const open = rest.match(/^<span[^>]*>/i)[0];
  const body = rest.slice(open.length, rest.indexOf('</td>'));
  return textOf(body.replace(/<span[^>]*\bjob-loc-pin\b[^>]*>[\s\S]*?<\/span>/gi, ' '))
    .replace(/\s+,/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
};

// Tag anchors point at the canonical route, so the slug is the stable spelling.
const tagsOf = (row) => {
  const at = row.search(/\bclass=("|')?cell-tags\b/i);
  if (at < 0) return [];
  const body = row.slice(at, row.indexOf('</td>', at));
  const seen = new Set();
  for (const m of body.matchAll(/href=("|')?\/([a-z0-9][a-z0-9+._-]*)-jobs("|')?[^>]*>/gi)) {
    seen.add(m[2].toLowerCase());
  }
  return [...seen];
};

const isoOf = (raw) => {
  const d = new Date(String(raw).trim().replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

// One TR per job row; sponsor banners and the header row carry no data-jobid.
// forceRemote marks every row remote for routes that are filtered upstream.
export function parseJobRows(html, { forceRemote = false } = {}) {
  const rows = String(html).match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const jobs = [];
  const seen = new Set();
  for (const row of rows) {
    const open = row.match(/^<tr[^>]*>/i)[0];
    const rawId = bareAttr(open, 'data-jobid');
    if (!rawId || !/^\d+$/.test(rawId)) continue;
    const id = Number(rawId);
    if (seen.has(id)) continue;
    const title = textOf(row.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] ?? '');
    const company = textOf(row.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? '');
    const path = row.match(/href=("|')?(\/[^"'\s>]+\/\d+)("|')?/i)?.[2]
      ?? row.match(/tableTurboRowClick\(event,\s*'([^']+)'\)/)?.[1];
    if (!title || !path) continue;
    const time = row.match(/<time[^>]*\bdatetime=("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/time>/i);
    const location = locationOf(row);
    const tags = tagsOf(row);
    seen.add(id);
    jobs.push({
      id,
      title,
      company,
      location,
      remote: forceRemote || /^remote\b/i.test(location) || tags.includes('remote'),
      salary: parseMoney(cellText(row, 'cell-salary')),
      tags,
      posted_at: time ? isoOf(time[2] ?? time[3] ?? time[4]) : null,
      age: time ? (textOf(time[5]) || null) : null,
      url: path.startsWith('http') ? path : ORIGIN + path,
    });
  }
  return jobs;
}

// has_more is read off the route's own rel=next link, never inferred from count.
export function hasNextPage(html, page) {
  for (const m of String(html).matchAll(/<a[^>]*\brel=("|')?next\b[^>]*>/gi)) {
    const href = bareAttr(m[0], 'href');
    if (!href) continue;
    const next = Number(new URL(href, ORIGIN).searchParams.get('page'));
    if (next === page + 1) return true;
  }
  return false;
}

export default {
  id: 'web3.career--~get_job_listings',
  provider: 'web3.career',
  name: 'List job postings',
  description: 'Fetch general job listings from the homepage with pagination. Returns Web3 job postings including title, company, location, salary, tags, and posting date. Results are ordered by recency.',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~get_job_listings',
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
    const html = await web3Html(`/?page=${page}`);
    const jobs = parseJobRows(html);
    return { page, count: jobs.length, has_more: hasNextPage(html, page), jobs };
  },
};
