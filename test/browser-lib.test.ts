import { describe, expect, it } from 'vitest';
import { ApiError, httpApi, OFFLINE } from '../src/lib/api';
import { localState } from '../src/lib/local';

function recorder(reply: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const send = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return reply(String(url), init ?? {});
  }) as typeof fetch;
  return { calls, api: httpApi(send) };
}

describe('the API client', () => {
  it('posts JSON to each address, with the token where an identity is needed', async () => {
    const { calls, api } = recorder(() => Response.json({ ok: true }));
    await api.start('texts-pick');
    await api.guess('r', 'hello');
    await api.choose('r', 2);
    await api.giveUp('r');
    await api.score('r', 'Ada', { token: 't', session: null });
    await api.me({ token: 't', session: null });
    await api.forget({ token: 't', session: null });
    await api.board('sayings-type', 'week');
    expect(calls.map((c) => [c.url, c.init.method, c.init.body ?? null])).toEqual([
      ['/api/runs', 'POST', '{"mode":"texts-pick"}'],
      ['/api/runs/guess', 'POST', '{"runId":"r","guess":"hello"}'],
      ['/api/runs/guess', 'POST', '{"runId":"r","choice":2}'],
      ['/api/runs/give-up', 'POST', '{"runId":"r"}'],
      ['/api/scores', 'POST', '{"runId":"r","name":"Ada","token":"t"}'],
      ['/api/me', 'POST', '{"token":"t"}'],
      ['/api/forget', 'POST', '{"token":"t"}'],
      ['/api/board?mode=sayings-type&period=week', 'GET', null],
    ]);
    expect((calls[0].init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it('sends the session as a bearer token when signed in', async () => {
    const { calls, api } = recorder(() => Response.json({}));
    await api.me({ token: 't', session: 'sess' });
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer sess');
  });

  it('turns an error answer into an ApiError with its plain-words message', async () => {
    const { api } = recorder(() => Response.json({ error: 'name-taken', message: 'Someone else has that name.' }, { status: 409 }));
    const err = await api.score('r', 'Ada', { token: 't', session: null }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'name-taken', message: 'Someone else has that name.' });
  });

  it('copes with an error page that is not JSON, a reply that is not JSON, and no network', async () => {
    const html = recorder(() => new Response('<h1>502</h1>', { status: 502 }));
    await expect(html.api.start('sayings-type')).rejects.toMatchObject({ status: 502, code: 'http', message: 'Something went wrong. Please try again.' });
    const odd = recorder(() => new Response('ok', { status: 200 }));
    await expect(odd.api.start('sayings-type')).rejects.toMatchObject({ code: 'bad-reply' });
    const down = httpApi((async () => Promise.reject(new TypeError('offline'))) as typeof fetch);
    await expect(down.start('sayings-type')).rejects.toMatchObject({ code: 'offline', message: OFFLINE });
  });
});

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe('what the device remembers', () => {
  it('makes a 43-character token once and keeps it', () => {
    const s = memoryStorage();
    const local = localState(s, (n) => new Uint8Array(n).fill(7));
    const t = local.token();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(local.token()).toBe(t);
    expect(localState(s).token()).toBe(t);
  });

  it('replaces a damaged token', () => {
    const s = memoryStorage();
    s.setItem('acm:token', 'nonsense');
    expect(localState(s, (n) => new Uint8Array(n)).token()).toBe('A'.repeat(43));
  });

  it('keeps the name, the best per mode and the last mode', () => {
    const local = localState(memoryStorage());
    expect([local.name(), local.best('texts-pick'), local.lastMode()]).toEqual([null, 0, null]);
    local.setName('Ada');
    local.setBest('texts-pick', 7);
    local.setLastMode('texts-pick');
    expect([local.name(), local.best('texts-pick'), local.best('sayings-type'), local.lastMode()]).toEqual(['Ada', 7, 0, 'texts-pick']);
  });

  it('forgets everything and starts a new player', () => {
    const s = memoryStorage();
    const local = localState(s);
    const t = local.token();
    local.setName('Ada');
    local.setBest('sayings-type', 3);
    local.forget();
    expect(local.name()).toBeNull();
    expect(local.best('sayings-type')).toBe(0);
    expect(local.token()).not.toBe(t);
  });

  it('falls back to memory when storage is blocked or missing', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    for (const store of [blocked, null]) {
      const local = localState(store);
      const t = local.token();
      expect(local.token()).toBe(t);
      local.setName('Ada');
      expect(local.name()).toBe('Ada');
      local.forget();
      expect(local.name()).toBeNull();
    }
  });
});
