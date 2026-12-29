import { site } from '../site';

/**
 * All storage goes through this file. To move the photographs somewhere else one
 * day (Cloudflare R2, for example), replace it and point the build at the new place.
 */

export const contentRoot = 'public/content/galleries';

export type Change = { path: string; sha: string | null } | { path: string; content: string };
export type ArchiveRoll = { slug: string; files: string[]; gallerySha?: string; photosSha?: string };
export type GitHub = ReturnType<typeof createGitHub>;

type Options = {
  fetch?: typeof globalThis.fetch;
  wait?: (milliseconds: number) => Promise<void>;
};

class GitHubError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** The connection dropped at the very last step, so GitHub may or may not have saved the commit. */
export class MaybePublishedError extends Error {
  constructor() {
    super('The connection dropped while saving. It may already be published: reload this page to check.');
  }
}

async function toBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function createGitHub(token: string, options: Options = {}) {
  const request = options.fetch ?? globalThis.fetch.bind(globalThis);
  const wait = options.wait ?? ((milliseconds) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); }));
  const { owner, name, branch } = site.repository;
  const root = `https://api.github.com/repos/${owner}/${name}`;

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const canRetry = attempt < 5;
      let response: Response;
      try {
        response = await request(`${root}${path}`, {
          method,
          // GitHub lets browsers cache answers for a minute, which would hide a commit made just now.
          cache: 'no-store',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
          },
          body: body === undefined ? undefined : JSON.stringify(body)
        });
      } catch {
        if (!canRetry) throw new Error('No connection to GitHub. Check the internet connection and try again.');
        await wait(1000 * 2 ** attempt);
        continue;
      }
      if (response.ok) return await response.json() as T;

      if (response.status === 401) {
        throw new GitHubError(401, 'GitHub did not accept this key. It may have expired or been copied only in part.');
      }
      const { message = '' } = await response.json().catch(() => ({})) as { message?: string };
      const limited = response.status === 429 || (response.status === 403 && /rate limit/i.test(message));
      if (canRetry && (limited || response.status >= 500)) {
        await wait(limited ? 60_000 : 1000 * 2 ** attempt);
        continue;
      }
      throw new GitHubError(response.status, `GitHub: ${message || `error ${response.status}`}`);
    }
  }

  // GitHub allows about 80 uploads a minute. Spacing them out keeps large batches from being paused.
  let nextUpload = Promise.resolve();
  function uploadTurn() {
    const turn = nextUpload;
    nextUpload = turn.then(() => wait(800));
    return turn;
  }

  const createBlob = async (blob: Blob) =>
    (await call<{ sha: string }>('POST', '/git/blobs', { content: await toBase64(blob), encoding: 'base64' })).sha;

  const readHead = async () => {
    const head = (await call<{ object: { sha: string } }>('GET', `/git/ref/heads/${branch}`)).object.sha;
    const tree = (await call<{ tree: { sha: string } }>('GET', `/git/commits/${head}`)).tree.sha;
    return { head, tree };
  };

  const listRolls = async (treeSha: string): Promise<ArchiveRoll[]> => {
    const listing = await call<{ truncated: boolean; tree: Array<{ type: string; path: string; sha: string }> }>(
      'GET', `/git/trees/${treeSha}?recursive=1`
    );
    if (listing.truncated) throw new Error('The archive has grown too large for GitHub to list. See "Growing later" in the README.');

    const rolls = new Map<string, ArchiveRoll>();
    for (const item of listing.tree) {
      if (item.type !== 'blob' || !item.path.startsWith(`${contentRoot}/`)) continue;
      const [slug, ...rest] = item.path.slice(contentRoot.length + 1).split('/');
      const file = rest.join('/');
      if (!file) continue;
      const roll = rolls.get(slug) ?? { slug, files: [] };
      rolls.set(slug, roll);
      if (file === 'gallery.json') roll.gallerySha = item.sha;
      else if (file === 'photos.json') roll.photosSha = item.sha;
      else if (!file.endsWith('.json')) roll.files.push(file);
    }
    for (const roll of rolls.values()) roll.files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return [...rolls.values()];
  };

  return {
    /** Signs in. Writes a tiny unused object, so a read-only key fails here and not after labelling a roll. */
    async check() {
      try {
        const { size } = await call<{ size: number }>('GET', '');
        await createBlob(new Blob(['upload page access check']));
        return { usedKilobytes: size };
      } catch (error) {
        if (error instanceof GitHubError && (error.status === 403 || error.status === 404)) {
          throw new Error(`This key cannot add photographs. It needs access to ${owner}/${name} with "Contents: Read and write".`);
        }
        throw error;
      }
    },

    async readArchive() {
      return listRolls((await readHead()).tree);
    },

    async readJson<T>(sha: string): Promise<T> {
      const { content } = await call<{ content: string }>('GET', `/git/blobs/${sha}`);
      const bytes = Uint8Array.from(atob(content.replace(/\s/g, '')), (character) => character.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(bytes)) as T;
    },

    async upload(blob: Blob) {
      await uploadTurn();
      return createBlob(blob);
    },

    /**
     * One commit on top of whatever is there now. `prepare` gets the archive as it is at
     * that moment and throws if the changes would overwrite something newer.
     */
    async commit(message: string, prepare: (archive: ArchiveRoll[]) => Change[]) {
      for (let attempt = 1; ; attempt += 1) {
        const base = await readHead();
        const changes = prepare(await listRolls(base.tree));
        const tree = changes.map((change) => ({ ...change, mode: '100644', type: 'blob' }));
        const created = await call<{ sha: string }>('POST', '/git/trees', { base_tree: base.tree, tree });
        const commit = await call<{ sha: string }>('POST', '/git/commits', { message, tree: created.sha, parents: [base.head] });
        try {
          await call('PATCH', `/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
          return commit.sha;
        } catch (error) {
          if (!(error instanceof GitHubError)) throw new MaybePublishedError();
          const moved = (error.status === 422 || error.status === 409);
          if (!moved || attempt === 4) throw error;
        }
      }
    },

    /** Whether the version now on the site already includes a commit. */
    async includes(live: string, commit: string) {
      if (live === commit) return true;
      const { status } = await call<{ status: string }>('GET', `/compare/${commit}...${live}`);
      return status === 'ahead';
    }
  };
}
