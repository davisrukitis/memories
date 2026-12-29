import fs from 'node:fs/promises';
import path from 'node:path';
import { glob } from 'tinyglobby';
import exifr from 'exifr';
import sharp from 'sharp';
import { dateToIso } from '../src/lib/dates';
import { compareRolls, isScanner, mergeLabels, photoKeys, photoTitle, titleize } from '../src/lib/photos';
import type { Gallery, Photo, PhotoMetadata } from '../src/lib/types';
import { site } from '../src/site';
import {
  createRemote,
  hashBytes,
  PIPELINE,
  readLocalManifest,
  readRemoteManifest,
  reuseImages,
  type ImageKind,
  type Manifest,
  type ManifestPhoto
} from './reuse';

const root = process.cwd();
const contentDir = path.join(root, 'public', 'content', 'galleries');
const publicDir = path.join(root, 'public');
const generatedDir = path.join(publicDir, 'generated');
const manifestName = 'archive-manifest.json';
const manifestFile = path.join(publicDir, manifestName);
const remote = process.env.GALLERY_REUSE === '0' ? null : createRemote(process.env.GALLERY_REUSE_URL ?? site.url);
const outputFile = path.join(root, 'src', 'generated', 'gallery-data.ts');
const geocodeCacheFile = path.join(root, 'public', 'content', 'geocoding-cache.json');
const geocodingEnabled = process.env.GALLERY_GEOCODE !== '0';
const nominatimEndpoint = 'https://nominatim.openstreetmap.org/search';
const nominatimUserAgent = process.env.GALLERY_GEOCODER_USER_AGENT ?? 'rukitis-photo-archive/1.0 (+https://gallery.rukitis.com)';
const supported = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'tif', 'tiff', 'heic', 'heif'];
const imageConcurrency = Math.max(1, Math.min(4, Number(process.env.GALLERY_CONCURRENCY ?? 4) || 4));

type Value = string | number | null | undefined;

type PhotoMetadataInput = {
  alt?: string;
  caption?: string;
  location?: string;
  country?: string;
  takenOn?: string;
  camera?: string;
  lens?: string;
  film?: string;
  scanner?: string;
  focalLength?: Value;
  aperture?: Value;
  shutterSpeed?: Value;
  iso?: Value;
  latitude?: Value;
  longitude?: Value;
  altitude?: Value;
};

type GalleryConfig = {
  title?: string;
  description?: string;
  cover?: string;
  date?: string;
  location?: string;
  country?: string;
  featured?: boolean;
  defaults?: PhotoMetadataInput;
};

type PhotosConfig = Record<string, PhotoMetadataInput>;

type ParsedExif = Record<string, unknown> | null;
type GeocodeCacheEntry = {
  latitude: number;
  longitude: number;
  displayName?: string;
  resolvedAt: string;
};
type GeocodeCache = Record<string, GeocodeCacheEntry>;

const normalizeSlash = (value: string) => value.replace(/\\/g, '/');

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  });

  await Promise.all(workers);
  return results;
}

const hasValue = (value: unknown) => value !== undefined && value !== null && value !== '';


function rgbToHex(r: number, g: number, b: number) {
  return `#${[r, g, b].map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`;
}

