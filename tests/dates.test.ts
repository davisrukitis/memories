import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateToIso, formatDate, typedDate } from '../src/lib/dates';

test('dateToIso keeps only the precision it is given', () => {
  assert.equal(dateToIso('2025'), '2025');
  assert.equal(dateToIso('2025-12'), '2025-12');
  assert.equal(dateToIso('June 2026'), '2026-06');
  assert.equal(dateToIso('3 December 2025'), '2025-12-03');
  assert.equal(dateToIso('Dec 2025'), '2025-12');
  assert.equal(dateToIso('nonsense'), undefined);
  assert.equal(dateToIso(''), undefined);
  assert.equal(dateToIso('circa 2025'), '2025');
});

test('typedDate refuses what it cannot fully read, so a typo is noticed', () => {
  assert.equal(typedDate('June 2026'), '2026-06');
  assert.equal(typedDate('Jnue 2026'), undefined);
  assert.equal(typedDate('2026-13'), undefined);
});

test('formatDate writes dates the way the archive shows them', () => {
  assert.equal(formatDate('2026-06'), 'June 2026');
  assert.equal(formatDate('2025-12-03'), '3 December 2025');
  assert.equal(formatDate('2008'), '2008');
  assert.equal(formatDate(undefined), 'Unknown');
});
