import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createRemote, hashBytes, reuseImages, type ManifestPhoto } from '../scripts/reuse';

const good = Buffer.from('finished image');
const files: Record<string, Buffer> = {
  '/generated/thumbs/9139/RR (1).webp': good,
  '/generated/thumbs/9139/RR (2).webp': Buffer.from('<!doctype html> not an image')
};
let server: http.Server;
let url = '';
let dir = '';
let requests = 0;

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reuse-'));
  server = http.createServer((request, response) => {
    requests += 1;
    const body = files[decodeURIComponent(new URL(request.url!, 'http://x').pathname)];
    response.statusCode = body ? 200 : 404;
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await fs.rm(dir, { recursive: true, force: true });
});

const entry = (file: string): ManifestPhoto => ({
  source: 'abc', width: 1, height: 1, palette: [],
  images: { thumbs: { path: `generated/thumbs/9139/${file}`, hash: hashBytes(good) } } as ManifestPhoto['images']
});

test('downloads a finished image and keeps it, then uses the local copy', async () => {
  assert.equal(await reuseImages(entry('RR (1).webp'), dir, createRemote(url)), true);
  assert.deepEqual(await fs.readFile(path.join(dir, 'generated/thumbs/9139/RR (1).webp')), good);
  const count = requests;
  assert.equal(await reuseImages(entry('RR (1).webp'), dir, createRemote(url)), true);
  assert.equal(requests, count);
});

test('refuses an image whose contents do not match', async () => {
  assert.equal(await reuseImages(entry('RR (2).webp'), dir, createRemote(url)), false);
  await assert.rejects(fs.access(path.join(dir, 'generated/thumbs/9139/RR (2).webp')));
});

test('gives up on a site that keeps failing instead of trying every photograph', async () => {
  const remote = createRemote(url);
  const count = requests;
  for (let index = 0; index < 20; index += 1) {
    assert.equal(await reuseImages(entry(`missing-${index}.webp`), dir, remote), false);
  }
  assert.ok(requests - count <= 5, `${requests - count} requests`);
});
