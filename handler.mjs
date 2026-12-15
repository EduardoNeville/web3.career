// Registry for the free web3.career stand-in, in the shape of Openoid's
// src/free-data.mjs: one PROVIDER row, one ENDPOINTS row per catalog entry, and
// HANDLERS keyed by handler id.
//
// Every handler reads one public HTML page from web3.career and returns typed
// rows. robots.txt disallows only /metrics*, which none of them touch.
import getCompanyJobs from './endpoints/get_company_jobs.mjs';
import getIntelligenceReport from './endpoints/get_intelligence_report.mjs';
import getJobDetail from './endpoints/get_job_detail.mjs';
import getJobListings from './endpoints/get_job_listings.mjs';
import getJobsByTag from './endpoints/get_jobs_by_tag.mjs';
import getRemoteJobs from './endpoints/get_remote_jobs.mjs';
import getWeb3Companies from './endpoints/get_web3_companies.mjs';
import getWeb3Salaries from './endpoints/get_web3_salaries.mjs';
import searchJobs from './endpoints/search_jobs.mjs';

export const PROVIDER = {
  id: 'web3.career',
  name: 'Web3 Career',
  description:
    'Free stand-in for the paid web3.career API: Web3 and crypto job listings, remote and tag filters, company job pages, salary tables and the market intelligence report, scraped from the public site. No key required.',
  url: 'https://web3.career',
  docs_url: 'https://web3.career/web3-jobs-api',
};

// BRIEF.md order, which is also the catalog order.
const MODULES = [
  getCompanyJobs,
  getIntelligenceReport,
  getJobDetail,
  getJobListings,
  getJobsByTag,
  getRemoteJobs,
  getWeb3Companies,
  getWeb3Salaries,
  searchJobs,
];

export const ENDPOINTS = MODULES.map(({ run, ...row }) => row);

export const HANDLERS = Object.fromEntries(MODULES.map((row) => [row.id, row.run]));
