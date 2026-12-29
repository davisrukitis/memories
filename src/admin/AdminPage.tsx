import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { allPhotos } from '../generated/gallery-data';
import { assetPath } from '../lib/base';
import { navigate } from '../lib/routes';
import { site } from '../site';
import './admin.css';
import { collectSuggestions, findProblem, type Draft, type EditorFrame } from './drafts';
import { createGitHub, type ArchiveRoll, type GitHub } from './github';
import { groupScans, readDrop, readFiles, type Entry, type Scan } from './intake';
import { publishRolls } from './publish';
import { prepareScan } from './resize';
import { rollFromFiles, rollSlug, type GalleryFile, type PhotosFile } from './roll';
import { RollEditor } from './RollEditor';

const keyStorage = 'rukitis-photo-archive-upload-key';
const recommendedMegabytes = 1000;
const { owner, name, branch } = site.repository;

const newKeyUrl = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: 'Photo archive upload',
  description: `Adds photographs to ${new URL(site.url).host}`,
  target_name: owner,
  expires_in: 'none',
  contents: 'write'
})}`;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function SignIn({ onReady, initialError }: { onReady: (key: string) => Promise<void>; initialError: string }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onReady(key.trim());
    } catch (reason) {
      setError(messageOf(reason));
      setBusy(false);
    }
  };

  return (
    <div className="admin-signin">
      <ol>
        <li>
          Open <a href={newKeyUrl} target="_blank" rel="noreferrer">GitHub’s key page</a>. The form is already filled in.
        </li>
        <li>Under Repository access, choose “Only select repositories” and pick <b>{name}</b>.</li>
        <li>Press Generate token, copy it and paste it here.</li>
      </ol>
      <form onSubmit={submit}>
        <input type="text" name="username" autoComplete="username" value={new URL(site.url).host} readOnly hidden />
        <div className="roll-field">
          <label htmlFor="upload-key">Key</label>
          <input
            id="upload-key"
            type="password"
            autoComplete="current-password"
            value={key}
            placeholder="github_pat_…"
            onChange={(event) => setKey(event.target.value)}
          />
          <small>Stays in this browser and only works for this archive.</small>
        </div>
        <button type="submit" className="admin-primary" disabled={busy || !key.trim()}>{busy ? 'Checking' : 'Sign in'}</button>
      </form>
      {error ? <p className="admin-error" role="alert">{error}</p> : null}
    </div>
  );
}

function DropZone({ onEntries, busy }: { onEntries: (read: () => Promise<Entry[]>) => void; busy: boolean }) {
  const [over, setOver] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const entries = readDrop(event.dataTransfer);
    onEntries(() => entries);
  };
  const pick = (input: HTMLInputElement) => {
    const picked = [...input.files ?? []];
    input.value = '';
    if (picked.length > 0) onEntries(() => readFiles(picked));
  };

  return (
    <div
      className={`drop-zone${over ? ' is-over' : ''}`}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <p>{busy ? 'Opening the scans' : 'Drop a folder or a zip from the lab'}</p>
      <div>
        <button type="button" onClick={() => files.current?.click()}>Choose scans or a zip</button>
        <button type="button" className="folder-only" onClick={() => folder.current?.click()}>Choose a folder</button>
      </div>
      <input
        ref={files}
        type="file"
        multiple
        hidden
        accept="image/*,.zip,.json"
        aria-label="Scans or a zip"
        onChange={(event) => pick(event.currentTarget)}
      />
      <input
        ref={(node) => {
          node?.setAttribute('webkitdirectory', '');
          folder.current = node;
        }}
        type="file"
        multiple
        hidden
        aria-label="A folder of scans"
        onChange={(event) => pick(event.currentTarget)}
      />
    </div>
  );
}

type Published = { commit: string; slugs: string[]; state: 'building' | 'live' | 'slow' };

/** Waits until the public site contains a commit. */
function useLiveCheck(github: GitHub | null, published: Published | null, onState: (state: Published['state']) => void) {
  useEffect(() => {
    if (!github || published?.state !== 'building') return;
    const { commit } = published;
    let checks = 0;
    const timer = window.setInterval(async () => {
      checks += 1;
      try {
        const response = await fetch(`${site.url}/archive-manifest.json`, { cache: 'no-store' });
        const { commit: live } = await response.json() as { commit?: string };
        if (live && await github.includes(live, commit)) {
          onState('live');
          return;
        }
      } catch {
        // The site may be between two versions. The next check will tell.
      }
      if (checks >= 100) onState('slow');
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [github, published?.commit, published?.state]);
}

export default function AdminPage() {
  const [github, setGitHub] = useState<GitHub | null>(null);
  const [starting, setStarting] = useState(() => Boolean(window.localStorage.getItem(keyStorage)));
  const [signInError, setSignInError] = useState('');
  const [usedMegabytes, setUsedMegabytes] = useState(0);
  const [archive, setArchive] = useState<ArchiveRoll[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [activeId, setActiveId] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const [opening, setOpening] = useState(false);
  const [publishing, setPublishing] = useState('');
  const [error, setError] = useState('');
  const [published, setPublished] = useState<Published | null>(null);
  const nextId = useRef(1);

  const active = drafts.find((draft) => draft.id === activeId) ?? drafts[0];
  const suggestions = useMemo(() => collectSuggestions(drafts), [drafts]);
  const problem = findProblem(drafts, archive);
  const thumbs = useMemo(() => new Map(allPhotos.map((photo) => [photo.id, assetPath(photo.thumbSrc)])), []);

  useLiveCheck(github, published, (state) => setPublished((current) => current && { ...current, state }));

  const signIn = useCallback(async (key: string) => {
    const client = createGitHub(key);
    const { usedKilobytes } = await client.check();
    const rolls = await client.readArchive();
    window.localStorage.setItem(keyStorage, key);
    setArchive(rolls);
    setUsedMegabytes(Math.round(usedKilobytes / 1024));
    setGitHub(client);
  }, []);

  useEffect(() => {
    const key = window.localStorage.getItem(keyStorage);
    if (!key) return;
    signIn(key).catch((reason) => setSignInError(messageOf(reason))).finally(() => setStarting(false));
  }, [signIn]);

  useEffect(() => {
    if (drafts.length === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [drafts.length > 0]);

  const changeDraft = (id: number, change: (draft: Draft) => Draft) =>
    setDrafts((current) => current.map((draft) => (draft.id === id ? change(draft) : draft)));

  const changeFrame = (id: number, file: string, change: Partial<EditorFrame>) =>
    changeDraft(id, (draft) => ({
      ...draft,
      frames: draft.frames.map((frame) => (frame.file === file ? { ...frame, ...change } : frame))
    }));

  const prepare = async (jobs: Array<{ id: number; scan: Scan }>) => {
    const worker = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const { id, scan } = job;
        try {
          changeFrame(id, scan.name, { ...await prepareScan(await scan.read()), state: 'ready' });
        } catch {
          changeFrame(id, scan.name, { state: 'failed' });
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  };

  const addEntries = async (read: () => Promise<Entry[]>) => {
    setOpening(true);
    setError('');
    setNotes([]);
    setPublished(null);
    try {
      const groups = await groupScans(await read());
      const known = new Set([...archive, ...drafts].map((roll) => roll.slug.toLowerCase()));
      const skipped = groups.filter((group) => known.has(rollSlug(group.name).toLowerCase()));
      const fresh = groups.filter((group) => !skipped.includes(group));
      const added = fresh.map((group) => {
        const title = group.title ?? group.name;
        return {
          scans: group.scans,
          draft: {
            id: nextId.current++,
            title,
            slug: rollSlug(title),
            isNew: true,
            existingFiles: [],
            cover: group.cover ?? group.scans[0].name,
            featured: false,
            frames: group.scans.map((scan) => ({ file: scan.name, labels: scan.labels, state: 'preparing' as const }))
          }
        };
      });
      setDrafts((current) => [...current, ...added.map((item) => item.draft)]);
      if (added[0]) setActiveId(added[0].draft.id);
      if (skipped.length > 0) {
        setNotes([`Already in the archive, so left out: ${skipped.map((group) => group.name).join(', ')}.`]);
      }
      if (groups.length === 0) setError('No scans found in there. JPEG, PNG and WebP files work, also inside a zip.');
      void prepare(added.flatMap(({ draft, scans }) => scans.map((scan) => ({ id: draft.id, scan }))));
    } catch (reason) {
      setError(`Could not open that: ${messageOf(reason)}`);
    } finally {
      setOpening(false);
    }
  };

  const editRoll = async (roll: ArchiveRoll) => {
    setError('');
    setOpening(true);
    try {
      const [gallery, photos] = await Promise.all([
        roll.gallerySha ? github!.readJson<GalleryFile>(roll.gallerySha) : {},
        roll.photosSha ? github!.readJson<PhotosFile>(roll.photosSha) : {}
      ]);
      const loaded = rollFromFiles(gallery, photos, roll.files);
      const id = nextId.current++;
      setDrafts([{
        ...loaded,
        id,
        title: loaded.title || roll.slug,
        slug: roll.slug,
        isNew: false,
        existingFiles: roll.files,
        frames: loaded.frames.map((frame) => ({
          ...frame,
          state: 'ready',
          preview: thumbs.get(`${roll.slug}/${frame.file}`)
            ?? `https://raw.githubusercontent.com/${owner}/${name}/${branch}/public/content/galleries/${[roll.slug, frame.file].map(encodeURIComponent).join('/')}`
        }))
      }]);
      setActiveId(id);
      setPublished(null);
      window.scrollTo(0, 0);
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setOpening(false);
    }
  };

  const discard = (draft: Draft) => {
    if (!window.confirm(draft.isNew ? `Discard roll ${draft.title}? Its labels will be lost.` : 'Discard these changes?')) return;
    setDrafts((current) => current.filter((item) => item.id !== draft.id));
    setNotes([]);
    setError('');
  };

  const publish = async () => {
    setError('');
    setPublishing('Starting');
    try {
      const commit = await publishRolls(github!, drafts, (done, total) =>
        setPublishing(done < total ? `Uploading ${done + 1} of ${total}` : 'Saving'));
      setPublished({ commit, slugs: drafts.map((draft) => draft.slug), state: 'building' });
      setDrafts([]);
      setNotes([]);
      window.scrollTo(0, 0);
      setArchive(await github!.readArchive().catch(() => archive));
    } catch (reason) {
      setError(`Not published. ${messageOf(reason)} Your labels are still here, press Publish to continue.`);
    } finally {
      setPublishing('');
    }
  };

  const leave = () => {
    if (drafts.length === 0 || window.confirm('Leave without publishing? Your labels will be lost.')) navigate('/');
  };

  const signOut = () => {
    if (drafts.length > 0 && !window.confirm('Sign out without publishing? Your labels will be lost.')) return;
    window.localStorage.removeItem(keyStorage);
    setDrafts([]);
    setPublished(null);
    setSignInError('');
    setGitHub(null);
  };

  const frameCount = drafts.reduce((sum, draft) => sum + draft.frames.length, 0);
  const unplaced = drafts.flatMap((draft) => draft.frames).filter((frame) => !String(frame.labels.location ?? '').trim()).length;
  const headline = !github ? 'Upload'
    : drafts.length === 0 ? 'Add film.'
      : active.isNew ? <>{frameCount} photographs, ready to label.</>
        : <>Editing <i>{active.title}</i>.</>;

  return (
    <main className="site-shell admin-shell">
      <nav className="site-nav" aria-label="Upload navigation">
        <div className="site-nav-left">
          <button type="button" className="site-wordmark" onClick={leave}>Full archive</button>
          <span>Upload</span>
        </div>
        {github ? (
          <span className="admin-storage">
            {usedMegabytes} of about {recommendedMegabytes} MB used
            {usedMegabytes > recommendedMegabytes * 0.8 ? <b>. Time to expand, see the README</b> : null}
          </span>
        ) : <span />}
        <div className="site-nav-actions">
          {github ? <button type="button" onClick={signOut}>Sign out</button> : null}
        </div>
      </nav>

      <header className="page-intro admin-intro">
        <h1 className="page-intro-title">{headline}</h1>
      </header>

      {error ? <p className="admin-error" role="alert">{error}</p> : null}
      {notes.map((note) => <p className="admin-note" key={note}>{note}</p>)}

      {!github && !starting ? <SignIn onReady={signIn} initialError={signInError} /> : null}
      {!github && starting ? <p className="admin-note">Opening the archive</p> : null}

      {published ? (
        <div className="admin-published" role="status">
          <p>
            {published.state === 'building' ? 'Published. The site is rebuilding, usually a few minutes. You can close this page.' : null}
            {published.state === 'live' ? 'Live now.' : null}
            {published.state === 'slow' ? 'Published, but the site has not changed after 25 minutes. The build log in Cloudflare will say why.' : null}
          </p>
          {published.state === 'live' ? published.slugs.map((slug) => (
            <a key={slug} href={`${site.url}/g/${slug}`}>Open {slug}</a>
          )) : null}
        </div>
      ) : null}

      {github && drafts.length === 0 ? (
        <>
          <DropZone onEntries={addEntries} busy={opening} />
          <section className="collections-index admin-rolls" aria-label="Rolls in the archive">
            {[...archive].reverse().map((roll) => (
              <button type="button" key={roll.slug} className="admin-roll" onClick={() => editRoll(roll)}>
                <span className="collection-row-title">{roll.slug}</span>
                <span>{String(roll.files.length).padStart(3, '0')}</span>
                <span className="collection-row-strip" aria-hidden="true">
                  {roll.files.slice(0, 6).map((file) => {
                    const thumb = thumbs.get(`${roll.slug}/${file}`);
                    return thumb ? <img key={file} src={thumb} alt="" loading="lazy" /> : null;
                  })}
                </span>
                <span className="admin-roll-edit">Edit</span>
              </button>
            ))}
          </section>
        </>
      ) : null}

      {github && active ? (
        <>
          <div className="admin-tabs">
            {drafts.length > 1 ? drafts.map((draft) => (
              <button
                type="button"
                key={draft.id}
                className={draft === active ? 'is-active' : ''}
                aria-pressed={draft === active}
                onClick={() => setActiveId(draft.id)}
              >
                {draft.title || 'Untitled'} <span>{String(draft.frames.length).padStart(2, '0')}</span>
              </button>
            )) : null}
            <button type="button" className="admin-discard" onClick={() => discard(active)}>
              {active.isNew ? 'Discard roll' : 'Discard changes'}
            </button>
          </div>
          <RollEditor draft={active} suggestions={suggestions} onChange={(change) => changeDraft(active.id, change)} />
          <div className="filter-dock admin-dock">
            <div className="filter-bar">
              <p aria-live="polite">
                {publishing || problem?.message || (unplaced > 0 ? `${unplaced} without a place` : 'Every frame has a place')}
              </p>
              {problem && problem.draft !== active && !publishing ? (
                <button type="button" className="filter-clear" onClick={() => setActiveId(problem.draft.id)}>Show</button>
              ) : null}
              <button type="button" className="admin-primary" onClick={publish} disabled={Boolean(publishing || problem)}>
                {active.isNew ? `Publish ${drafts.length === 1 ? 'roll' : `${drafts.length} rolls`}` : 'Publish changes'}
              </button>
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}
