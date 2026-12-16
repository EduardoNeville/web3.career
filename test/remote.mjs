import assert from 'node:assert/strict';
import { parseJobRows } from '../endpoints/get_job_listings.mjs';

// Shape of a live /remote-jobs row whose remote tag sits behind the +6 badge.
const html = `
<table>
  <tr class="table-row" data-jobid="156884">
    <td class="job-listing-td">
      <h2 class="job-title"><a href="/remote-jobs/senior-solidity-engineer/156884">Senior Solidity Engineer</a></h2>
      <h3 class="company-name"><a href="/company/example-labs">Example Labs</a></h3>
      <span class="job-location-mobile"><span class="job-loc-pin"></span>United States</span>
    </td>
    <td class="cell-tags">
      <a href="/solidity-jobs">Solidity</a>
      <a href="/ethereum-jobs">Ethereum</a>
      <a href="/defi-jobs">DeFi</a>
      <span class="badge">+6</span>
    </td>
    <td class="cell-salary">$120k - $180k</td>
    <td class="cell-age"><time datetime="2026-12-14 10:00:00">2 days ago</time></td>
  </tr>
</table>`;

const parsed = parseJobRows(html);
assert.equal(parsed.length, 1);
assert.equal(parsed[0].location, 'United States');
assert.equal(parsed[0].tags.length, 3);
assert.equal(parsed[0].remote, false);

const forced = parseJobRows(html, { forceRemote: true });
assert.equal(forced.length, 1);
assert.equal(forced[0].remote, true);

console.log('remote ok');
