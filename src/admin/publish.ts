import { contentRoot, type ArchiveRoll, type Change, type GitHub } from './github';
import { rollToFiles, type Frame, type Roll } from './roll';

/** `blob` is a new scan. `sha` is filled in once it has been uploaded, so a retry can skip it. */
export type DraftFrame = Frame & { blob?: Blob; sha?: string };
/** `loaded` is the roll as it was on GitHub when editing started. */
export type PublishableRoll = Roll<DraftFrame> & { slug: string; isNew: boolean; loaded?: ArchiveRoll };

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function commitMessage(rolls: PublishableRoll[]) {
  if (rolls.length > 1) return `Publish rolls ${rolls.map((roll) => roll.slug).join(', ')}`;
  const [roll] = rolls;
  return roll.isNew ? `Add roll ${roll.slug} (${roll.frames.length} photographs)` : `Update roll ${roll.slug}`;
}

function changesFor(roll: PublishableRoll, archive: ArchiveRoll[]): Change[] {
  const current = archive.find((item) => item.slug.toLowerCase() === roll.slug.toLowerCase());
  if (roll.isNew && current) {
    throw new Error(`Roll ${roll.slug} was added meanwhile, maybe on another device. Give this one another name or discard it.`);
  }
  if (!roll.isNew && (current?.gallerySha !== roll.loaded?.gallerySha || current?.photosSha !== roll.loaded?.photosSha)) {
    throw new Error(`Roll ${roll.slug} was changed meanwhile, maybe on another device. Discard these changes and open it again.`);
  }

  const root = `${contentRoot}/${roll.slug}`;
  const kept = new Set(roll.frames.map((frame) => frame.file));
  const files = rollToFiles(roll);
  return [
    ...roll.frames.filter((frame) => frame.sha).map((frame) => ({ path: `${root}/${frame.file}`, sha: frame.sha! })),
    // Only what was removed here. Photographs added elsewhere meanwhile stay.
    ...(roll.loaded?.files ?? [])
      .filter((file) => !kept.has(file) && current?.files.includes(file))
      .map((file) => ({ path: `${root}/${file}`, sha: null })),
    { path: `${root}/gallery.json`, content: json(files.gallery) },
    { path: `${root}/photos.json`, content: json(files.photos) }
  ];
}

export async function publishRolls(
  github: GitHub,
  rolls: PublishableRoll[],
  onProgress: (done: number, total: number) => void
) {
  const fresh = rolls.flatMap((roll) => roll.frames.filter((frame) => frame.blob));
  const missing = fresh.filter((frame) => !frame.sha);
  let done = fresh.length - missing.length;
  onProgress(done, fresh.length);

  let failure: unknown;
  const worker = async () => {
    while (missing.length > 0 && failure === undefined) {
      const frame = missing.shift()!;
      try {
        frame.sha = await github.upload(frame.blob!);
        done += 1;
        onProgress(done, fresh.length);
      } catch (error) {
        failure ??= error;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (failure !== undefined) throw failure;

  return github.commit(commitMessage(rolls), (archive) => rolls.flatMap((roll) => changesFor(roll, archive)));
}