function rgbDistance(a: [number, number, number], b: [number, number, number]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

async function extractPalette(file: string): Promise<string[]> {
  const { data, info } = await sharp(file)
    .rotate()
    .resize(48, 48, { fit: 'cover', position: 'attention' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const channels = info.channels;
  const buckets = new Map<string, { count: number; r: number; g: number; b: number }>();

  for (let i = 0; i < data.length; i += channels) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const qR = Math.round(r / 24) * 24;
    const qG = Math.round(g / 24) * 24;
    const qB = Math.round(b / 24) * 24;
    const key = `${qR}:${qG}:${qB}`;
    const current = buckets.get(key);

    if (current) {
      current.count += 1;
      current.r += r;
      current.g += g;
      current.b += b;
    } else {
      buckets.set(key, { count: 1, r, g, b });
    }
  }

  const candidates = [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .map((bucket) => [bucket.r / bucket.count, bucket.g / bucket.count, bucket.b / bucket.count] as [number, number, number]);

  const selected: Array<[number, number, number]> = [];
  for (const candidate of candidates) {
    if (selected.every((color) => rgbDistance(color, candidate) >= 46)) selected.push(candidate);
    if (selected.length === 4) break;
  }

  if (selected.length === 0 && candidates[0]) selected.push(candidates[0]);
  return selected.map((color) => rgbToHex(color[0], color[1], color[2]));
}

function cleanString(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined;
  return String(value).trim() || undefined;
}

function cleanNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const direct = Number(value.trim());
    if (Number.isFinite(direct)) return direct;

    const dms = value.match(/(-?\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)?\D*(\d+(?:\.\d+)?)?\D*([NSEW])?/i);
    if (dms) {
      const degrees = Number(dms[1]);
      const minutes = Number(dms[2] || 0);
      const seconds = Number(dms[3] || 0);
      const sign = /[SW]/i.test(dms[4] || '') || degrees < 0 ? -1 : 1;
      return sign * (Math.abs(degrees) + minutes / 60 + seconds / 3600);
    }
  }
  return undefined;
}

function shutterToString(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined;
  if (typeof value === 'string') return value.trim() || undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (n < 1) return `1/${Math.round(1 / n)}`;
  return Number.isInteger(n) ? `${n}s` : `${Number(n.toFixed(2))}s`;
}

function apertureToString(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined;
  if (typeof value === 'string') return value.trim().replace(/^(?:f|ƒ)\s*\/?\s*/i, '') || undefined;
  const n = Number(value);
  return Number.isFinite(n) ? String(Number(n.toFixed(2))) : undefined;
}

function focalToString(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined;
  if (typeof value === 'string') return value.trim().replace(/\s*mm$/i, '') || undefined;
  const n = Number(value);
  return Number.isFinite(n) ? String(Number(n.toFixed(1))) : undefined;
}

function isoToString(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined;
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isFinite(n) ? String(Math.round(n)) : cleanString(value);
}

function altitudeToString(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined;
  if (typeof value === 'string') return value.trim().replace(/\s*m$/i, '') || undefined;
  const n = Number(value);
  return Number.isFinite(n) ? String(Number(n.toFixed(2))) : undefined;
}

function exifMetadata(exif: ParsedExif): PhotoMetadataInput {
  if (!exif) return {};
  const make = cleanString(exif.Make);
  const model = cleanString(exif.Model);
  const camera = model && make && model.toLowerCase().startsWith(make.toLowerCase())
    ? model
    : ([make, model].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim() || undefined);
  if (isScanner(camera)) return {};

  return {
    takenOn: dateToIso(exif.DateTimeOriginal ?? exif.CreateDate ?? exif.ModifyDate),
    camera,
    lens: cleanString(exif.LensModel ?? exif.Lens),
    focalLength: focalToString(exif.FocalLength ?? exif.FocalLengthIn35mmFormat),
    aperture: apertureToString(exif.FNumber ?? exif.ApertureValue),
    shutterSpeed: shutterToString(exif.ExposureTime),
    iso: isoToString(exif.ISO ?? exif.ISOSpeedRatings),
    latitude: cleanNumber(exif.latitude ?? exif.GPSLatitude),
    longitude: cleanNumber(exif.longitude ?? exif.GPSLongitude),
    altitude: altitudeToString(exif.GPSAltitude)
  };
}

function serializeMetadata(input: PhotoMetadataInput) {
  const metadata = {
    alt: cleanString(input.alt),
    caption: cleanString(input.caption),
    location: cleanString(input.location),
    country: cleanString(input.country),
    takenOn: dateToIso(input.takenOn),
    camera: cleanString(input.camera),
    lens: cleanString(input.lens),
    film: cleanString(input.film),
    scanner: cleanString(input.scanner),
    focalLength: focalToString(input.focalLength),
    aperture: apertureToString(input.aperture),
    shutterSpeed: shutterToString(input.shutterSpeed),
    iso: isoToString(input.iso),
    latitude: cleanNumber(input.latitude),
    longitude: cleanNumber(input.longitude),
    altitude: altitudeToString(input.altitude)
  };

  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => hasValue(value)));
}

async function parseExif(file: string): Promise<ParsedExif> {
  try {
    return await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: true,
      xmp: false,
      icc: false,
      iptc: false,
      jfif: false,
      ihdr: false,
      translateKeys: true,
      translateValues: true,
      reviveValues: true,
      sanitize: true,
      mergeOutput: true
    }) as ParsedExif;
  } catch {
    return null;
  }
}

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
let lastGeocodeRequestAt = 0;
let geocodeQueue: Promise<void> = Promise.resolve();
const geocodeFailures = new Set<string>();
const geocodeInFlight = new Map<string, Promise<GeocodeCacheEntry | undefined>>();

