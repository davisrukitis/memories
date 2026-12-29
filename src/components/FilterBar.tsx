import { useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../generated/gallery-data';
import { gsap, useGSAP } from '../lib/motion';

export type FilterKey = 'camera' | 'lens' | 'film' | 'year' | 'country';
export type FilterState = Record<FilterKey, string>;

type FilterBarProps = {
  photos: Photo[];
  value: FilterState;
  onChange: (next: FilterState) => void;
};

const labels: Record<FilterKey, string> = {
  camera: 'Camera',
  lens: 'Lens',
  film: 'Film',
  year: 'Year',
  country: 'Country'
};

const keys: FilterKey[] = ['camera', 'lens', 'film', 'year', 'country'];

function readValue(photo: Photo, key: FilterKey) {
  if (key === 'year') return photo.year;
  return photo.metadata[key] ?? '';
}

function matchesFiltersExcept(photo: Photo, filters: FilterState, ignoredKey: FilterKey) {
  return keys.every((key) => {
    if (key === ignoredKey) return true;
    const selected = filters[key];
    if (!selected) return true;
    return readValue(photo, key) === selected;
  });
}

export const emptyFilters: FilterState = {
  camera: '',
  lens: '',
  film: '',
  year: '',
  country: ''
};

export function FilterBar({ photos, value, onChange }: FilterBarProps) {
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [openKey, setOpenKey] = useState<FilterKey | null>(null);

  // Each facet is calculated against all currently selected filters except itself.
  // This means every visible option is guaranteed to leave at least one photograph.
  const facets = useMemo(() => Object.fromEntries(keys.map((key) => {
    const matchingWithoutThisFacet = photos.filter((photo) => matchesFiltersExcept(photo, value, key));
    const counts = new Map<string, number>();

    for (const photo of matchingWithoutThisFacet) {
      const item = readValue(photo, key);
      if (!item) continue;
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }

    const options = [...counts.entries()].sort((a, b) => {
      if (key === 'year') return b[0].localeCompare(a[0]);
      return a[0].localeCompare(b[0]);
    });

    return [key, {
      allCount: matchingWithoutThisFacet.length,
      options
    }];
  })) as Record<FilterKey, {
    allCount: number;
    options: Array<[string, number]>;
  }>, [photos, value]);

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
            <span>{facets[openKey].allCount}</span>
          </button>
          {facets[openKey].options.map(([option, count]) => (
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
          {facets[openKey].options.length === 0 ? <p className="filter-empty">No compatible metadata.</p> : null}
        </div>
      ) : null}

      <div className="filter-bar">
        {keys.map((key) => {
          const disabled = facets[key].options.length === 0 && !value[key];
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
