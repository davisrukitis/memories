import fs from 'node:fs/promises';
import path from 'node:path';
import { glob } from 'tinyglobby';
import exifr from 'exifr';
import sharp from 'sharp';

const root = process.cwd();
const contentDir = path.join(root, 'public', 'content', 'galleries');
const generatedDir = path.join(root, 'public', 'generated');
const outputFile = path.join(root, 'src', 'generated', 'gallery-data.ts');
const geocodeCacheFile = path.join(root, 'public', 'content', 'geocoding-cache.json');
const geocodingEnabled = process.env.GALLERY_GEOCODE !== '0';
const nominatimEndpoint = 'https://nominatim.openstreetmap.org/search';
const nominatimUserAgent = process.env.GALLERY_GEOCODER_USER_AGENT ?? 'rukitis-photo-archive/1.0 (+https://gallery.rukitis.com)';
const supported = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'tif', 'tiff', 'heic', 'heif'];
const imageConcurrency = Math.max(1, Math.min(4, Number(process.env.GALLERY_CONCURRENCY ?? 2) || 2));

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
type CoordinateSource = 'exif' | 'json' | 'geocoded';
type GeocodeCacheEntry = {
  latitude: number;
  longitude: number;
  displayName?: string;
  resolvedAt: string;
};
type GeocodeCache = Record<string, GeocodeCacheEntry>;

const titleize = (slug: string) =>
  slug
    .split(/[-_]/g)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const normalizeSlash = (value: string) => value.replace(/\\/g, '/');

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

const safeStat = async (file: string) => {
  try {
    return await fs.stat(file);
  } catch {
    return null;
  }
};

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

const monthNumbers: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12
};