function geocodeKey(location?: string, country?: string) {
  return [location, country]
    .filter(Boolean)
    .join(', ')
    .trim()
    .toLocaleLowerCase('en-US');
}

async function saveGeocodeCache(cache: GeocodeCache) {
  await fs.mkdir(path.dirname(geocodeCacheFile), { recursive: true });
  await fs.writeFile(geocodeCacheFile, `${JSON.stringify(cache, null, 2)}\n`);
}

async function geocodeLocation(
  location: string | undefined,
  country: string | undefined,
  cache: GeocodeCache
): Promise<GeocodeCacheEntry | undefined> {
  const query = [location, country].filter(Boolean).join(', ').trim();
  const key = geocodeKey(location, country);
  if (!query || !key) return undefined;
  if (cache[key]) return cache[key];
  if (geocodeFailures.has(key) || !geocodingEnabled) return undefined;

  const existing = geocodeInFlight.get(key);
  if (existing) return existing;

  const task = geocodeQueue.then(async () => {
    if (cache[key]) return cache[key];
    if (geocodeFailures.has(key) || !geocodingEnabled) return undefined;

    const elapsed = Date.now() - lastGeocodeRequestAt;
    if (elapsed < 1100) await wait(1100 - elapsed);

    const params = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      limit: '1'
    });
    const email = process.env.NOMINATIM_EMAIL?.trim();
    if (email) params.set('email', email);

    try {
      const response = await fetch(`${nominatimEndpoint}?${params.toString()}`, {
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'en',
          'User-Agent': nominatimUserAgent
        }
      });
      lastGeocodeRequestAt = Date.now();

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const results = await response.json() as Array<{ lat?: string; lon?: string; display_name?: string }>;
      const first = results[0];
      const latitude = cleanNumber(first?.lat);
      const longitude = cleanNumber(first?.lon);
      if (typeof latitude !== 'number' || typeof longitude !== 'number') {
        geocodeFailures.add(key);
        console.warn(`No geocoding result for "${query}"; globe will stay hidden for that location.`);
        return undefined;
      }

      const resolved: GeocodeCacheEntry = {
        latitude,
        longitude,
        displayName: cleanString(first.display_name),
        resolvedAt: new Date().toISOString()
      };
      cache[key] = resolved;
      await saveGeocodeCache(cache);
      console.log(`Geocoded ${query} → ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
      return resolved;
    } catch (error) {
      geocodeFailures.add(key);
      console.warn(`Could not geocode "${query}"; globe will stay hidden until a later build.`, error);
      return undefined;
    }
  });

  geocodeQueue = task.then(() => undefined, () => undefined);
  geocodeInFlight.set(key, task);
  try {
    return await task;
  } finally {
    geocodeInFlight.delete(key);
  }
}

const encoders: Record<ImageKind, { extension: string; encode: (image: sharp.Sharp) => sharp.Sharp }> = {
  thumbs: {
    extension: 'webp',
    encode: (image) => image
      .resize(320, 320, { fit: 'cover', position: 'attention', withoutEnlargement: false })
      .webp({ quality: 80, effort: 4, smartSubsample: true })
  },
  previews: {
    extension: 'webp',
    encode: (image) => image
      .resize(960, 960, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 68, effort: 4, smartSubsample: true })
  },
  full: {
    extension: 'webp',
    encode: (image) => image
      .resize(3200, 3200, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88, effort: 4, smartSubsample: true })
  },
  // Link previews in chats and social apps. JPEG because not all of them read WebP.
  social: {
    extension: 'jpg',
    encode: (image) => image
      .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 78, mozjpeg: true })
  }
};

async function processPhoto(sourceFile: string, source: string, relativeBase: string): Promise<ManifestPhoto> {
  const images = Object.fromEntries(await Promise.all(
    (Object.keys(encoders) as ImageKind[]).map(async (kind) => {
      const { extension, encode } = encoders[kind];
      const imagePath = `generated/${kind}/${relativeBase}.${extension}`;
      const target = path.join(publicDir, imagePath);
      // Browsers open slightly damaged scans, so the build has to as well. One bad byte must not stop the site.
      const bytes = await encode(sharp(sourceFile, { failOn: 'none' }).rotate()).toBuffer();
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, bytes);
      return [kind, { path: imagePath, hash: hashBytes(bytes) }];
    })
  )) as ManifestPhoto['images'];

  const [palette, dimensions] = await Promise.all([
    extractPalette(path.join(publicDir, images.thumbs.path)),
    imageInfo(path.join(publicDir, images.full.path))
  ]);
  return { source, width: dimensions.width ?? 1600, height: dimensions.height ?? 1200, palette, images };
}

async function imageInfo(file: string) {
  const info = await sharp(file).metadata();
  const rotated = info.orientation && info.orientation >= 5 && info.orientation <= 8;
  return {
    width: rotated ? info.height : info.width,
    height: rotated ? info.width : info.height
  };
}

async function main() {
  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  await fs.mkdir(contentDir, { recursive: true });
  await fs.mkdir(generatedDir, { recursive: true });

  const entries = (await fs.readdir(contentDir, { withFileTypes: true }))
    .filter((item) => item.isDirectory());
  const [localManifest, remoteManifest] = await Promise.all([
    readLocalManifest<GeocodeCacheEntry>(manifestFile),
    remote ? readRemoteManifest<GeocodeCacheEntry>(remote, manifestName) : null
  ]);
  const geocodeCache: GeocodeCache = {
    ...remoteManifest?.places,
    ...await readJson<GeocodeCache>(geocodeCacheFile, {})
  };
  const manifestPhotos: Record<string, ManifestPhoto> = {};
  let reusedPhotos = 0;

  const galleryPlans = await Promise.all(entries.map(async (entry) => {
    const slug = entry.name;
    const galleryDir = path.join(contentDir, slug);
    const config = await readJson<GalleryConfig>(path.join(galleryDir, 'gallery.json'), {});
    const photosConfig = await readJson<PhotosConfig>(path.join(galleryDir, 'photos.json'), {});
    const files = (await glob(`**/*.{${supported.join(',')}}`, {
      cwd: galleryDir,
      onlyFiles: true,
      caseSensitiveMatch: false,
      dot: false
    })).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const normalizedFiles = new Set(files.map(normalizeSlash));
    const baseNames = new Set(files.map((file) => path.basename(file)));
    const orphanMetadata = Object.keys(photosConfig).filter((key) => {
      const normalized = normalizeSlash(key);
      return !normalizedFiles.has(normalized) && !baseNames.has(path.basename(normalized));
    });

    return { slug, galleryDir, config, photosConfig, files, orphanMetadata };
  }));

  const totalPhotos = galleryPlans.reduce((sum, gallery) => sum + gallery.files.length, 0);
  let completedPhotos = 0;
  const startedAt = Date.now();
  const galleries: Gallery[] = [];

  console.log(`Processing ${totalPhotos} photographs across ${galleryPlans.length} galleries with concurrency ${imageConcurrency}.`);
  for (const gallery of galleryPlans) {
    if (gallery.orphanMetadata.length === 0) continue;
    const preview = gallery.orphanMetadata.slice(0, 12).join(', ');
    const remainder = gallery.orphanMetadata.length > 12 ? ` (+${gallery.orphanMetadata.length - 12} more)` : '';
    console.warn(`[metadata] ${gallery.slug} has ${gallery.orphanMetadata.length} entr${gallery.orphanMetadata.length === 1 ? 'y' : 'ies'} without a matching image: ${preview}${remainder}`);
  }

  for (const plan of galleryPlans) {
    const { slug, galleryDir, config, photosConfig, files } = plan;
    const keys = photoKeys(files.map(normalizeSlash));
    const photos = await mapWithConcurrency(files, imageConcurrency, async (relativeFile, index): Promise<Photo> => {
      const absoluteFile = path.join(galleryDir, relativeFile);
      const id = normalizeSlash(`${slug}/${relativeFile}`);
      const sidecar = await readJson<PhotoMetadataInput>(`${absoluteFile}.json`, {});
      const parsedExif = exifMetadata(await parseExif(absoluteFile));
      const manual = photosConfig[normalizeSlash(relativeFile)] ?? photosConfig[path.basename(relativeFile)] ?? {};
      const jsonMetadata = mergeLabels<PhotoMetadataInput>(config.defaults, manual, sidecar);
      const metadata = serializeMetadata(mergeLabels<PhotoMetadataInput>(parsedExif, config.defaults, manual, sidecar)) as PhotoMetadata;

      const exifLatitude = cleanNumber(parsedExif.latitude);
      const exifLongitude = cleanNumber(parsedExif.longitude);
      const jsonLatitude = cleanNumber(jsonMetadata.latitude);
      const jsonLongitude = cleanNumber(jsonMetadata.longitude);

      if (typeof exifLatitude === 'number' && typeof exifLongitude === 'number') {
        metadata.latitude = exifLatitude;
        metadata.longitude = exifLongitude;
        metadata.coordinateSource = 'exif';
      } else if (typeof jsonLatitude === 'number' && typeof jsonLongitude === 'number') {
        metadata.latitude = jsonLatitude;
        metadata.longitude = jsonLongitude;
        metadata.coordinateSource = 'json';
      } else {
        delete metadata.latitude;
        delete metadata.longitude;
        const resolved = await geocodeLocation(cleanString(metadata.location), cleanString(metadata.country), geocodeCache);
        if (resolved) {
          metadata.latitude = resolved.latitude;
          metadata.longitude = resolved.longitude;
          metadata.coordinateSource = 'geocoded';
        }
      }

      const source = hashBytes(await fs.readFile(absoluteFile));
      let entry: ManifestPhoto | undefined;
      for (const manifest of [localManifest, remoteManifest]) {
        const known = manifest?.photos[id];
        if (known?.source !== source || !await reuseImages(known, publicDir, remote)) continue;
        entry = known;
        reusedPhotos += 1;
        break;
      }
      entry ??= await processPhoto(absoluteFile, source, id.slice(0, -path.extname(id).length));
      manifestPhotos[id] = entry;
      const { palette, width, height } = entry;
      const address = (kind: ImageKind) => `${entry.images[kind].path}?v=${entry.images[kind].hash.slice(0, 8)}`;

      completedPhotos += 1;
      const elapsedSeconds = (Date.now() - startedAt) / 1000;
      const average = elapsedSeconds / completedPhotos;
      const remainingSeconds = Math.max(0, Math.round(average * (totalPhotos - completedPhotos)));
      console.log(`[${String(completedPhotos).padStart(String(totalPhotos).length, '0')} / ${totalPhotos}] ${slug}/${relativeFile} · ~${remainingSeconds}s remaining`);

      return {
        id,
        key: keys[index],
        gallery: slug,
        src: address('full'),
        thumbSrc: address('thumbs'),
        previewSrc: address('previews'),
        socialSrc: address('social'),
        dominantColor: palette[0] ?? '#dfe8ff',
        palette,
        alt: photoTitle(relativeFile, metadata),
        width,
        height,
        metadata,
        year: metadata.takenOn ? String(metadata.takenOn).slice(0, 4) : ''
      };
    });

    galleries.push({
      slug,
      title: config.title ?? titleize(slug),
      description: config.description ?? '',
      cover: (photos.find((photo) => photo.id === `${slug}/${config.cover}`) ?? photos[0])?.id ?? '',
      date: config.date ?? '',
      location: config.location ?? '',
      country: config.country ?? '',
      featured: config.featured ?? false,
      photos
    });
  }

  const latest = (gallery: (typeof galleries)[number]) =>
    gallery.photos.map((photo) => String(photo.metadata.takenOn ?? '')).sort().pop() ?? '';
  galleries.sort((a, b) => compareRolls({ ...a, latest: latest(a) }, { ...b, latest: latest(b) }));
  const photoCount = galleries.reduce((sum, gallery) => sum + gallery.photos.length, 0);

  const output = `// This file is generated by scripts/generate-gallery.ts. Do not edit manually.

import type { Gallery, Photo } from '../lib/types';
export type { Gallery, Photo, PhotoMetadata } from '../lib/types';

export const galleries: Gallery[] = ${JSON.stringify(galleries, null, 2)};

export const allPhotos: Photo[] = galleries.flatMap((gallery) =>
  gallery.photos.map((photo) => ({ ...photo, galleryTitle: gallery.title })));
`;

  const manifest: Manifest<GeocodeCacheEntry> = {
    pipeline: PIPELINE,
    commit: process.env.CF_PAGES_COMMIT_SHA ?? '',
    photos: manifestPhotos,
    places: geocodeCache
  };
  await fs.writeFile(outputFile, output);
  await fs.writeFile(manifestFile, JSON.stringify(manifest));
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`Generated ${galleries.length} galleries and ${photoCount} photos in ${elapsed}s (${reusedPhotos} reused, ${photoCount - reusedPhotos} processed).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
