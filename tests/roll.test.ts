import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { commonValue, rollFromFiles, rollSlug, rollToFiles, type Labels } from '../src/admin/roll';
import { mergeLabels } from '../src/lib/photos';

const galleries = path.join(import.meta.dirname, '../public/content/galleries');
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const frame = (file: string, labels: Labels) => ({ file, labels });

test('saving an existing roll without edits changes no label, title, cover or description', () => {
  for (const slug of fs.readdirSync(galleries)) {
    const dir = path.join(galleries, slug);
    const gallery = readJson(path.join(dir, 'gallery.json'));
    const photos = readJson(path.join(dir, 'photos.json'));
    const files = fs.readdirSync(dir).filter((file) => file.endsWith('.jpg'));
    const saved = rollToFiles(rollFromFiles(gallery, photos, files));

    const { defaults, ...details } = saved.gallery;
    assert.deepEqual(details, gallery, slug);
    for (const file of Object.keys(photos)) {
      const labels = files.includes(file) ? mergeLabels(defaults, saved.photos[file]) : saved.photos[file];
      assert.deepEqual(labels, photos[file], `${slug}/${file}`);
    }
  }
});

test('labels shared by the whole roll are written once', () => {
  const { gallery, photos } = rollToFiles({
    title: '2492', cover: 'RR (2).jpg', featured: false, frames: [
      frame('RR (1).jpg', { camera: 'Zenit 11', film: 'APX 400', takenOn: 'June 2026', location: 'Rīga', country: 'Latvia' }),
      frame('RR (2).jpg', { camera: 'Zenit 11', film: 'APX 400', takenOn: 'June 2026', location: 'Bagheria', country: 'Italy', caption: ' ' })
    ]
  });
  assert.deepEqual(gallery, {
    title: '2492',
    description: 'A June 2026 roll photographed in Rīga and Bagheria.',
    location: 'Latvia & Italy',
    date: 'June 2026',
    featured: false,
    cover: 'RR (2).jpg',
    defaults: { camera: 'Zenit 11', film: 'APX 400', takenOn: '2026-06' }
  });
  assert.deepEqual(photos, {
    'RR (1).jpg': { location: 'Rīga', country: 'Latvia' },
    'RR (2).jpg': { location: 'Bagheria', country: 'Italy' }
  });
});

test('a new place updates the summary, unrelated edits keep a hand-written one', () => {
  const gallery = { title: '1', description: 'Written by hand.', location: 'Sigulda, Latvia', date: '2008', cover: 'a 1.jpg' };
  const labels = { 'a 1.jpg': { location: 'Sigulda', country: 'Latvia', takenOn: '2008' } };
  const roll = rollFromFiles(gallery, labels, ['a 1.jpg']);
  roll.frames[0].labels.film = 'APX 400';
  assert.equal(rollToFiles(roll).gallery.description, 'Written by hand.');
  roll.frames[0].labels.location = 'Cēsis';
  assert.equal(rollToFiles(roll).gallery.description, 'A 2008 roll photographed in Cēsis.');
  assert.equal(rollToFiles(roll).gallery.location, 'Cēsis, Latvia');
});

test('periods read naturally', () => {
  const period = (...dates: string[]) => rollToFiles({
    title: 'x', cover: '', featured: false, frames: dates.map((takenOn, index) => frame(`${index}.jpg`, { takenOn }))
  }).gallery.date;
  assert.equal(period('2026-06', '2026-07'), 'June—July 2026');
  assert.equal(period('2025-12', '2026-01'), 'December 2025—January 2026');
  assert.equal(period('2026-06-01', '2026-06-12'), 'June 2026');
  assert.equal(period('2008', '2011'), '2008—2011');
  assert.equal(period('2025', '2025-12'), '2025');
  assert.equal(period(''), '');
});

test('a removed cover falls back to the first frame', () => {
  assert.equal(rollToFiles({ title: 'x', cover: 'gone.jpg', featured: false, frames: [frame('1.jpg', {})] }).gallery.cover, '1.jpg');
});

test('commonValue tells same, empty and mixed apart', () => {
  const frames = [frame('1.jpg', { film: 'APX 400', lens: '' }), frame('2.jpg', { film: 'Foma' })];
  assert.equal(commonValue([frames[0]], 'film'), 'APX 400');
  assert.equal(commonValue(frames, 'lens'), '');
  assert.equal(commonValue(frames, 'film'), undefined);
});

test('roll addresses are safe and keep the lab number readable', () => {
  assert.equal(rollSlug('0149DR'), '0149DR');
  assert.equal(rollSlug(' Vasara Rīgā #2 '), 'Vasara-Riga-2');
  assert.equal(rollSlug('../..'), '');
});

test('a description that came with the scans survives labelling, facts are still worked out', () => {
  const roll = rollFromFiles({ title: '1', description: 'By hand.' }, {}, ['a 1.jpg']);
  roll.frames[0].labels = { location: 'Cēsis', country: 'Latvia', takenOn: 'May 2026' };
  const { gallery } = rollToFiles(roll);
  assert.equal(gallery.description, 'By hand.');
  assert.equal(gallery.location, 'Cēsis, Latvia');
  assert.equal(gallery.date, 'May 2026');
});
