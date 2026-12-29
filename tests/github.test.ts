import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createGitHub, MaybePublishedError } from '../src/admin/github';
import { publishRolls } from '../src/admin/publish';

type Handler = (body: any, call: number) => { status?: number; body?: unknown } | Error;

/** A small stand-in for the parts of the GitHub API the page uses. */
function fakeGitHub(overrides: Record<string, Handler> = {}) {
  const calls: Array<{ route: string; body: any }> = [];
  const counts = new Map<string, number>();
  const defaults: Record<string, Handler> = {
    'GET ': () => ({ body: { size: 327374 } }),
    'POST /git/blobs': (_, call) => ({ status: 201, body: { sha: `blob${call}` } }),
    'GET /git/ref/heads/main': (_, call) => ({ body: { object: { sha: `head${call}` } } }),
    'GET /git/commits': () => ({ body: { tree: { sha: 'basetree' } } }),
    'GET /git/trees/basetree?recursive=1': () => ({ body: { truncated: false, tree: archive } }),
    'POST /git/trees': () => ({ status: 201, body: { sha: 'newtree' } }),
    'POST /git/commits': (_, call) => ({ status: 201, body: { sha: `commit${call}` } }),
    'PATCH /git/refs/heads/main': () => ({ body: {} })
  };
  const handlers = { ...defaults, ...overrides };
  const fetch = async (url: string, init: RequestInit = {}) => {
    const place = url.replace(/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/?]+/, '').replace(/^(\/git\/commits)\/.*/, '$1');
    const route = `${init.method ?? 'GET'} ${place}`;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ route, body });
    counts.set(route, (counts.get(route) ?? 0) + 1);
    const result = handlers[route]?.(body, counts.get(route)!) ?? { status: 404, body: { message: 'Not Found' } };
    if (result instanceof Error) throw result;
    return new Response(JSON.stringify(result.body ?? {}), { status: result.status ?? 200 });
  };
  const waits: number[] = [];
  const github = createGitHub('key', { fetch: fetch as typeof globalThis.fetch, wait: async (ms) => { waits.push(ms); } });
  return { github, calls, waits, count: (route: string) => counts.get(route) ?? 0 };
}

const root = 'public/content/galleries';
/** What is on GitHub at the moment of publishing. */
let archive: Array<{ type: string; path: string; sha: string }> = [];
beforeEach(() => { archive = []; });

const newRoll = () => ({
  slug: '2492', isNew: true, title: '2492', cover: 'RR (1).jpg', featured: false,
  frames: [1, 2, 3].map((number) => ({ file: `RR (${number}).jpg`, labels: { film: 'APX 400' }, blob: new Blob([`scan ${number}`]), sha: undefined as string | undefined }))
});

test('a roll is published as one commit with its photographs and labels', async () => {
  const { github, calls, count } = fakeGitHub();
  const progress: string[] = [];
  assert.equal(await publishRolls(github, [newRoll()], (done, total) => progress.push(`${done}/${total}`)), 'commit1');
  assert.equal(count('PATCH /git/refs/heads/main'), 1);
  assert.equal(progress.at(-1), '3/3');

  const tree = calls.find((call) => call.route === 'POST /git/trees')!.body;
  const place = `${root}/2492`;
  assert.equal(tree.base_tree, 'basetree');
  assert.deepEqual(tree.tree.map((item: any) => item.path), [
    `${place}/RR (1).jpg`, `${place}/RR (2).jpg`, `${place}/RR (3).jpg`, `${place}/gallery.json`, `${place}/photos.json`
  ]);
  assert.equal(JSON.parse(tree.tree[3].content).defaults.film, 'APX 400');
  const commit = calls.find((call) => call.route === 'POST /git/commits')!.body;
  assert.deepEqual(commit, { message: 'Add roll 2492 (3 photographs)', tree: 'newtree', parents: ['head1'] });
  const blob = calls.find((call) => call.route === 'POST /git/blobs')!.body;
  assert.deepEqual(blob, { content: Buffer.from('scan 1').toString('base64'), encoding: 'base64' });
});

test('when the archive changed meanwhile, the commit is rebuilt on top and never forced', async () => {
  const { github, calls } = fakeGitHub({
    'PATCH /git/refs/heads/main': (_, call) => (call === 1 ? { status: 422, body: { message: 'Update is not a fast forward' } } : { body: {} })
  });
  assert.equal(await publishRolls(github, [newRoll()], () => {}), 'commit2');
  const commits = calls.filter((call) => call.route === 'POST /git/commits');
  assert.deepEqual(commits.map((call) => call.body.parents[0]), ['head1', 'head2']);
  assert.ok(calls.filter((call) => call.route.startsWith('PATCH')).every((call) => call.body.force === false));
});

test('after a failure, trying again uploads only what is missing', async () => {
  let broken = true;
  const { github, count } = fakeGitHub({
    'POST /git/blobs': (body, call) => (broken && Buffer.from(body.content, 'base64').toString() === 'scan 3'
      ? { status: 400, body: { message: 'Nope' } } : { status: 201, body: { sha: `blob${call}` } })
  });
  const roll = newRoll();
  await assert.rejects(publishRolls(github, [roll], () => {}), /Nope/);
  assert.equal(count('PATCH /git/refs/heads/main'), 0);
  broken = false;
  const before = count('POST /git/blobs');
  await publishRolls(github, [roll], () => {});
  assert.equal(count('POST /git/blobs') - before, 1);
});

