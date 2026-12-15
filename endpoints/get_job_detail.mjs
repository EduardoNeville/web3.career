// Job detail: one page, one request. The page carries its own JobPosting JSON-LD
// first in the document; every other JobPosting block on it describes a related
// listing, so only the first one is read.
import {
  ORIGIN, ToolError, assertCareerUrl, web3Html, textOf, htmlToText, decodeEntities,
  first, parseMoney,
} from '../lib.mjs';

const MAX_DESCRIPTION = 60_000;

const iso = (raw) => {
  if (!raw) return null;
  const d = new Date(String(raw).trim());
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const absolute = (pathOrUrl) => {
  try {
    return new URL(String(pathOrUrl), ORIGIN).href;
  } catch {
    return null;
  }
};

function jsonLdObjects(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(m[1]);
      out.push(...(Array.isArray(parsed) ? parsed : [parsed]));
    } catch {
      // A malformed block is not a reason to fail the whole page.
    }
  }
  return out;
}

const UNIT = { YEAR: 'year', MONTH: 'month', WEEK: 'week', DAY: 'day', HOUR: 'hour' };

// `raw` stays the page's own wording only when it agrees with the JSON-LD numbers;
// some listings display an estimate that contradicts baseSalary.
function salaryFromJsonLd(base, visible) {
  const value = base?.value ?? base;
  const min = Number(value?.minValue ?? value?.value ?? NaN);
  const max = Number(value?.maxValue ?? value?.minValue ?? value?.value ?? NaN);
  if (!Number.isFinite(min) && !Number.isFinite(max)) return null;
  const lo = Number.isFinite(min) ? Math.round(min) : null;
  const hi = Number.isFinite(max) ? Math.round(max) : lo;
  const currency = base?.currency ? String(base.currency).toUpperCase() : null;
  const unit = value?.unitText ? UNIT[String(value.unitText).toUpperCase()] ?? null : null;
  const raw = visible && visible.min === lo && visible.max === hi
    ? visible.raw
    : [currency, lo, hi !== lo ? `- ${hi}` : '', unit ? `/ ${unit}` : ''].filter(Boolean).join(' ');
  return { raw, currency, min: lo, max: hi, period: unit };
}

function addressText(addr) {
  if (!addr) return null;
  const parts = [addr.addressLocality, addr.addressRegion, addr.addressCountry]
    .map((p) => String(p ?? '').trim())
    .filter(Boolean);
  const unique = parts.filter((p, i) => parts.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i);
  return unique.length ? unique.join(', ') : null;
}

export default {
  id: 'web3.career--~get_job_detail',
  provider: 'web3.career',
  name: 'Get job detail',
  description: 'Fetch full details for a single web3.career job listing by URL: title, company, full description text, salary range, application link, remote flag and tags.',
  price_micros: 0,
  category: 'data',
  tags: ['jobs', 'lead-generation', 'web3-career', 'free', 'no-markup'],
  handler: 'web3.career--~get_job_detail',
  input: {
    type: 'object',
    additionalProperties: false,
    required: ['url'],
    properties: {
      url: {
        type: 'string',
        format: 'uri',
        minLength: 1,
        description: 'The full URL of the job listing on web3.career (e.g., https://web3.career/senior-fullstack-engineer-backend-focus-rugsdotfun/150325).',
      },
    },
  },
  run: async (input) => {
    const url = assertCareerUrl(input?.url);
    const idMatch = url.pathname.match(/\/(\d+)\/?$/);
    // Listing pages carry the same JobPosting blocks, with no id of their own.
    if (!idMatch) throw new ToolError('invalid_input', 'url must be a job listing URL of the form /<slug>/<id>');
    const html = await web3Html(url.href);

    const ld = jsonLdObjects(html).find((o) => String(o?.['@type'] ?? '').includes('JobPosting'));
    if (!ld) throw new ToolError('not_found', `no JobPosting data at ${url.href}`);

    // The sidebar (apply button, company link, compensation, location) is the
    // block between the description column and the related-jobs table.
    const sideStart = html.search(/col-12 col-md-4/);
    const tableStart = sideStart < 0 ? -1 : html.indexOf('<table', sideStart);
    const sidebar = sideStart < 0 ? '' : html.slice(sideStart, tableStart < 0 ? undefined : tableStart);

    const h1 = textOf(first(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i) ?? '');
    const title = String(ld.title ?? '').trim() || h1.replace(/^.*?\bis hiring an?\s+/i, '').trim() || null;

    const company = String(ld.hiringOrganization?.name ?? '').trim()
      || textOf(first(sidebar, /href="\/web3-companies\/[^"]*"[^>]*>([\s\S]*?)<\/a>/i) ?? '')
      || null;

    const companyPath = first(sidebar, /href="(\/web3-companies\/[^"?#]+)"/i);
    const company_url = companyPath ? absolute(companyPath) : null;

    const visibleComp = first(sidebar, /Compensation:\s*([^<]+)/i);
    const visibleParsed = parseMoney(visibleComp ? decodeEntities(visibleComp) : null);
    const salary = ld.baseSalary ? salaryFromJsonLd(ld.baseSalary, visibleParsed) : visibleParsed;

    const bodyStart = html.indexOf('trix-content');
    let description = '';
    if (bodyStart >= 0) {
      const cut = html.lastIndexOf('<', bodyStart);
      const end = sideStart > cut ? sideStart : html.length;
      description = htmlToText(html.slice(cut, end));
    }
    if (!description) description = decodeEntities(String(ld.description ?? '')).trim();
    const truncated = description.length > MAX_DESCRIPTION;
    if (truncated) description = description.slice(0, MAX_DESCRIPTION);

    // "Anywhere" is what remote listings put in their JSON-LD address; the header
    // line ("Location: Remote") says more in that case.
    const ldLocation = addressText(ld.jobLocation?.address);
    const visibleLocation = first(sidebar, /Location:\s*([^<]+)/i);
    const location = (ldLocation && !/^anywhere$/i.test(ldLocation) ? ldLocation : null)
      || (visibleLocation ? decodeEntities(visibleLocation).replace(/\s+/g, ' ').trim() : null);

    const applyPath = first(html, /href="(\/i\/[^"?#]+)"/i);
    const apply_url = applyPath ? absolute(applyPath) : null;

    const employmentType = Array.isArray(ld.employmentType)
      ? ld.employmentType.join(', ')
      : (ld.employmentType ? String(ld.employmentType) : null);

    const tags = [];
    for (const m of html.matchAll(/<span[^>]*\bmy-badge-secondary\b[^>]*>[\s\S]{0,200}?href="\/([^"/?#]+)-jobs"/gi)) {
      if (!tags.includes(m[1])) tags.push(m[1]);
    }

    return {
      id: Number(idMatch[1]),
      url: url.href,
      title,
      company,
      company_url,
      description,
      truncated,
      salary,
      apply_url,
      posted_at: iso(ld.datePosted),
      valid_through: iso(ld.validThrough),
      employment_type: employmentType,
      remote: String(ld.jobLocationType ?? '').toUpperCase().includes('TELECOMMUTE')
        || /remote/i.test(location ?? ''),
      location,
      tags,
    };
  },
};
