import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareRolls, isScanner, mergeLabels, photoKeys, photoTitle } from '../src/lib/photos';

test('titles use the place and the frame number', () => {
  assert.equal(photoTitle('RR (1).jpg', { location: 'Sigulda' }), 'Sigulda, 01');
  assert.equal(photoTitle('RR (12).jpg', {}), 'Frame 12');
  assert.equal(photoTitle('portrait.jpg', { location: 'Rīga' }), 'Rīga');
  assert.equal(photoTitle('blue_door.jpg', {}), 'Blue Door');
  assert.equal(photoTitle('RR (1).jpg', { alt: 'My own title', location: 'Sigulda' }), 'My own title');
});

test('photo keys are short, readable and unique within a roll', () => {
  assert.deepEqual(photoKeys(['RR (1).jpg', 'RR (2).jpg']), ['rr-1', 'rr-2']);
  assert.deepEqual(photoKeys(['RR (1).jpg', 'RR-1.jpg', 'Cēsis.png']), ['rr-1', 'rr-1-2', 'cesis']);
  assert.deepEqual(photoKeys(['###.jpg']), ['photo']);
});

test('a scanner is not a camera', () => {
  assert.equal(isScanner('Multiple Frame Scanner FS'), true);
  assert.equal(isScanner('NORITSU KOKI EZ Controller'), true);
  assert.equal(isScanner('FUJI PHOTO FILM CO., LTD. SP-3000'), true);
  assert.equal(isScanner('EPSON Perfection V600'), true);
  assert.equal(isScanner('Canon EOS 30'), false);
  assert.equal(isScanner('OLYMPUS SP-550UZ'), false);
  assert.equal(isScanner('FUJIFILM X100V'), false);
  assert.equal(isScanner(undefined), false);
});

test('newest rolls come first, featured before everything', () => {
  const roll = (title: string, latest: string, featured = false) => ({ title, latest, featured });
  const sorted = [
    roll('8869', '2008'), roll('0085', '2025'), roll('9138', '2025-12'), roll('6465', '2025-12'),
    roll('6468', '2026-07'), roll('blank', ''), roll('pinned', '2011', true)
  ].sort(compareRolls).map((item) => item.title);
  assert.deepEqual(sorted, ['pinned', '6468', '6465', '9138', '0085', '8869', 'blank']);
});

test('missing values never wipe out the labels of the whole roll', () => {
  assert.deepEqual(
    mergeLabels({ camera: 'Zenit 11', film: 'APX 400' }, { camera: undefined, iso: 400 }, undefined, { film: '' }),
    { camera: 'Zenit 11', film: '', iso: 400 }
  );
});