test('short network drops and rate limits are waited out', async () => {
  const { github, waits } = fakeGitHub({
    'POST /git/blobs': (_, call) => (call === 1 ? new TypeError('Failed to fetch')
      : call === 2 ? { status: 403, body: { message: 'You have exceeded a secondary rate limit.' } }
        : { status: 201, body: { sha: 'ok' } })
  });
  assert.equal(await github.upload(new Blob(['x'])), 'ok');
  assert.ok(waits.some((ms) => ms >= 60_000));
});

test('a key that cannot write is refused at sign-in, before any labelling is done', async () => {
  const readOnly = fakeGitHub({ 'POST /git/blobs': () => ({ status: 403, body: { message: 'Resource not accessible by personal access token' } }) });
  await assert.rejects(readOnly.github.check(), /cannot add photographs/i);
  const wrong = fakeGitHub({ 'GET ': () => ({ status: 401, body: { message: 'Bad credentials' } }) });
  await assert.rejects(wrong.github.check(), /did not accept/i);
});

const editedRoll = () => ({
  slug: '9139', isNew: false, title: '9139', cover: 'RR (1).jpg', featured: false,
  loaded: { slug: '9139', files: ['RR (1).jpg', 'RR (2).jpg'], gallerySha: 'g1', photosSha: 'p1' },
  frames: [{ file: 'RR (1).jpg', labels: { film: 'APX 400' } }]
});
const onGitHub = (photosSha = 'p1', files = ['RR (1).jpg', 'RR (2).jpg']) => [
  ...files.map((file) => ({ type: 'blob', path: `${root}/9139/${file}`, sha: file })),
  { type: 'blob', path: `${root}/9139/gallery.json`, sha: 'g1' },
  { type: 'blob', path: `${root}/9139/photos.json`, sha: photosSha }
];

test('editing a roll rewrites labels, deletes removed frames and uploads nothing', async () => {
  archive = onGitHub();
  const { github, calls, count } = fakeGitHub();
  await publishRolls(github, [editedRoll()], () => {});
  assert.equal(count('POST /git/blobs'), 0);
  const { tree } = calls.find((call) => call.route === 'POST /git/trees')!.body;
  assert.deepEqual(tree[0], { path: `${root}/9139/RR (2).jpg`, mode: '100644', type: 'blob', sha: null });
  assert.equal(calls.find((call) => call.route === 'POST /git/commits')!.body.message, 'Update roll 9139');
});

test('labels changed on another device are not overwritten', async () => {
  archive = onGitHub('p2');
  const { github, count } = fakeGitHub();
  await assert.rejects(publishRolls(github, [editedRoll()], () => {}), /9139 was changed/);
  assert.equal(count('PATCH /git/refs/heads/main'), 0);
});

test('a new roll never replaces one that was added meanwhile', async () => {
  archive = [{ type: 'blob', path: `${root}/2492/RR (1).jpg`, sha: 'x' }];
  const { github, count } = fakeGitHub();
  await assert.rejects(publishRolls(github, [newRoll()], () => {}), /2492 was added/);
  assert.equal(count('PATCH /git/refs/heads/main'), 0);
});

test('a frame that is already gone is not deleted twice', async () => {
  archive = onGitHub('p1', ['RR (1).jpg']);
  const { github, calls } = fakeGitHub();
  await publishRolls(github, [editedRoll()], () => {});
  const { tree } = calls.find((call) => call.route === 'POST /git/trees')!.body;
  assert.ok(tree.every((item: any) => item.sha !== null));
});

test('a key that stops working says what to do', async () => {
  const { github } = fakeGitHub({ 'POST /git/blobs': () => ({ status: 401, body: { message: 'Bad credentials' } }) });
  await assert.rejects(github.upload(new Blob(['x'])), /did not accept this key/);
});

test('the archive listing holds rolls and image files only', async () => {
  const { github } = fakeGitHub({
    'GET /git/trees/basetree?recursive=1': () => ({ body: { truncated: false, tree: [
      { type: 'blob', path: 'README.md', sha: 'r' }, { type: 'tree', path: `${root}/9139`, sha: 't' },
      { type: 'blob', path: `${root}/9139/RR (10).jpg`, sha: 'a' }, { type: 'blob', path: `${root}/9139/RR (2).jpg`, sha: 'b' },
      { type: 'blob', path: `${root}/9139/gallery.json`, sha: 'g' }, { type: 'blob', path: `${root}/9139/photos.json`, sha: 'p' }
    ] } })
  });
  assert.deepEqual(await github.readArchive(), [{ slug: '9139', files: ['RR (2).jpg', 'RR (10).jpg'], gallerySha: 'g', photosSha: 'p' }]);
});

test('when the last answer gets lost, the page does not claim the roll is unpublished', async () => {
  const { github } = fakeGitHub({ 'PATCH /git/refs/heads/main': () => new TypeError('Failed to fetch') });
  await assert.rejects(publishRolls(github, [newRoll()], () => {}), MaybePublishedError);
});
