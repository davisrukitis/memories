import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { groupScans, readFiles, type Entry } from '../src/admin/intake';

const entry = (path: string, text = 'scan'): Entry => ({ path, read: async () => new Blob([text]) });

test('a lab order becomes one group per roll, in frame order', async () => {
  const groups = await groupScans([
    entry('0144/2492/RR (10).jpg'), entry('0144/2492/RR (2).jpg'), entry('0144/2493/RR (1).JPG'),
    entry('0144/2493/notes.txt'), entry('0144/2492/.DS_Store')
  ]);
  assert.deepEqual(groups.map((group) => [group.name, group.scans.map((scan) => scan.name)]), [
    ['2492', ['RR (2).jpg', 'RR (10).jpg']],
    ['2493', ['RR (1).jpg']]
  ]);
});

test('junk that macOS adds to zips is ignored', async () => {
  const groups = await groupScans([entry('0149DR/RR (1).jpg'), entry('__MACOSX/0149DR/._RR (1).jpg'), entry('0149DR/._RR (1).jpg')]);
  assert.deepEqual(groups.map((group) => group.scans.length), [1]);
});

test('awkward file names become safe and stay unique', async () => {
  const [group] = await groupScans([entry('r/Cēsis #1.jpg'), entry('r/a.png'), entry('r/a.jpg'), entry('r/100%.jpeg')]);
  assert.deepEqual(group.scans.map((scan) => scan.name).sort(), ['100-.jpg', 'Cesis -1.jpg', 'a-2.jpg', 'a.jpg']);
});

test('labels found next to the scans are used', async () => {
  const [group] = await groupScans([
    entry('2492/RR (1).JPG'), entry('2492/RR (2).jpg'),
    entry('2492/gallery.json', '{"title":"Summer","description":"By hand.","featured":true,"cover":"RR (2).jpg","defaults":{"camera":"Zenit 11"}}'),
    entry('2492/photos.json', '{"RR (1).jpg":{"location":"Rīga"}}'),
    entry('2492/broken.json', '{')
  ]);
  assert.equal(group.gallery.title, 'Summer');
  assert.equal(group.gallery.description, 'By hand.');
  assert.equal(group.gallery.featured, true);
  assert.equal(group.cover, 'RR (2).jpg');
  assert.deepEqual(group.scans.map((scan) => scan.labels), [{ camera: 'Zenit 11', location: 'Rīga' }, { camera: 'Zenit 11' }]);
});

test('a zip is opened, and loose scans in it take the name of the zip', async () => {
  const zip = new ZipWriter(new BlobWriter('application/zip'));
  await zip.add('RR (1).jpg', new TextReader('one'));
  await zip.add('2493/RR (1).jpg', new TextReader('two'));
  const file = new File([await zip.close()], '0149DR.zip');
  const groups = await groupScans(await readFiles([file]));
  assert.deepEqual(groups.map((group) => group.name), ['0149DR', '2493']);
  assert.equal(await (await groups[1].scans[0].read()).text(), 'two');
});

test('a roll number written without quotes is still a title', async () => {
  const [group] = await groupScans([entry('a/RR (1).jpg'), entry('a/gallery.json', '{"title":2492}')]);
  assert.equal(group.gallery.title, '2492');
});
