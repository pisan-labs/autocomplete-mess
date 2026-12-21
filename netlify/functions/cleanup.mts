/** A scheduled function: tidies the store once a day (lib/cleanup.ts). */
import { getStore } from '@netlify/blobs';
import type { Config } from '@netlify/functions';
import { cleanup } from './lib/cleanup';
import { BlobsKV } from './lib/store';

export default async (): Promise<Response> => {
  const kv = new BlobsKV(getStore({ name: 'autocomplete-mess', consistency: 'strong' }));
  const counts = await cleanup(kv, new Date());
  console.log(`cleanup: removed ${counts.runs} runs, ${counts.rates} rate counters, ${counts.weeks} old weekly boards`);
  return new Response(null, { status: 204 });
};

export const config: Config = {
  schedule: '@daily',
};
