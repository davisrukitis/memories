import { useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../generated/gallery-data';
import { gsap, useGSAP } from '../lib/motion';

export type FilterKey = 'camera' | 'lens' | 'year' | 'country';
export type FilterState = Record<FilterKey, string>;

type FilterBarProps = {
  photos: Photo[];
  value: FilterState;
  onChange: (next: FilterState) => void;
};

const labels: Record<FilterKey, string> = {
  camera: 'Camera',
  lens: 'Lens',
  year: 'Year',
  country: 'Country'
};

const keys: FilterKey[] = ['camera', 'lens', 'year', 'country'];

function readValue(photo: Photo, key: FilterKey) {
  if (key === 'year') return photo.year;
  return photo.metadata[key] ?? '';
}

export const emptyFilters: FilterState = {
  camera: '',
  lens: '',
  year: '',
  country: ''
};

export function FilterBar({ photos, value, onChange }: FilterBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [openKey, setOpenKey] = useState<FilterKey | null>(null);

  const options = useMemo(() => Object.fromEntries(keys.map((key) => {
    const counts = new Map<string, number>();
    for (const photo of photos) {
      const item = readValue(photo, key);
      if (!item) continue;
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }
    const sorted = [...counts.entries()].sort((a, b) => {
      if (key === 'year') return b[0].localeCompare(a[0]);
      return a[0].localeCompare(b[0]);
    });
    return [key, sorted];
  })) as Record<FilterKey, Array<[string, number]>>, [photos]);

  const activeCount = keys.filter((key) => Boolean(value[key])).length;

  useGSAP(() => {
    if (!panel.current || !openKey) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(panel.current,
      { y: 8, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.28, ease: 'power2.out' }
    );
  }, { scope: root, dependencies: [openKey], revertOnUpdate: true });

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpenKey(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenKey(null);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const choose = (key: FilterKey, selected: string) => {
    onChange({ ...value, [key]: selected });
    setOpenKey(null);
  };

  return (
    <div ref={root} className="filter-dock" aria-label="Photo filters">
      {openKey ? (
        <div ref={panel} className="filter-panel" role="dialog" aria-label={`Filter by ${labels[openKey]}`}>
          <button
            type="button"
            className={!value[openKey] ? 'filter-option is-selected' : 'filter-option'}
            onClick={() => choose(openKey, '')}
          >
            <span>All</span>
            <span>{photos.length}</span>
          </button>
          {options[openKey].map(([option, count]) => (
            <button
              type="button"
              key={option}
              className={value[openKey] === option ? 'filter-option is-selected' : 'filter-option'}
              onClick={() => choose(openKey, option)}
            >
              <span>{option}</span>
              <span>{count}</span>
            </button>
          ))}
          {options[openKey].length === 0 ? <p className="filter-empty">No metadata yet.</p> : null}
        </div>
      ) : null}

      <div className="filter-bar">
        {keys.map((key) => {
          const disabled = options[key].length === 0;
          return (
            <button
              type="button"
              key={key}
              className={`filter-trigger${openKey === key ? ' is-open' : ''}${value[key] ? ' has-value' : ''}`}
              onClick={() => setOpenKey((current) => current === key ? null : key)}
              disabled={disabled}
              aria-expanded={openKey === key}
            >
              <span className="filter-label">{labels[key]}</span>
              {value[key] ? <span className="filter-current">{value[key]}</span> : null}
            </button>
          );
        })}
        {activeCount > 0 ? (
          <button type="button" className="filter-clear" onClick={() => onChange(emptyFilters)}>
            Clear {activeCount}
          </button>
        ) : null}
      </div>
    </div>
  );
}
