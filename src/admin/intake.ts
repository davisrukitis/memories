import { mergeLabels } from '../lib/photos';
import type { GalleryFile, Labels, PhotosFile } from './roll';

export type Entry = { path: string; size?: number; read: () => Promise<Blob> };
export type Scan = { name: string; size?: number; labels: Labels; read: () => Promise<Blob> };
export type ScanGroup = { name: string; gallery: GalleryFile; cover?: string; scans: Scan[] };

const imagePattern = /\.(?:jpe?g|png|webp|avif|heic|heif|tiff?)$/i;
const base = (file: string) => file.replace(/\.[^.]+$/, '');
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Letters, digits, spaces, dots, dashes and brackets. Everything else breaks image addresses. */
function safeName(file: string) {
  const plain = base(file).normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return plain.replace(/[^\w .()-]+/g, '-').trim() || 'photo';
}

async function readLabels(entries: Array<{ file: string; entry: Entry }>, scanNames: Set<string>) {
  let gallery: GalleryFile = {};
  const photos = new Map<string, Labels>();
  for (const { entry } of entries) {
    let content: unknown;
    try {
      content = JSON.parse(await (await entry.read()).text());
    } catch {
      continue;
    }
    if (typeof content !== 'object' || content === null) continue;
    const keys = Object.keys(content);
    if (keys.some((key) => scanNames.has(base(key).toLowerCase()))) {
      for (const [key, labels] of Object.entries(content as PhotosFile)) photos.set(base(key).toLowerCase(), labels);
    } else if ('defaults' in content || 'title' in content) {
      gallery = content as GalleryFile;
      if (gallery.title !== undefined) gallery.title = String(gallery.title);
    }
  }
  return { gallery, photos };
}

/** Every folder that directly holds scans is one roll. */
export async function groupScans(entries: Entry[]): Promise<ScanGroup[]> {
  const folders = new Map<string, Array<{ file: string; entry: Entry }>>();
  for (const entry of entries) {
    const parts = entry.path.split('/').filter(Boolean);
    const file = parts.pop() ?? '';
    if (file.startsWith('.') || parts.includes('__MACOSX')) continue;
    const folder = parts.join('/');
    folders.set(folder, [...folders.get(folder) ?? [], { file, entry }]);
  }

  const groups: ScanGroup[] = [];
  for (const [folder, items] of [...folders].sort((a, b) => byName(a[0], b[0]))) {
    const images = items.filter(({ file }) => imagePattern.test(file)).sort((a, b) => byName(a.file, b.file));
    if (images.length === 0) continue;

    const names = new Set(images.map(({ file }) => base(file).toLowerCase()));
    const { gallery, photos } = await readLabels(items.filter(({ file }) => /\.json$/i.test(file)), names);
    const used = new Set<string>();
    let cover: string | undefined;
    const scans = images.map(({ file, entry }) => {
      const wanted = safeName(file);
      let name = wanted;
      for (let copy = 2; used.has(name.toLowerCase()); copy += 1) name = `${wanted}-${copy}`;
      used.add(name.toLowerCase());
      if (gallery.cover === file) cover = `${name}.jpg`;
      return {
        name: `${name}.jpg`,
        size: entry.size,
        labels: mergeLabels(gallery.defaults, photos.get(base(file).toLowerCase())),
        read: entry.read
      };
    });
    groups.push({ name: folder.split('/').pop() ?? '', gallery, cover, scans });
  }
  return groups;
}

/** Opens zips and leaves other files as they are. */
export async function readFiles(files: Array<{ file: File; path?: string } | File>): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const item of files) {
    const file = item instanceof File ? item : item.file;
    const path = (item instanceof File ? '' : item.path) || file.webkitRelativePath || file.name;
    if (!/\.zip$/i.test(file.name)) {
      entries.push({ path, size: file.size, read: async () => file });
      continue;
    }
    const { BlobReader, BlobWriter, configure, ZipReader } = await import('@zip.js/zip.js');
    configure({ useWebWorkers: false });
    for (const packed of await new ZipReader(new BlobReader(file)).getEntries()) {
      if (packed.directory) continue;
      entries.push({
        path: `${base(file.name)}/${packed.filename}`,
        size: packed.uncompressedSize,
        read: () => packed.getData(new BlobWriter())
      });
    }
  }
  return entries;
}

function filesInside(entry: FileSystemEntry): Promise<Array<{ file: File; path: string }>> {
  if (entry.isFile) {
    return new Promise((resolve, reject) => {
      (entry as FileSystemFileEntry).file((file) => resolve([{ file, path: entry.fullPath }]), reject);
    });
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // A folder is handed over in batches of about 100 until an empty batch arrives.
  const readAll = async (): Promise<FileSystemEntry[]> => {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    return batch.length === 0 ? [] : [...batch, ...await readAll()];
  };
  return readAll().then((children) => Promise.all(children.map(filesInside))).then((lists) => lists.flat());
}

export async function readDrop(transfer: DataTransfer): Promise<Entry[]> {
  // Everything has to be collected before the first await; the browser empties the drop afterwards.
  const dropped = [...transfer.items].map((item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
  return readFiles((await Promise.all(dropped.map(filesInside))).flat());
}
