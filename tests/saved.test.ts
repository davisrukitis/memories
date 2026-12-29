import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { forgetRolls, recallRoll, rememberRolls } from '../src/admin/saved';

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); }
};
beforeEach(() => store.clear());

const roll = (title: string, size: number, film?: string) => ({
  title, cover: 'RR (1).jpg', isNew: true,
  frames: [1, 2].map((number) => ({ file: `RR (${number}).jpg`, size: size + number, labels: film ? { film } : {} }))
});

test('labels come back when the same scans are dropped again', () => {
  rememberRolls([roll('2492', 100, 'APX 400')], storage);
  const saved = recallRoll(roll('0144', 100).frames, storage);
  assert.equal(saved?.title, '2492');
  assert.deepEqual(saved?.labelsOf({ file: 'RR (2).jpg', size: 102 }), { film: 'APX 400' });
});

test('another roll with the same file names does not get them', () => {
  rememberRolls([roll('2492', 100, 'APX 400')], storage);
  assert.equal(recallRoll(roll('2494', 500).frames, storage), undefined);
});

test('later changes replace earlier ones, and publishing clears them', () => {
  rememberRolls([roll('2492', 100, 'APX 400'), roll('2494', 500, 'Foma')], storage);
  rememberRolls([roll('2492', 100, 'Fomapan 400')], storage);
  assert.deepEqual(recallRoll(roll('', 100).frames, storage)?.labelsOf({ file: 'RR (1).jpg', size: 101 }), { film: 'Fomapan 400' });
  forgetRolls([roll('2492', 100)], storage);
  assert.equal(recallRoll(roll('', 100).frames, storage), undefined);
  assert.ok(recallRoll(roll('', 500).frames, storage));
});

test('a roll without labels, or broken storage, is no problem', () => {
  rememberRolls([roll('2492', 100)], storage);
  assert.equal(recallRoll(roll('', 100).frames, storage), undefined);
  store.set([...store.keys()][0] ?? 'rukitis-photo-archive-upload-labels', '{broken');
  assert.equal(recallRoll(roll('', 100).frames, storage), undefined);
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); } };
  assert.doesNotThrow(() => rememberRolls([roll('2492', 100, 'x')], full));
});
