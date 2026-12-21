import { describe, expect, it } from 'vitest';
import { removeName } from '../netlify/functions/lib/moderate';
import { finishedRun, harness, TOKEN_A, TOKEN_B } from './helpers';

describe('removing a name', () => {
  it('takes it off every board, frees it, and asks its holder for a new one', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2), token: TOKEN_A, name: 'Rude Name' });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type'), token: TOKEN_A, name: 'Rude Name' });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), token: TOKEN_B, name: 'Bea' });

    const r = await removeName(h.kv, 'rude-name');
    expect(r).toEqual({
      name: 'rude-name',
      freed: true,
      boards: ['board/sayings-type/all', 'board/sayings-type/week/2026-W52', 'board/texts-type/all', 'board/texts-type/week/2026-W52'],
    });
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toMatchObject([{ name: 'Bea' }]);
    expect((await h.call('POST', '/api/me', { token: TOKEN_A })).body).toEqual({ name: null, best: { 'sayings-type': 2, 'texts-type': 1 } });
    // The name is free for anyone.
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), token: TOKEN_B, name: 'Rude Name' })).status).toBe(200);
  });

  it('says when a name was on no board, and refuses an empty one', async () => {
    const h = harness();
    expect(await removeName(h.kv, 'Nobody')).toEqual({ name: 'Nobody', boards: [], freed: false });
    await expect(removeName(h.kv, ' - ')).rejects.toThrow('Give the name');
  });
});
