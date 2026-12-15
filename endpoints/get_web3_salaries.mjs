// Average web3 salaries by role, from the four salary tables on /web3-salaries.
// Each table is preceded by its section heading; the last table on the page is
// "Latest Web3 jobs with salaries" (job cards, not salary rows) and is skipped.
import { ORIGIN, parseMoney, textOf, web3Html } from '../lib.mjs';

const PATH = '/web3-salaries';
const ROW_SLUG = /href="\/web3-salaries\/([^"?#]+)"/;

function headingAbove(gap) {
  const found = [...gap.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => textOf(m[2])).filter(Boolean);
  return found.length ? found[found.length - 1] : null;
}

function parseSalaries(html) {
  const roles = [];
  let cursor = 0;
  for (const table of html.matchAll(/<table[\s\S]*?<\/table>/gi)) {
    const category = headingAbove(html.slice(cursor, table.index));
    cursor = table.index + table[0].length;
    for (const row of table[0].matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
      const slug = row[0].match(ROW_SLUG)?.[1];
      if (!slug) continue;
      const cells = [...row[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => textOf(c[1]));
      if (!cells.length) continue;
      const role = cells[0];
      if (!role) continue;
      roles.push({
        role,
        slug,
        url: `${ORIGIN}${PATH}/${slug}`,
        ...(category ? { category } : {}),
        average_salary: parseMoney(cells[1]),
        min_salary: parseMoney(cells[2]),
        max_salary: parseMoney(cells[3]),
      });
    }
  }
  return roles;
}

export default {
  id: 'web3.career--~get_web3_salaries',
  provider: 'web3.career',
  name: 'Get Web3 salaries',
  description:
    'Fetch average salaries for various Web3 roles. Returns a list of roles with their average salary and a link to the role\'s detail page.',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~get_web3_salaries',
  input: { type: 'object', additionalProperties: true, properties: {} },
  run: async () => {
    const roles = parseSalaries(await web3Html(PATH));
    return { count: roles.length, roles };
  },
};
