// Static report page: title, article body text, verbatim statistic lines and the
// embedded Google Slides URL. The article lives in the single `trix-content` div;
// we stop before the trailing "Find Jobs" call-to-action block.
import { ORIGIN, first, htmlToText, textOf, web3Html } from '../lib.mjs';

const PATH = '/learn-web3/web3-intelligence-report';
const MAX_STATISTICS = 40;
// Percentage, "3-10x" multiplier, or a count such as 80,000 / 15,900+ (bare years excluded).
const PERCENT = /\d+(?:\.\d+)?\s?%/;
const MULTIPLE = /\b\d+(?:\.\d+)?(?:-\d+)?\s?x\b/i;
const COUNT = /\b\d{1,3}(?:,\d{3})+\+?|\b\d{3,}\+?|\b\d+\+/g;
const YEAR = /^(?:19|20)\d\d$/;

function statLine(line) {
  if (PERCENT.test(line) || MULTIPLE.test(line)) return true;
  return [...line.matchAll(COUNT)].some((m) => !YEAR.test(m[0]));
}

function articleBody(html) {
  const at = html.indexOf('class=trix-content');
  if (at < 0) return '';
  const start = html.lastIndexOf('<', at);
  const stops = ['Find Jobs', '<hr class="mt-5 mb-5">']
    .map((marker) => html.indexOf(marker, start))
    .filter((i) => i > -1);
  return html
    .slice(start, stops.length ? Math.min(...stops) : undefined)
    .replace(/<span class=attachment__(?:name|size)>[\s\S]*?<\/span>/g, ' ');
}

export default {
  id: 'web3.career--~get_intelligence_report',
  provider: 'web3.career',
  name: 'Get market intelligence report',
  description:
    'Fetch the Web3 Career Intelligence Report content and statistics. Returns the report title, full text content, key statistical findings, and a link to the embedded Google Slides presentation. This is a single static report page.',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~get_intelligence_report',
  input: { type: 'object', additionalProperties: true, properties: {} },
  run: async () => {
    const html = await web3Html(PATH);
    const content = htmlToText(articleBody(html));
    const statistics = content.split('\n').filter(statLine).slice(0, MAX_STATISTICS);
    const src = first(html, /<iframe[^>]*\bsrc=["']([^"']+)["']/i);
    let slides_url = null;
    if (src) {
      try {
        const u = new URL(src, ORIGIN);
        if (u.protocol === 'https:') slides_url = u.href;
      } catch {
        slides_url = null;
      }
    }
    return {
      title: textOf(first(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i) ?? first(html, /<title[^>]*>([\s\S]*?)<\/title>/i) ?? ''),
      url: `${ORIGIN}${PATH}`,
      content,
      statistics,
      slides_url,
    };
  },
};
