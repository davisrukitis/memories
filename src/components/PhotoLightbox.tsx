import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../generated/gallery-data';
import { appPath, assetPath } from '../lib/base';
import { toggleFavoritePhotoId, useFavoritePhotoIds } from '../lib/favorites';
import { gsap, useGSAP } from '../lib/motion';
import { PhotoGlobe } from './PhotoGlobe';

type PhotoLightboxProps = {
  photos: Photo[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
};

type MetadataRow = {
  label: string;
  value: string;
};

function formatDate(value?: string) {
  if (!value) return 'Unknown';

  const exactDate = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (exactDate) {
    const [, year, month, day] = exactDate;
    const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (!Number.isNaN(parsed.valueOf())) {
      return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
      }).format(parsed);
    }
  }

  const monthOnly = value.match(/^(\d{4})-(\d{2})$/);
  if (monthOnly) {
    const [, year, month] = monthOnly;
    const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
    if (!Number.isNaN(parsed.valueOf())) {
      return new Intl.DateTimeFormat('en-GB', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
      }).format(parsed);
    }
  }

  if (/^\d{4}$/.test(value)) return value;
  return 'Unknown';
}

function dms(value: number, axis: 'lat' | 'lon') {
  const absolute = Math.abs(value);
  const degrees = Math.floor(absolute);
  const minutesFloat = (absolute - degrees) * 60;
  const minutes = Math.floor(minutesFloat);
  const seconds = (minutesFloat - minutes) * 60;
  const direction = axis === 'lat'
    ? (value >= 0 ? 'N' : 'S')
    : (value >= 0 ? 'E' : 'W');
  return `${degrees}° ${minutes}' ${seconds.toFixed(2)}" ${direction}`;
}

function withUnit(value: string | undefined, suffix: string) {
  if (!value) return '';
  return value.toLowerCase().includes(suffix.trim().toLowerCase()) ? value : `${value}${suffix}`;
}

function metadataRows(photo: Photo): MetadataRow[] {
  const meta = photo.metadata;
  const rows: Array<MetadataRow | null> = [
    meta.location ? { label: 'Location', value: meta.location } : null,
    meta.country ? { label: 'Country', value: meta.country } : null,
    { label: 'Taken on', value: formatDate(meta.takenOn) },
    meta.focalLength ? { label: 'Focal length', value: withUnit(meta.focalLength, ' mm') } : null,
    meta.aperture ? { label: 'Aperture', value: `ƒ/${meta.aperture.replace(/^ƒ\//, '')}` } : null,
    meta.shutterSpeed ? { label: 'Shutter speed', value: meta.shutterSpeed } : null,
    meta.iso ? { label: 'ISO', value: meta.iso } : null,
    typeof meta.latitude === 'number' ? { label: 'Latitude', value: dms(meta.latitude, 'lat') } : null,
    typeof meta.longitude === 'number' ? { label: 'Longitude', value: dms(meta.longitude, 'lon') } : null,
    meta.altitude ? { label: 'Altitude', value: withUnit(meta.altitude, ' m') } : null,
    meta.camera ? { label: 'Camera', value: meta.camera } : null,
    meta.lens ? { label: 'Lens', value: meta.lens } : null,
    meta.film ? { label: 'Film', value: meta.film } : null,
    meta.scanner ? { label: 'Scanner', value: meta.scanner } : null
  ];
  return rows.filter((row): row is MetadataRow => Boolean(row));
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 14 12" aria-hidden="true">
      <path
        d="M0 3.5c0 4 7 8.5 7 8.5s7-4.5 7-8.5C14 1.29 12.687 0 10.5 0 7.875 0 7 3.5 7 3.5S6.125 0 3.5 0C1.312 0 0 1.29 0 3.5Z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth={filled ? 0 : 1}
      />
    </svg>
  );
}

