import fs from 'node:fs/promises';
import path from 'node:path';
import { glob } from 'tinyglobby';

const root = process.cwd();
const contentDir = path.join(root, 'public', 'content', 'galleries');
const supported = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'tif', 'tiff', 'heic', 'heif'];

type Metadata = {
  alt?: string;
  caption?: string;
  location?: string;
  country?: string;
  takenOn?: string;
  camera?: string;
  lens?: string;
  film?: string;
  scanner?: string;
  focalLength?: string | number;
  aperture?: string | number;
  shutterSpeed?: string | number;
  iso?: string | number;
  latitude?: string | number;
  longitude?: string | number;
  altitude?: string | number;
};

type PhotoMap = Record<string, Metadata>;

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function argValue(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const requestedGallery = argValue('--gallery');
  const entries = await fs.readdir(contentDir, { withFileTypes: true });
  const galleryNames = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !requestedGallery || name === requestedGallery);

  if (requestedGallery && galleryNames.length === 0) {
    throw new Error(`Gallery "${requestedGallery}" was not found in public/content/galleries.`);
  }

  for (const gallery of galleryNames) {
    const galleryDir = path.join(contentDir, gallery);
    const metadataFile = path.join(galleryDir, 'photos.json');
    const existing = await readJson<PhotoMap>(metadataFile, {});
    const files = await glob(`**/*.{${supported.join(',')}}`, {
      cwd: galleryDir,
      onlyFiles: true,
      caseSensitiveMatch: false,
      dot: false
    });

    for (const file of files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      if (!(file in existing)) existing[file.replace(/\\/g, '/')] = {};
    }

    await fs.writeFile(metadataFile, `${JSON.stringify(existing, null, 2)}\n`);
    console.log(`${gallery}: ${files.length} image entries in photos.json`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