function validDateParts(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

/**
 * Keeps the precision supplied by the source instead of inventing missing parts.
 *
 * Supported JSON values:
 * - 2025            -> 2025
 * - 2025-12         -> 2025-12
 * - December 2025   -> 2025-12
 * - 2025-12-03      -> 2025-12-03
 * - 3 December 2025 -> 2025-12-03
 *
 * EXIF Date objects remain exact YYYY-MM-DD dates.
 */
function dateToIso(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined;

  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    return value.toISOString().slice(0, 10);
  }

  const raw = String(value).trim();
  if (!raw || /^(?:unknown|unsure|n\/?a|none)$/i.test(raw)) return undefined;

  const fullNumeric = raw.match(/^(\d{4})[-/:](\d{1,2})[-/:](\d{1,2})(?:\D|$)/);
  if (fullNumeric) {
    const year = Number(fullNumeric[1]);
    const month = Number(fullNumeric[2]);
    const day = Number(fullNumeric[3]);
    if (!validDateParts(year, month, day)) return undefined;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const yearMonth = raw.match(/^(\d{4})[-/:](\d{1,2})$/);
  if (yearMonth) {
    const year = Number(yearMonth[1]);
    const month = Number(yearMonth[2]);
    if (month < 1 || month > 12) return undefined;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  }

  const yearOnly = raw.match(/^(\d{4})$/);
  if (yearOnly) return yearOnly[1];

  const monthYear = raw.match(/^([a-z]+)\s+(\d{4})$/i);
  if (monthYear) {
    const month = monthNumbers[monthYear[1].toLowerCase()];
    if (month) return `${monthYear[2]}-${String(month).padStart(2, '0')}`;
  }

  const yearMonthName = raw.match(/^(\d{4})\s+([a-z]+)$/i);
  if (yearMonthName) {
    const month = monthNumbers[yearMonthName[2].toLowerCase()];
    if (month) return `${yearMonthName[1]}-${String(month).padStart(2, '0')}`;
  }

  const dayMonthYear = raw.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})$/i);
  if (dayMonthYear) {
    const day = Number(dayMonthYear[1]);
    const month = monthNumbers[dayMonthYear[2].toLowerCase()];
    const year = Number(dayMonthYear[3]);
    if (!month || !validDateParts(year, month, day)) return undefined;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const monthDayYear = raw.match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?\s+(\d{4})$/i);
  if (monthDayYear) {
    const month = monthNumbers[monthDayYear[1].toLowerCase()];
    const day = Number(monthDayYear[2]);
    const year = Number(monthDayYear[3]);
    if (!month || !validDateParts(year, month, day)) return undefined;
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  // A note such as "circa 2025" still safely resolves to the known year only.
  const containedYear = raw.match(/\b(\d{4})\b/);
  return containedYear?.[1];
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

function mergeMetadata(...sources: Array<PhotoMetadataInput | undefined>): PhotoMetadataInput {
  return Object.assign({}, ...sources.filter(Boolean));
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

async function ensureDerivative(sourceFile: string, outputFilePath: string, width: number, height: number) {
  const sourceStat = await fs.stat(sourceFile);
  const outputStat = await safeStat(outputFilePath);
  if (outputStat && outputStat.mtimeMs >= sourceStat.mtimeMs) return;

  await fs.mkdir(path.dirname(outputFilePath), { recursive: true });
  await sharp(sourceFile)
    .rotate()
    .resize(width, height, { fit: 'cover', position: 'attention', withoutEnlargement: false })
    .webp({ quality: 80, effort: 4, smartSubsample: true })
    .toFile(outputFilePath);
}

async function ensurePreview(sourceFile: string, outputFilePath: string) {
  const sourceStat = await fs.stat(sourceFile);
  const outputStat = await safeStat(outputFilePath);
  if (outputStat && outputStat.mtimeMs >= sourceStat.mtimeMs) return;

  await fs.mkdir(path.dirname(outputFilePath), { recursive: true });
  await sharp(sourceFile)
    .rotate()
    .resize(960, 960, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 68, effort: 4, smartSubsample: true })
    .toFile(outputFilePath);
}

async function ensureWebFull(sourceFile: string, outputFilePath: string) {
  const sourceStat = await fs.stat(sourceFile);
  const outputStat = await safeStat(outputFilePath);
  if (outputStat && outputStat.mtimeMs >= sourceStat.mtimeMs) return;

  await fs.mkdir(path.dirname(outputFilePath), { recursive: true });
  await sharp(sourceFile)
    .rotate()
    .resize(3200, 3200, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 88, effort: 4, smartSubsample: true })
    .toFile(outputFilePath);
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
  const geocodeCache = await readJson<GeocodeCache>(geocodeCacheFile, {});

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
  const galleries = [];

  console.log(`Processing ${totalPhotos} photographs across ${galleryPlans.length} galleries with concurrency ${imageConcurrency}.`);
  for (const gallery of galleryPlans) {
    if (gallery.orphanMetadata.length === 0) continue;
    const preview = gallery.orphanMetadata.slice(0, 12).join(', ');
    const remainder = gallery.orphanMetadata.length > 12 ? ` (+${gallery.orphanMetadata.length - 12} more)` : '';
    console.warn(`[metadata] ${gallery.slug} has ${gallery.orphanMetadata.length} entr${gallery.orphanMetadata.length === 1 ? 'y' : 'ies'} without a matching image: ${preview}${remainder}`);
  }

  for (const plan of galleryPlans) {
    const { slug, galleryDir, config, photosConfig, files } = plan;
    const photos = await mapWithConcurrency(files, imageConcurrency, async (relativeFile) => {
      const absoluteFile = path.join(galleryDir, relativeFile);
      const stat = await safeStat(absoluteFile);
      if (!stat) return null;

      const ext = path.extname(relativeFile).toLowerCase();
      const baseName = path.basename(relativeFile, ext);
      const sidecar = await readJson<PhotoMetadataInput>(`${absoluteFile}.json`, {});
      const parsedExif = exifMetadata(await parseExif(absoluteFile));
      const manual = photosConfig[normalizeSlash(relativeFile)] ?? photosConfig[path.basename(relativeFile)] ?? {};
      const jsonMetadata = mergeMetadata(config.defaults, manual, sidecar);
      const metadata = serializeMetadata(mergeMetadata(config.defaults, parsedExif, manual, sidecar)) as ReturnType<typeof serializeMetadata> & {
        coordinateSource?: CoordinateSource;
      };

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

      const safeRelativeBase = normalizeSlash(path.join(slug, relativeFile.replace(new RegExp(`${ext}$`, 'i'), '')));
      const thumbRelative = `generated/thumbs/${safeRelativeBase}.webp`;
      const thumbAbsolute = path.join(root, 'public', thumbRelative);
      const previewRelative = `generated/previews/${safeRelativeBase}.webp`;
      const previewAbsolute = path.join(root, 'public', previewRelative);
      const fullRelative = `generated/full/${safeRelativeBase}.webp`;
      const fullAbsolute = path.join(root, 'public', fullRelative);

      await Promise.all([
        ensureDerivative(absoluteFile, thumbAbsolute, 320, 320),
        ensurePreview(absoluteFile, previewAbsolute),
        ensureWebFull(absoluteFile, fullAbsolute)
      ]);

      const [palette, dimensions] = await Promise.all([
        extractPalette(thumbAbsolute),
        imageInfo(fullAbsolute)
      ]);
      const dominantColor = palette[0] ?? '#dfe8ff';

      completedPhotos += 1;
      const elapsedSeconds = (Date.now() - startedAt) / 1000;
      const average = elapsedSeconds / completedPhotos;
      const remainingSeconds = Math.max(0, Math.round(average * (totalPhotos - completedPhotos)));
      console.log(`[${String(completedPhotos).padStart(String(totalPhotos).length, '0')} / ${totalPhotos}] ${slug}/${relativeFile} · ~${remainingSeconds}s remaining`);

      return {
        id: normalizeSlash(`${slug}/${relativeFile}`),
        gallery: slug,
        src: fullRelative,
        thumbSrc: thumbRelative,
        previewSrc: previewRelative,
        dominantColor,
        palette,
        alt: metadata.alt ?? titleize(baseName),
        width: dimensions.width ?? 1600,
        height: dimensions.height ?? 1200,
        createdAt: stat.mtime.toISOString(),
        metadata,
        year: metadata.takenOn ? String(metadata.takenOn).slice(0, 4) : ''
      };
    });

    const validPhotos = photos.filter((photo): photo is NonNullable<typeof photo> => Boolean(photo));
    galleries.push({
      slug,
      title: config.title ?? titleize(slug),
      description: config.description ?? '',
      cover: config.cover ? `content/galleries/${slug}/${config.cover}` : validPhotos[0]?.src ?? '',
      date: config.date ?? '',
      location: config.location ?? '',
      country: config.country ?? '',
      featured: config.featured ?? false,
      photos: validPhotos
    });
  }

  galleries.sort((a, b) => Number(b.featured) - Number(a.featured) || a.title.localeCompare(b.title));
  const allPhotos = galleries.flatMap((gallery) => gallery.photos.map((photo) => ({ ...photo, galleryTitle: gallery.title })));

  const source = `// This file is generated by scripts/generate-gallery.ts. Do not edit manually.\n\nexport type PhotoMetadata = {\n  alt?: string;\n  caption?: string;\n  location?: string;\n  country?: string;\n  takenOn?: string;\n  camera?: string;\n  lens?: string;\n  film?: string;\n  scanner?: string;\n  focalLength?: string;\n  aperture?: string;\n  shutterSpeed?: string;\n  iso?: string;\n  latitude?: number;\n  longitude?: number;\n  altitude?: string;\n  coordinateSource?: 'exif' | 'json' | 'geocoded';\n};\n\nexport type Photo = {\n  id: string;\n  gallery: string;\n  galleryTitle?: string;\n  src: string;\n  thumbSrc: string;\n  previewSrc: string;\n  dominantColor: string;\n  palette: string[];\n  alt: string;\n  width: number;\n  height: number;\n  createdAt: string;\n  metadata: PhotoMetadata;\n  year: string;\n};\n\nexport type Gallery = {\n  slug: string;\n  title: string;\n  description: string;\n  cover: string;\n  date: string;\n  location: string;\n  country: string;\n  featured: boolean;\n  photos: Photo[];\n};\n\nexport const galleries = ${JSON.stringify(galleries, null, 2)} satisfies Gallery[];\nexport const allPhotos = ${JSON.stringify(allPhotos, null, 2)} satisfies Photo[];\n`;

  await fs.writeFile(outputFile, source);
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`Generated ${galleries.length} galleries and ${allPhotos.length} photos in ${elapsed}s.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