export function PhotoLightbox({ photos, index, onIndexChange, onClose }: PhotoLightboxProps) {
  const root = useRef<HTMLDivElement>(null);
  const previewImage = useRef<HTMLImageElement>(null);
  const fullImage = useRef<HTMLImageElement>(null);
  const swipeStart = useRef<number | null>(null);
  const shareTimer = useRef<number | null>(null);
  const [shareState, setShareState] = useState<'idle' | 'copied'>('idle');
  const likedPhotoIds = useFavoritePhotoIds();
  const photo = photos[index];
  const rows = useMemo(() => metadataRows(photo), [photo]);
  const canNavigate = photos.length > 1;
  const isLiked = likedPhotoIds.has(photo.id);

  const go = useCallback((direction: -1 | 1) => {
    const next = (index + direction + photos.length) % photos.length;
    onIndexChange(next);
  }, [index, photos.length, onIndexChange]);

  const toggleLike = useCallback(() => {
    toggleFavoritePhotoId(photo.id);
  }, [photo.id]);

  const sharePhoto = useCallback(async () => {
    const url = new URL(appPath(`/g/${encodeURIComponent(photo.gallery)}`), window.location.origin);
    url.searchParams.set('photo', photo.id);
    const shareData = {
      title: `${photo.alt} — Rukitis Archive`,
      text: photo.metadata.caption || `A photograph from ${photo.galleryTitle ?? photo.gallery}.`,
      url: url.toString()
    };

    try {
      if (navigator.share) {
        await navigator.share(shareData);
        return;
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareData.url);
      } else {
        const input = document.createElement('textarea');
        input.value = shareData.url;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        input.remove();
      }

      setShareState('copied');
      if (shareTimer.current !== null) window.clearTimeout(shareTimer.current);
      shareTimer.current = window.setTimeout(() => setShareState('idle'), 1800);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.warn('Could not share this photograph.', error);
    }
  }, [photo]);

  const closeAnimated = useCallback(() => {
    if (!root.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onClose();
      return;
    }
    gsap.to(root.current, {
      opacity: 0,
      duration: 0.22,
      ease: 'power2.inOut',
      onComplete: onClose
    });
  }, [onClose]);

  const revealFullImage = useCallback((node: HTMLImageElement) => {
    if (node.dataset.revealed === 'true') return;
    node.dataset.revealed = 'true';

    const preview = previewImage.current;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      gsap.set(node, { opacity: 1 });
      if (preview) gsap.set(preview, { opacity: 0 });
      return;
    }

    const timeline = gsap.timeline({ defaults: { overwrite: true } });
    timeline.to(node, {
      opacity: 1,
      duration: 0.34,
      ease: 'power2.out'
    });

    if (preview) {
      timeline.to(preview, {
        opacity: 0,
        duration: 0.28,
        ease: 'power2.out'
      }, '<0.05');
    }
  }, []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
      if (shareTimer.current !== null) window.clearTimeout(shareTimer.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeAnimated();
      if (event.key === 'ArrowLeft' && canNavigate) go(-1);
      if (event.key === 'ArrowRight' && canNavigate) go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canNavigate, closeAnimated, go]);

  useEffect(() => {
    const preload = [photos[(index - 1 + photos.length) % photos.length], photos[(index + 1) % photos.length]];
    for (const candidate of preload) {
      if (!candidate || candidate.id === photo.id) continue;
      const image = new Image();
      image.src = assetPath(candidate.previewSrc);
    }
  }, [index, photo.id, photos]);

  useGSAP(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(root.current,
      { opacity: 0 },
      { opacity: 1, duration: 0.28, ease: 'power2.out' }
    );
    gsap.fromTo('.lightbox-image-stage',
      { y: 8, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.5, ease: 'power3.out' }
    );
    gsap.fromTo('.lightbox-side > *',
      { y: 8, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.4, stagger: 0.035, ease: 'power2.out' }
    );
  }, { scope: root });

  useGSAP(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo('.lightbox-image-frame',
      { opacity: 0.78, y: 4, scale: 0.998 },
      { opacity: 1, y: 0, scale: 1, duration: 0.3, ease: 'power2.out' }
    );
  }, { scope: root, dependencies: [photo.id], revertOnUpdate: true });

  return (
    <div ref={root} className="lightbox" role="dialog" aria-modal="true" aria-label={`Viewing ${photo.alt}`}>
      <header className="lightbox-topbar">
        <button type="button" onClick={closeAnimated}>Close</button>
        <span>{String(index + 1).padStart(3, '0')} / {String(photos.length).padStart(3, '0')}</span>
        <div className="lightbox-actions">
          <button
            type="button"
            className="lightbox-share"
            onClick={sharePhoto}
            aria-live="polite"
          >
            {shareState === 'copied' ? 'Copied' : 'Share'}
          </button>
          <button
            type="button"
            className={`lightbox-like${isLiked ? ' is-liked' : ''}`}
            onClick={toggleLike}
            aria-pressed={isLiked}
            aria-label={isLiked ? 'Remove from liked photographs' : 'Like this photograph on this device'}
            title={isLiked ? 'Liked on this device' : 'Like on this device'}
          >
            <HeartIcon filled={isLiked} />
          </button>
          <div className="lightbox-arrows">
            <button type="button" onClick={() => go(-1)} disabled={!canNavigate} aria-label="Previous photograph">←</button>
            <button type="button" onClick={() => go(1)} disabled={!canNavigate} aria-label="Next photograph">→</button>
          </div>
        </div>
      </header>

      <div className="lightbox-layout">
        <div
          className="lightbox-image-stage"
          onPointerDown={(event) => { swipeStart.current = event.clientX; }}
          onPointerUp={(event) => {
            if (swipeStart.current === null || !canNavigate) return;
            const delta = event.clientX - swipeStart.current;
            swipeStart.current = null;
            if (Math.abs(delta) > 55) go(delta > 0 ? -1 : 1);
          }}
        >
          <div className="lightbox-image-frame">
            <img
              ref={previewImage}
              key={`${photo.id}-preview`}
              className="lightbox-image lightbox-image-preview"
              src={assetPath(photo.previewSrc)}
              alt=""
              width={photo.width}
              height={photo.height}
              aria-hidden="true"
              draggable={false}
              decoding="async"
            />
            <img
              key={photo.id}
              className="lightbox-image lightbox-image-full"
              src={assetPath(photo.src)}
              alt={photo.alt}
              width={photo.width}
              height={photo.height}
              draggable={false}
              decoding="async"
              fetchPriority="high"
              onLoad={(event) => revealFullImage(event.currentTarget)}
              ref={(node) => {
                fullImage.current = node;
                if (node?.complete && node.naturalWidth > 0) revealFullImage(node);
              }}
            />
          </div>
          {photo.metadata.caption ? <p className="lightbox-caption">{photo.metadata.caption}</p> : null}
        </div>

        <aside className="lightbox-side">
          <div className="lightbox-identity">
            <span>{photo.galleryTitle ?? photo.gallery}</span>
            <strong>{photo.alt}</strong>
          </div>

          <dl className="metadata-list">
            {rows.length > 0 ? rows.map((row) => (
              <div className="metadata-row" key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            )) : (
              <div className="metadata-row metadata-row-empty">
                <dt>Metadata</dt>
                <dd>No metadata added.</dd>
              </div>
            )}
          </dl>

          <PhotoGlobe activePhoto={photo} />
        </aside>
      </div>
    </div>
  );
}
