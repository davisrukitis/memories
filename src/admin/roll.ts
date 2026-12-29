import { dateToIso, formatDate } from '../lib/dates';
import { mergeLabels } from '../lib/photos';

/** Labels as written in photos.json: camera, lens, film, takenOn, location, country, caption and so on. */
export type Labels = Record<string, string | number | undefined>;
export type Frame = { file: string; labels: Labels };

export type GalleryFile = {
  title?: string;
  description?: string;
  location?: string;
  country?: string;
  date?: string;
  featured?: boolean;
  cover?: string;
  defaults?: Labels;
};
export type PhotosFile = Record<string, Labels>;

export type Roll<F extends Frame = Frame> = {
  title: string;
  cover: string;
  featured: boolean;
  frames: F[];
  /** What was loaded from the archive, to tell later whether the summary has to change. */
  original?: { gallery: GalleryFile; frames: Frame[]; orphans: PhotosFile };
};

const text = (value: unknown) => String(value ?? '').trim();

/** The value all frames share, '' when none has one, undefined when they differ. */
export function commonValue(frames: Frame[], key: string) {
  const values = new Set(frames.map((frame) => text(frame.labels[key])));
  return values.size === 1 ? [...values][0] : values.size === 0 ? '' : undefined;
}

export function rollSlug(title: string) {
  const letters = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return letters.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function rollFromFiles(gallery: GalleryFile, photos: PhotosFile, files: string[]): Roll {
  const frames = files.map((file) => ({ file, labels: mergeLabels(gallery.defaults, photos[file]) }));
  const orphans = Object.fromEntries(Object.entries(photos).filter(([file]) => !files.includes(file)));
  return {
    title: gallery.title ?? '',
    cover: gallery.cover ?? '',
    featured: gallery.featured ?? false,
    frames,
    original: { gallery, frames: structuredClone(frames), orphans }
  };
}

function joinWords(words: string[], last: string) {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`;
}

function describePeriod(dates: string[]) {
  if (dates.length === 0) return '';
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (first === last) return formatDate(first);

  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  if (first.length < 7 || last.length < 7) {
    return sameYear ? first.slice(0, 4) : `${first.slice(0, 4)}—${last.slice(0, 4)}`;
  }
  const from = formatDate(first.slice(0, 7));
  const to = formatDate(last.slice(0, 7));
  if (from === to) return from;
  return sameYear ? `${from.split(' ')[0]}—${to}` : `${from}—${to}`;
}

/** The summary lines the archive shows for a roll, worked out from its frames. */
export function describeRoll(frames: Frame[]) {
  const seen = new Map<string, { location: string; country: string }>();
  for (const { labels } of frames) {
    const place = { location: text(labels.location), country: text(labels.country) };
    if (place.location || place.country) seen.set(`${place.location}|${place.country}`, place);
  }
  const places = [...seen.values()];
  const countries = [...new Set(places.map((place) => place.country).filter(Boolean))];
  const names = [...new Set(places.map((place) => place.location).filter(Boolean))];
  const dates = frames.map((frame) => dateToIso(frame.labels.takenOn)).filter((date) => date !== undefined).sort();
  const date = describePeriod(dates);

  return {
    date,
    location: places.length === 1
      ? [places[0].location, places[0].country].filter(Boolean).join(', ')
      : joinWords(countries, '&'),
    description: names.length || date
      ? `${/^(?:Apr|Aug|Oct)/.test(date) ? 'An' : 'A'} ${date ? `${date} ` : ''}roll${names.length ? ` photographed in ${joinWords(names, 'and')}` : ''}.`
      : ''
  };
}

/** Labels shared by every frame go into gallery.json once; photos.json keeps only the differences. */
export function rollToFiles(roll: Roll): { gallery: GalleryFile & { defaults: Labels }; photos: PhotosFile } {
  const frames = roll.frames.map(({ file, labels }) => ({
    file,
    labels: Object.fromEntries(Object.entries(labels)
      .map(([key, value]) => [key, key === 'takenOn' ? dateToIso(value) : typeof value === 'string' ? value.trim() : value])
      .filter(([, value]) => value !== undefined && value !== '')) as Labels
  }));

  const defaults: Labels = {};
  for (const [key, value] of Object.entries(frames[0]?.labels ?? {})) {
    if (frames.every((frame) => frame.labels[key] === value)) defaults[key] = value;
  }
  const photos: PhotosFile = { ...roll.original?.orphans };
  for (const { file, labels } of frames) {
    const own = Object.fromEntries(Object.entries(labels).filter(([key]) => !(key in defaults)));
    if (Object.keys(own).length > 0) photos[file] = own;
  }

  const summary = describeRoll(frames);
  const before = roll.original && describeRoll(roll.original.frames);
  const kept = (key: 'description' | 'location' | 'date') =>
    (before?.[key] === summary[key] ? roll.original?.gallery[key] : undefined) ?? summary[key];
  // A description from before there was anything to work one out from was written by hand.
  const handWritten = before?.description === '' ? roll.original?.gallery.description : undefined;

  return {
    gallery: {
      ...roll.original?.gallery,
      title: roll.title.trim(),
      description: handWritten || kept('description'),
      location: kept('location'),
      date: kept('date'),
      featured: roll.featured,
      cover: frames.some((frame) => frame.file === roll.cover) ? roll.cover : frames[0]?.file ?? '',
      defaults
    },
    photos
  };
}
