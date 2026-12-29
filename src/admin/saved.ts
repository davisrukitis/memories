import type { Labels } from './roll';

/**
 * Keeps the labels of unpublished rolls in this browser. If the page is closed by
 * accident, dropping the same scans again brings the labels back. Scans are
 * recognised by name and size, because every lab folder has an "RR (1).jpg".
 */

const storageKey = 'rukitis-photo-archive-upload-labels';
const maximumRolls = 100;

type ScanFrame = { file: string; size?: number };
type LabelledRoll = { title: string; cover: string; isNew: boolean; frames: Array<ScanFrame & { labels: Labels }> };
type SavedRoll = { title: string; cover: string; labels: Record<string, Labels> };
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const fingerprint = (frame: ScanFrame) => `${frame.file}|${frame.size ?? 0}`;

function read(store: Store): SavedRoll[] {
  try {
    const saved: unknown = JSON.parse(store.getItem(storageKey) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function write(store: Store, rolls: SavedRoll[]) {
  try {
    store.setItem(storageKey, JSON.stringify(rolls.slice(-maximumRolls)));
  } catch {
    // Storage is full or switched off. Uploading works without this safety net.
  }
}

const without = (saved: SavedRoll[], frames: ScanFrame[]) =>
  saved.filter((roll) => !frames.some((frame) => fingerprint(frame) in roll.labels));

export function rememberRolls(rolls: LabelledRoll[], store: Store = window.localStorage) {
  const labelled = rolls.filter((roll) =>
    roll.isNew && roll.frames.some((frame) => Object.values(frame.labels).some(Boolean)));
  if (labelled.length === 0) return;
  write(store, [
    ...without(read(store), labelled.flatMap((roll) => roll.frames)),
    ...labelled.map(({ title, cover, frames }) => ({
      title, cover, labels: Object.fromEntries(frames.map((frame) => [fingerprint(frame), frame.labels]))
    }))
  ]);
}

export function forgetRolls(rolls: Array<{ frames: ScanFrame[] }>, store: Store = window.localStorage) {
  write(store, without(read(store), rolls.flatMap((roll) => roll.frames)));
}

export function recallRoll(frames: ScanFrame[], store: Store = window.localStorage) {
  const roll = read(store).find((saved) => frames.some((frame) => fingerprint(frame) in saved.labels));
  return roll && {
    title: roll.title,
    cover: roll.cover,
    labelsOf: (frame: ScanFrame): Labels | undefined => roll.labels[fingerprint(frame)]
  };
}
