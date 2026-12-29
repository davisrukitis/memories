import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { formatDate, typedDate } from '../lib/dates';
import { frameNumber } from '../lib/photos';
import { site } from '../site';
import type { Draft, Suggestions } from './drafts';
import { commonValue, describeRoll, rollSlug } from './roll';

type LabelKey = 'camera' | 'lens' | 'film' | 'takenOn' | 'location' | 'country' | 'caption';

const fields: Array<{ key: LabelKey; label: string; hint: string }> = [
  { key: 'location', label: 'Place', hint: 'Sigulda' },
  { key: 'country', label: 'Country', hint: 'Latvia' },
  { key: 'takenOn', label: 'Date', hint: 'June 2026' },
  { key: 'camera', label: 'Camera', hint: 'Zenit 11' },
  { key: 'lens', label: 'Lens', hint: 'Fixed lens? Leave empty' },
  { key: 'film', label: 'Film', hint: 'Fomapan 400' },
  { key: 'caption', label: 'Caption', hint: 'Optional' }
];

type RollEditorProps = {
  draft: Draft;
  suggestions: Suggestions;
  onChange: (change: (draft: Draft) => Draft) => void;
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function RollEditor({ draft, suggestions, onChange }: RollEditorProps) {
  const listId = useId();
  const scopeRow = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const [labelsInView, setLabelsInView] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The first frame of a range. "Open" until the last frame is chosen or a label is typed.
  const [anchor, setAnchor] = useState<{ index: number; open: boolean } | null>(null);

  const clear = () => {
    setSelected(new Set());
    setAnchor(null);
  };

  useEffect(clear, [draft.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // On a phone the labels and the frames do not fit on one screen, so a button jumps between them.
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setLabelsInView(entry.isIntersecting));
    observer.observe(scopeRow.current!);
    return () => observer.disconnect();
  }, []);

  const scope = selected.size > 0 ? draft.frames.filter((frame) => selected.has(frame.file)) : draft.frames;
  const summary = describeRoll(draft.frames).description;

  const select = (index: number, event: MouseEvent) => {
    const { file } = draft.frames[index];
    if (event.metaKey || event.ctrlKey) {
      const next = new Set(selected);
      if (!next.delete(file)) next.add(file);
      setSelected(next);
      setAnchor({ index, open: false });
      return;
    }
    if (selected.size === 1 && selected.has(file)) {
      clear();
      return;
    }
    if (anchor && anchor.index !== index && (event.shiftKey || anchor.open)) {
      const [from, to] = [anchor.index, index].sort((a, b) => a - b);
      setSelected(new Set(draft.frames.slice(from, to + 1).map((frame) => frame.file)));
      setAnchor({ index: anchor.index, open: false });
      return;
    }
    setSelected(new Set([file]));
    setAnchor({ index, open: true });
  };

  const setLabel = (key: LabelKey, value: string) => {
    const files = new Set(scope.map((frame) => frame.file));
    const country = key === 'location' ? suggestions.countryOf.get(value.trim()) : undefined;
    setAnchor((current) => current && { ...current, open: false });
    onChange((current) => ({
      ...current,
      frames: current.frames.map((frame) => (files.has(frame.file)
        ? { ...frame, labels: { ...frame.labels, [key]: value, ...(country ? { country } : {}) } }
        : frame))
    }));
  };

  const removeSelected = () => {
    onChange((current) => ({ ...current, frames: current.frames.filter((frame) => !selected.has(frame.file)) }));
    clear();
  };

  return (
    <div className="roll-editor">
      <aside className="roll-panel">
        <div className="roll-field roll-title">
          <label htmlFor={`${listId}-title`}>Roll</label>
          <input
            id={`${listId}-title`}
            value={draft.title}
            placeholder="0149DR"
            onChange={(event) => {
              const title = event.target.value;
              onChange((current) => ({ ...current, title, slug: current.isNew ? rollSlug(title) : current.slug }));
            }}
          />
          <small>{draft.slug ? `${new URL(site.url).host}/g/${draft.slug}` : 'The lab number or any name'}</small>
        </div>

        <div className="roll-scope" aria-live="polite" ref={scopeRow}>
          <strong>{selected.size > 0 ? plural(selected.size, 'frame') : `All ${plural(draft.frames.length, 'frame')}`}</strong>
          {selected.size > 0 ? (
            <button type="button" onClick={clear}>Back to all</button>
          ) : (
            <span>Pick frames to label only those</span>
          )}
        </div>

        {fields.map(({ key, label, hint }) => {
          if (key === 'caption' && selected.size !== 1) return null;
          const value = commonValue(scope, key);
          const options = key === 'takenOn' || key === 'caption' ? undefined : suggestions[key];
          const date = key === 'takenOn' && value ? typedDate(value) : undefined;
          const dateNote = key !== 'takenOn' || !value ? '' : date ? formatDate(date) : 'Not a date yet';
          return (
            <div className="roll-field" key={key}>
              <label htmlFor={`${listId}-field-${key}`}>{label}</label>
              <input
                id={`${listId}-field-${key}`}
                value={value ?? ''}
                placeholder={value === undefined ? 'Several' : hint}
                list={options ? `${listId}-${key}` : undefined}
                autoComplete="off"
                onChange={(event) => setLabel(key, event.target.value)}
              />
              {options ? (
                <datalist id={`${listId}-${key}`}>
                  {options.map((option) => <option value={option} key={option} />)}
                </datalist>
              ) : null}
              {dateNote && dateNote !== value ? <small>{dateNote}</small> : null}
            </div>
          );
        })}

        {selected.size > 0 ? (
          <div className="roll-actions">
            {selected.size === 1 ? (
              <button type="button" onClick={() => onChange((current) => ({ ...current, cover: [...selected][0] }))}>
                Use as cover
              </button>
            ) : null}
            <button type="button" onClick={removeSelected} disabled={selected.size === draft.frames.length}>
              Remove {plural(selected.size, 'frame')}
            </button>
          </div>
        ) : null}

        {summary ? <p className="roll-summary">{summary}</p> : null}
      </aside>

      <section className="contact-sheet" ref={sheet} aria-label={`Frames of roll ${draft.title}`}>
        <p className="contact-hint">
          {anchor?.open ? 'Now pick the last frame, or type a label for this one.' : 'Pick the first frame of a place, then the last.'}
        </p>
        <div className="contact-grid">
          {draft.frames.map((frame, index) => {
            const number = frameNumber(frame.file) ?? String(index + 1).padStart(2, '0');
            const place = String(frame.labels.location ?? '');
            return (
              <button
                type="button"
                key={frame.file}
                className={`contact-frame${selected.has(frame.file) ? ' is-selected' : ''}`}
                aria-pressed={selected.has(frame.file)}
                aria-label={`Frame ${number}${place ? `, ${place}` : ''}`}
                onClick={(event) => select(index, event)}
              >
                <span className="contact-image">
                  {frame.preview ? <img src={frame.preview} alt="" loading="lazy" decoding="async" /> : null}
                  {frame.state === 'failed' ? <em>Could not open</em> : null}
                  {frame.file === draft.cover ? <em>Cover</em> : null}
                </span>
                <span className="contact-caption"><b>{number}</b>{place}</span>
              </button>
            );
          })}
        </div>
      </section>

      {selected.size > 0 ? (
        <button
          type="button"
          className="contact-jump"
          onClick={() => (labelsInView ? sheet : scopeRow).current?.scrollIntoView({ behavior: 'smooth' })}
        >
          {labelsInView ? 'Back to the frames ↓' : `Label ${plural(selected.size, 'frame')} ↑`}
        </button>
      ) : null}
    </div>
  );
}
