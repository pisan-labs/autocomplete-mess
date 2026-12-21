/**
 * Removes a name from every leaderboard of the live site, and keeps it
 * refused (DEPLOY.md, "Removing a name"). Run from a clone of this
 * repository, after npm ci:
 *
 *   NETLIFY_SITE_ID=<site id> NETLIFY_AUTH_TOKEN=<personal access token> \
 *     npm run remove-name -- "The Name"
 *
 * To let a removed name be used again:
 *
 *   ... npm run remove-name -- --allow "The Name"
 *
 * It prints what it did. Nothing else in the store changes.
 */
import { getStore } from '@netlify/blobs';
import { allowName, removeName } from '../netlify/functions/lib/moderate';
import { BlobsKV } from '../netlify/functions/lib/store';

const allow = process.argv[2] === '--allow';
const name = process.argv[allow ? 3 : 2];
const siteID = process.env.NETLIFY_SITE_ID;
const token = process.env.NETLIFY_AUTH_TOKEN;
if (!name || !siteID || !token) {
  console.error('Usage: NETLIFY_SITE_ID=... NETLIFY_AUTH_TOKEN=... npm run remove-name -- [--allow] "The Name"');
  process.exit(2);
}
const kv = new BlobsKV(getStore({ name: 'autocomplete-mess', siteID, token, consistency: 'strong' }));
if (allow) {
  console.log((await allowName(kv, name)) ? `"${name}" can be used again.` : `"${name}" was not a removed name; nothing changed.`);
} else {
  const r = await removeName(kv, name);
  console.log(r.boards.length ? `Removed "${r.name}" from: ${r.boards.join(', ')}.` : `"${r.name}" was on no board.`);
  console.log(`${r.held ? 'Its holder was asked for a new name. ' : ''}The name can no longer be used; --allow lets it be used again.`);
}
