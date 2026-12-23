/** A scheduled function: tidies the store every hour (lib/cleanup.ts). */
import { getStore } from '@netlify/blobs';
import type { Config } from '@netlify/functions';
import { cleanup } from './lib/cleanup';
import { BlobsKV } from './lib/store';

export default async (): Promise<Response> => {
  const kv = new BlobsKV(getStore({ name: 'autocomplete-mess', consistency: 'strong' }));
  const done = await cleanup(kv, new Date());
  const left = done.left ? `; ${done.left} keys left for the next run (time ran out, or a batch failed)` : '';
  const unlisted = done.unlisted.length ? `; not reached: ${done.unlisted.join(', ')}` : '';
  console.log(`cleanup: removed ${done.rates} hourly counters, ${done.weeks} old weekly boards, ${done.runs} runs, ${done.notes} notes of moved records, ${done.players} players and ${done.seen} records of sentences unused for 12 months${done.failed ? `; ${done.failed} keys in batches that failed, left for the next run` : ''}${left}${unlisted}`);
  return new Response(null, { status: 204 });
};

export const config: Config = {
  schedule: '@hourly',
};
