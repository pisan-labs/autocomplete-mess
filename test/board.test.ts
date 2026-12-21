import { describe, expect, it } from 'vitest';
import { asBoard, BOARD_KEEP, boardKey, isoWeek, rankOf, ranked, withMerged, withName, withoutPlayer, withScore, type StoredEntry } from '../netlify/functions/lib/board';

const E = (player: string, best: number, at = '2026-12-21T10:00:00Z', name = player.toUpperCase()): StoredEntry => ({ player, name, best, at });

describe('isoWeek', () => {
  it('numbers weeks from Monday, in the year of their Thursday', () => {
    expect(isoWeek(new Date('2026-12-21T00:00:00Z'))).toBe('2026-W52');
    expect(isoWeek(new Date('2026-12-27T23:59:59Z'))).toBe('2026-W52');
    expect(isoWeek(new Date('2026-12-28T00:00:00Z'))).toBe('2026-W53');
    expect(isoWeek(new Date('2027-01-03T12:00:00Z'))).toBe('2026-W53');
    expect(isoWeek(new Date('2027-01-04T00:00:00Z'))).toBe('2027-W01');
    expect(isoWeek(new Date('2024-12-30T00:00:00Z'))).toBe('2025-W01');
    expect(isoWeek(new Date('2021-01-03T00:00:00Z'))).toBe('2020-W53');
  });

  it('keys each mode and period apart', () => {
    expect(boardKey('texts-pick', 'all', '2026-W52')).toBe('board/texts-pick/all');
    expect(boardKey('texts-pick', 'week', '2026-W52')).toBe('board/texts-pick/week/2026-W52');
  });
});

describe('withScore', () => {
  it('adds a new player in rank order', () => {
    const b = withScore({ v: 1, entries: [E('a', 5)] }, E('b', 7));
    expect(ranked(b).map((e) => e.name)).toEqual(['B', 'A']);
  });

  it('raises a player only on a better streak', () => {
    const start = { v: 1, entries: [E('a', 5)] };
    expect(withScore(start, E('a', 5))).toBeUndefined();
    expect(withScore(start, E('a', 3))).toBeUndefined();
    expect(withScore(start, E('a', 6))?.entries).toEqual([E('a', 6)]);
  });

  it('renames a player whose streak is no better', () => {
    const b = withScore({ v: 1, entries: [E('a', 5, '2026-12-01T00:00:00Z')] }, E('a', 2, '2026-12-21T00:00:00Z', 'New'));
    expect(b?.entries).toEqual([{ player: 'a', name: 'New', best: 5, at: '2026-12-01T00:00:00Z' }]);
  });

  it('breaks a tie by who reached it first', () => {
    const b = withScore({ v: 1, entries: [E('late', 4, '2026-12-21T12:00:00Z')] }, E('early', 4, '2026-12-20T12:00:00Z'));
    expect(ranked(b).map((e) => e.name)).toEqual(['EARLY', 'LATE']);
  });

  it('keeps the top BOARD_KEEP and turns away a streak below them', () => {
    const full = { v: 1, entries: Array.from({ length: BOARD_KEEP }, (_, i) => E(`p${i}`, 10)) };
    expect(withScore(full, E('low', 1))).toBeUndefined();
    const b = withScore(full, E('high', 11));
    expect(b?.entries).toHaveLength(BOARD_KEEP);
    expect(b?.entries[0].player).toBe('high');
  });

  it('starts from an empty board when the stored one is absent or damaged', () => {
    expect(asBoard(null).entries).toEqual([]);
    expect(asBoard({ entries: 'no' }).entries).toEqual([]);
    expect(asBoard({ entries: [E('a', 1), { player: 'x' }] }).entries).toEqual([E('a', 1)]);
    expect(withScore(undefined, E('a', 1))?.entries).toEqual([E('a', 1)]);
  });
});

describe('the public view', () => {
  const b = { v: 1, entries: Array.from({ length: 25 }, (_, i) => E(`p${i}`, 30 - i)) };

  it('shows the top 20, ranked, without player ids', () => {
    const r = ranked(b);
    expect(r).toHaveLength(20);
    expect(r[0]).toEqual({ rank: 1, name: 'P0', best: 30, at: '2026-12-21T10:00:00Z' });
    expect(JSON.stringify(r)).not.toContain('player');
  });

  it('gives a rank only within the top shown', () => {
    expect(rankOf(b, 'p0')).toBe(1);
    expect(rankOf(b, 'p19')).toBe(20);
    expect(rankOf(b, 'p20')).toBeNull();
    expect(rankOf(b, 'nobody')).toBeNull();
  });
});

describe('removing and renaming', () => {
  const b = { v: 1, entries: [E('a', 3), E('b', 2)] };
  it('removes a player, or changes nothing when absent', () => {
    expect(withoutPlayer(b, 'a')?.entries).toEqual([E('b', 2)]);
    expect(withoutPlayer(b, 'z')).toBeUndefined();
  });
  it('renames a player, or changes nothing', () => {
    expect(withName(b, 'a', 'Ada')?.entries[0].name).toBe('Ada');
    expect(withName(b, 'a', 'A')).toBeUndefined();
    expect(withName(b, 'z', 'Zed')).toBeUndefined();
  });
});

describe('withMerged (a device joining an account)', () => {
  it('moves the device entry to the account under the account name', () => {
    const b = withMerged({ v: 1, entries: [E('dev', 4), E('x', 9)] }, 'dev', 'acc', 'Ada');
    expect(b?.entries).toEqual([E('x', 9), { player: 'acc', name: 'Ada', best: 4, at: '2026-12-21T10:00:00Z' }]);
  });

  it('keeps the better of the two when both are on the board; the earlier on a tie', () => {
    const better = withMerged({ v: 1, entries: [E('dev', 7), E('acc', 3)] }, 'dev', 'acc', 'Ada');
    expect(better?.entries).toEqual([{ player: 'acc', name: 'Ada', best: 7, at: '2026-12-21T10:00:00Z' }]);
    const tie = withMerged({ v: 1, entries: [E('dev', 3, '2026-12-02T00:00:00Z'), E('acc', 3, '2026-12-01T00:00:00Z')] }, 'dev', 'acc', 'Ada');
    expect(tie?.entries).toEqual([{ player: 'acc', name: 'Ada', best: 3, at: '2026-12-01T00:00:00Z' }]);
  });

  it('changes nothing when the device is not on the board', () => {
    expect(withMerged({ v: 1, entries: [E('acc', 3)] }, 'dev', 'acc', 'Ada')).toBeUndefined();
  });
});
