import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Every build starts from a fresh checkout, so without this each new roll would
 * reprocess the whole archive. The previous build publishes a manifest with
 * checksums; a photograph whose source has not changed takes its finished images
 * from the live site instead. Anything that does not match is processed again.
 */

/** Change this whenever an image size or quality setting changes. */
export const PIPELINE = '1';

export type ImageKind = 'thumbs' | 'previews' | 'full' | 'social';
export type ManifestPhoto = {
  source: string;
  width: number;
  height: number;
  palette: string[];
  images: Record<ImageKind, { path: string; hash: string }>;
};
export type Manifest<Place = unknown> = {
  pipeline: string;
  commit: string;
  photos: Record<string, ManifestPhoto>;
  places: Record<string, Place>;
};

export const hashBytes = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

export type Remote = { get(file: string, query?: string): Promise<Buffer | null> };

export function createRemote(baseUrl: string): Remote {
  let failuresInARow = 0;
  return {
    async get(file, query = '') {
      if (failuresInARow >= 3) return null;
      try {
        const url = `${baseUrl}/${file.split('/').map(encodeURIComponent).join('/')}${query}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = Buffer.from(await response.arrayBuffer());
        failuresInARow = 0;
        return body;
      } catch {
        failuresInARow += 1;
        return null;
      }
    }
  };
}

function usableManifest<Place>(text: string | undefined): Manifest<Place> | null {
  try {
    const manifest = JSON.parse(text ?? '') as Manifest<Place>;
    return manifest.pipeline === PIPELINE && manifest.photos ? manifest : null;
  } catch {
    return null;
  }
}

export async function readLocalManifest<Place>(file: string) {
  return usableManifest<Place>(await fs.readFile(file, 'utf8').catch(() => undefined));
}

export async function readRemoteManifest<Place>(remote: Remote, file: string) {
  return usableManifest<Place>((await remote.get(file))?.toString('utf8'));
}

/** Makes sure every finished image is on disk. False means the photograph has to be processed. */
export async function reuseImages(entry: ManifestPhoto, publicDir: string, remote: Remote | null) {
  const results = await Promise.all(Object.values(entry.images).map(async (image) => {
    const target = path.join(publicDir, image.path);
    const local = await fs.readFile(target).catch(() => null);
    if (local && hashBytes(local) === image.hash) return true;

    const downloaded = await remote?.get(image.path, `?v=${image.hash.slice(0, 8)}`);
    if (!downloaded || hashBytes(downloaded) !== image.hash) return false;
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, downloaded);
    return true;
  }));
  return results.every(Boolean);
}
