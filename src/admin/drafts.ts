import { allPhotos } from '../generated/gallery-data';
import { typedDate } from '../lib/dates';
import type { ArchiveRoll } from './github';
import type { DraftFrame, PublishableRoll } from './publish';

export type EditorFrame = DraftFrame & { size?: number; preview?: string; state: 'preparing' | 'ready' | 'failed' };
export type Draft = Omit<PublishableRoll, 'frames'> & { id: number; frames: EditorFrame[] };

export type Suggestions = {
  camera: string[];
  lens: string[];
  film: string[];
  location: string[];
  country: string[];
  countryOf: Map<string, string>;
};

/** Everything already used in the archive or in the rolls being added, most used first. */
export function collectSuggestions(drafts: Draft[]): Suggestions {
  const labels = [
    ...allPhotos.map((photo) => photo.metadata as Record<string, unknown>),
    ...drafts.flatMap((draft) => draft.frames.map((frame) => frame.labels as Record<string, unknown>))
  ];
  const values = (key: string) => {
    const counts = new Map<string, number>();
    for (const label of labels) {
      const value = String(label[key] ?? '').trim();
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([value]) => value);
  };
  return {
    camera: values('camera'),
    lens: values('lens'),
    film: values('film'),
    location: values('location'),
    country: values('country'),
    countryOf: new Map(allPhotos.flatMap(({ metadata }) =>
      metadata.location && metadata.country ? [[metadata.location, metadata.country] as const] : []))
  };
}

/** The first thing that has to be fixed before publishing, or null. */
export function findProblem(drafts: Draft[], archive: ArchiveRoll[]) {
  const taken = new Set(archive.map((roll) => roll.slug.toLowerCase()));
  const seen = new Set<string>();
  for (const draft of drafts) {
    const name = draft.title.trim() || 'the new roll';
    if (!draft.title.trim() || !draft.slug) return { draft, message: 'Give the roll a number or a name.' };
    if (draft.isNew && taken.has(draft.slug.toLowerCase())) return { draft, message: `Roll ${name} is already in the archive.` };
    if (seen.has(draft.slug.toLowerCase())) return { draft, message: `Two rolls are called ${name}.` };
    seen.add(draft.slug.toLowerCase());
    if (draft.frames.some((frame) => frame.state === 'preparing')) return { draft, message: `Preparing the scans of ${name}.` };
    if (draft.frames.some((frame) => frame.state === 'failed')) return { draft, message: `Some scans in ${name} could not be opened. Remove them to continue.` };
    const badDate = draft.frames.find(({ labels }) => String(labels.takenOn ?? '').trim() && !typedDate(labels.takenOn));
    if (badDate) return { draft, message: `“${badDate.labels.takenOn}” is not a date. Try June 2026.` };
  }
  return null;
}
