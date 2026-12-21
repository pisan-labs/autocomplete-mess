import { describe, expect, it } from 'vitest';
import { closeLimit, distance, judge, normalize } from '../netlify/functions/lib/match';

const bird = {
  answer: 'A bird in the hand is worth two in the bush',
  mess: 'A bard on the band if worry tow in the brush',
};

describe('normalize', () => {
  it('ignores case, punctuation, apostrophes and extra spaces', () => {
    expect(normalize("  Don't  count your CHICKENS... ")).toBe('dont count your chickens');
    expect(normalize('Don’t')).toBe('dont');
    expect(normalize('well-known')).toBe('well known');
    expect(normalize('salt & pepper')).toBe('salt and pepper');
  });

  it('treats British and American spellings alike', () => {
    expect(normalize('The colour grey')).toBe(normalize('The color gray'));
    expect(normalize('Fortune favours the bold')).toBe('fortune favors the bold');
  });

  it('treats numbers up to twelve as digits or words alike, and a few everyday spellings', () => {
    expect(normalize('Moved to 3 oclock')).toBe(normalize("Moved to three o'clock"));
    expect(normalize('ok, Mum, it was cancelled')).toBe('okay mom it was canceled');
    expect(normalize('13')).toBe('13');
  });

  it('folds compatibility forms (full-width letters)', () => {
    expect(normalize('ＡＢＣ')).toBe('abc');
  });

  it('gives an empty string for punctuation only', () => {
    expect(normalize('?!  ...')).toBe('');
  });
});

describe('distance', () => {
  it('counts inserts, deletes and substitutions', () => {
    expect(distance('kitten', 'sitting')).toBe(3);
    expect(distance('', 'abc')).toBe(3);
    expect(distance('abc', 'abc')).toBe(0);
  });

  it('stops early above the limit, answering limit + 1', () => {
    expect(distance('aaaaaaaa', 'bbbbbbbb', 2)).toBe(3);
    expect(distance('a', 'abcdef', 2)).toBe(3);
  });
});

describe('closeLimit', () => {
  it('is about one slip per dozen letters, between 1 and 3', () => {
    expect(closeLimit(5)).toBe(1);
    expect(closeLimit(24)).toBe(2);
    expect(closeLimit(43)).toBe(3);
    expect(closeLimit(400)).toBe(3);
  });
});

describe('judge', () => {
  it('accepts the answer however it is capitalised or punctuated', () => {
    expect(judge('a bird in the hand is worth two in the bush', bird, true)).toBe('correct');
    expect(judge('A bird, in the hand, is worth two in the bush!', bird, true)).toBe('correct');
  });

  it('accepts another listed wording', () => {
    const rome = { answer: 'Rome was not built in a day', accept: ["Rome wasn't built in a day"], mess: 'Rime wad nit quilt in a dad' };
    expect(judge('rome wasnt built in a day', rome, true)).toBe('correct');
  });

  it('calls a slip or two close, while the retry is unused', () => {
    expect(judge('A bird in the hand is worth two in the bushh', bird, true)).toBe('close');
    expect(judge('A bird in the hand is wroth two in the bush', bird, true)).toBe('close');
  });

  it('calls the same slip wrong once the retry is used', () => {
    expect(judge('A bird in the hand is worth two in the bushh', bird, false)).toBe('wrong');
  });

  it('never calls the mess retyped close, however few its slips', () => {
    const near = { answer: 'Better late than never', mess: 'Better late then never' };
    expect(judge('better late then never', near, true)).toBe('wrong');
  });

  it('calls a different sentence wrong, and an empty guess wrong', () => {
    expect(judge('Birds of a feather flock together', bird, true)).toBe('wrong');
    expect(judge('   ', bird, true)).toBe('wrong');
  });

  it('measures close against the listed wordings too', () => {
    const rome = { answer: 'Rome was not built in a day', accept: ["Rome wasn't built in a day"], mess: 'Rime wad nit quilt in a dad' };
    expect(judge('rome wasnt built in a dy', rome, true)).toBe('close');
  });
});
