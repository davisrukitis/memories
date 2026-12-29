import { contentRoot, type Change, type GitHub } from './github';
import { rollToFiles, type Frame, type Roll } from './roll';

/** `blob` is a new scan. `sha` is filled in once it has been uploaded, so a retry can skip it. */
export type DraftFrame = Frame & { blob?: Blob; sha?: string };
export type PublishableRoll = Roll<DraftFrame> & { slug: string; isNew: boolean; existingFiles: string[] };

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function commitMessage(rolls: PublishableRoll[]) {
  if (rolls.length > 1) return `Publish rolls ${rolls.map((roll) => roll.slug).join(', ')}`;
  const [roll] = rolls;
  return roll.isNew ? `Add roll ${roll.slug} (${roll.frames.length} photographs)` : `Update roll ${roll.slug}`;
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

  const changes = rolls.flatMap((roll): Change[] => {
    const root = `${contentRoot}/${roll.slug}`;
    const kept = new Set(roll.frames.map((frame) => frame.file));
    const files = rollToFiles(roll);
    return [
      ...roll.frames.filter((frame) => frame.sha).map((frame) => ({ path: `${root}/${frame.file}`, sha: frame.sha! })),
      ...roll.existingFiles.filter((file) => !kept.has(file)).map((file) => ({ path: `${root}/${file}`, sha: null })),
      { path: `${root}/gallery.json`, content: json(files.gallery) },
      { path: `${root}/photos.json`, content: json(files.photos) }
    ];
  });
  return github.commit(commitMessage(rolls), changes);
}
