/**
 * Removes a name from every leaderboard of the live site (DEPLOY.md,
 * "Removing a name"). Run from a clone of this repository, after npm ci:
 *
 *   NETLIFY_SITE_ID=<site id> NETLIFY_AUTH_TOKEN=<personal access token> \
 *     npm run remove-name -- "The Name"
 *
 * It prints what it removed. Nothing else in the store changes.
 */
import { getStore } from '@netlify/blobs';
import { removeName } from '../netlify/functions/lib/moderate';
import { BlobsKV } from '../netlify/functions/lib/store';

const name = process.argv[2];
const siteID = process.env.NETLIFY_SITE_ID;
const token = process.env.NETLIFY_AUTH_TOKEN;
if (!name || !siteID || !token) {
  console.error('Usage: NETLIFY_SITE_ID=... NETLIFY_AUTH_TOKEN=... npm run remove-name -- "The Name"');
  process.exit(2);
}
const kv = new BlobsKV(getStore({ name: 'autocomplete-mess', siteID, token, consistency: 'strong' }));
const r = await removeName(kv, name);
console.log(r.boards.length ? `Removed "${r.name}" from: ${r.boards.join(', ')}.` : `"${r.name}" was on no board.`);
console.log(r.freed ? 'The name is free again.' : 'The name was not reserved.');
