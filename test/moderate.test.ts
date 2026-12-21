import { describe, expect, it } from 'vitest';
import { allowName, removeName } from '../netlify/functions/lib/moderate';
import { finishedRun, harness, TOKEN_A, TOKEN_B } from './helpers';

describe('removing a name', () => {
  it('takes it off every board, frees it, and asks its holder for a new one', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2, 'sayings-type', TOKEN_A), token: TOKEN_A, name: 'Rude Name' });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type', TOKEN_A), token: TOKEN_A, name: 'Rude Name' });
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'sayings-type', TOKEN_B), token: TOKEN_B, name: 'Bea' });

    const r = await removeName(h.kv, 'rude-name');
    expect(r).toEqual({
      name: 'rude-name',
      held: true,
      boards: ['board/sayings-type/all', 'board/sayings-type/week/2026-W52', 'board/texts-type/all', 'board/texts-type/week/2026-W52'],
    });
    expect((await h.call('GET', '/api/board?mode=sayings-type')).body.entries).toMatchObject([{ name: 'Bea' }]);
    expect((await h.call('POST', '/api/me', { token: TOKEN_A })).body).toEqual({ name: null, best: { 'sayings-type': 2, 'texts-type': 1 } });
  });

  it('keeps it refused: its holder’s browser sends it again, and anyone else tries it (AM.3)', async () => {
    const h = harness();
    await h.call('POST', '/api/scores', { runId: await finishedRun(h, 2), token: TOKEN_A, name: 'Rude Name' });
    await removeName(h.kv, 'Rude Name');
    for (const token of [TOKEN_A, TOKEN_B]) {
      const r = await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type', token), token, name: 'Rude Name' });
      expect(r.body.error, token).toBe('name-blocked');
    }
    expect((await h.call('GET', '/api/board?mode=texts-type')).body.entries).toEqual([]);
    // The holder picks another name, and that works.
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1, 'texts-type'), token: TOKEN_A, name: 'Polite' })).status).toBe(200);
  });

  it('lets the owner allow a removed name again', async () => {
    const h = harness();
    await removeName(h.kv, 'Fine After All');
    expect(await allowName(h.kv, 'fine-after-all')).toBe(true);
    expect(await allowName(h.kv, 'fine-after-all')).toBe(false);
    expect((await h.call('POST', '/api/scores', { runId: await finishedRun(h, 1), token: TOKEN_A, name: 'Fine After All' })).status).toBe(200);
    // A name someone holds is not "removed": allow leaves it alone.
    expect(await allowName(h.kv, 'Fine After All')).toBe(false);
    expect(await h.kv.get('name/fineafterall')).not.toBeNull();
    await expect(allowName(h.kv, ' - ')).rejects.toThrow('Give the name');
  });

  it('says when a name was on no board, and refuses an empty one', async () => {
    const h = harness();
    expect(await removeName(h.kv, 'Nobody')).toEqual({ name: 'Nobody', boards: [], held: false });
    await expect(removeName(h.kv, ' - ')).rejects.toThrow('Give the name');
  });
});
