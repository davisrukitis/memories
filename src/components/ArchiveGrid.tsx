import { lazy, Suspense, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Photo } from '../generated/gallery-data';
import { assetPath } from '../lib/base';
import { gsap, ScrollTrigger, useGSAP } from '../lib/motion';

type ArchiveGridProps = {
  photos: Photo[];
  ariaLabel?: string;
  motionKey?: string;
  paletteMode?: boolean;
};


const LazyPhotoLightbox = lazy(() => import('./PhotoLightbox').then((module) => ({
  default: module.PhotoLightbox
})));

const OPEN_PHOTO_EVENT = 'rukitis:open-archive-photo';

export function openArchivePhoto(photoId: string) {
  window.dispatchEvent(new CustomEvent<string>(OPEN_PHOTO_EVENT, { detail: photoId }));
}

type HoverMotionState = {
  timeline: ReturnType<typeof gsap.timeline> | null;
  imageX: ReturnType<typeof gsap.quickTo>;
  imageY: ReturnType<typeof gsap.quickTo>;
};

const hoverStates = new WeakMap<HTMLElement, HoverMotionState>();

function photoFromQuery() {
  return new URLSearchParams(window.location.search).get('photo');
}

function setPhotoQuery(photoId?: string) {
  const url = new URL(window.location.href);
  if (photoId) url.searchParams.set('photo', photoId);
  else url.searchParams.delete('photo');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

function revealLoadedThumbnail(image: HTMLImageElement, paletteMode: boolean) {
  if (image.dataset.revealed === 'true') {
    gsap.set(image, { opacity: paletteMode ? 0 : 1 });
    return;
  }
  image.dataset.revealed = 'true';

  const skeleton = image.parentElement?.querySelector<HTMLElement>('.archive-skeleton');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (reducedMotion || paletteMode) {
    gsap.set(image, { opacity: paletteMode ? 0 : 1 });
    if (skeleton) gsap.set(skeleton, { opacity: 0 });
    return;
  }

  const timeline = gsap.timeline({ defaults: { overwrite: true } });
  timeline.to(image, {
    opacity: 1,
    duration: 0.3,
    ease: 'power2.out'
  });

  if (skeleton) {
    timeline.to(skeleton, {
      opacity: 0,
      duration: 0.22,
      ease: 'power2.out'
    }, '<0.04');
  }
}

function readableText(hex: string) {
  const normalized = hex.replace('#', '');
  if (normalized.length !== 6) return '#090909';
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.62 ? '#090909' : '#ffffff';
}

function getHoverState(button: HTMLButtonElement) {
  const existing = hoverStates.get(button);
  if (existing) return existing;

  const image = button.querySelector<HTMLImageElement>('.archive-thumb');
  if (!image) return null;

  const state: HoverMotionState = {
    timeline: null,
    imageX: gsap.quickTo(image, 'x', { duration: 0.55, ease: 'power3.out' }),
    imageY: gsap.quickTo(image, 'y', { duration: 0.55, ease: 'power3.out' })
  };
  hoverStates.set(button, state);
  return state;
}

function updateHoverOrigin(event: ReactPointerEvent<HTMLButtonElement>, paletteMode: boolean) {
  if (paletteMode || event.pointerType !== 'mouse') return;

  const button = event.currentTarget;
  const overlay = button.querySelector<HTMLElement>('.archive-hover-color');
  const state = getHoverState(button);
  if (!overlay || !state) return;

  const rect = button.getBoundingClientRect();
  const xProgress = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1)));
  const yProgress = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(rect.height, 1)));

  gsap.set(overlay, {
    left: `${(xProgress * 100).toFixed(2)}%`,
    top: `${(yProgress * 100).toFixed(2)}%`
  });

  state.imageX(gsap.utils.interpolate(-3, 3, xProgress));
  state.imageY(gsap.utils.interpolate(-3, 3, yProgress));
}

function beginColorField(event: ReactPointerEvent<HTMLButtonElement>, paletteMode: boolean) {
  if (paletteMode || event.pointerType !== 'mouse') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  updateHoverOrigin(event, paletteMode);
  const button = event.currentTarget;
  const overlay = button.querySelector<HTMLElement>('.archive-hover-color');
  const state = getHoverState(button);
  if (!overlay || !state) return;

  state.timeline?.kill();
  gsap.killTweensOf(overlay);
  gsap.set(overlay, {
    opacity: 0,
    scale: 0.025,
    borderRadius: '50%'
  });

  state.timeline = gsap.timeline({ defaults: { overwrite: true } })
    .to(overlay, {
      opacity: 0.98,
      scale: 0.24,
      duration: 0.55,
      ease: 'power2.out'
    })
    .to(overlay, {
      scale: 0.68,
      borderRadius: '34%',
      duration: 0.95,
      ease: 'power3.inOut'
    }, '-=0.05')
    .to(overlay, {
      scale: 1.16,
      borderRadius: '9%',
      duration: 1.15,
      ease: 'sine.inOut'
    });
}

function endColorField(event: ReactPointerEvent<HTMLButtonElement>, paletteMode: boolean) {
  if (paletteMode || event.pointerType !== 'mouse') return;

  const button = event.currentTarget;
  const overlay = button.querySelector<HTMLElement>('.archive-hover-color');
  const state = getHoverState(button);
  if (!overlay || !state) return;

  state.timeline?.kill();
  state.timeline = null;
  state.imageX(0);
  state.imageY(0);

  gsap.to(overlay, {
    scale: 0.04,
    opacity: 0,
    borderRadius: '50%',
    duration: 1.15,
    ease: 'power3.inOut',
    overwrite: true
  });
}

export function ArchiveGrid({ photos, ariaLabel = 'Photograph archive', motionKey = '', paletteMode = false }: ArchiveGridProps) {
  const root = useRef<HTMLElement>(null);
  const initialPhoto = useMemo(() => photoFromQuery(), []);
  const [activeId, setActiveId] = useState<string | null>(() => {
    if (!initialPhoto) return null;
    return photos.some((photo) => photo.id === initialPhoto) ? initialPhoto : null;
  });

  const activeIndex = activeId ? photos.findIndex((photo) => photo.id === activeId) : -1;

  useEffect(() => {
    if (activeId && activeIndex < 0) {
      setActiveId(null);
      setPhotoQuery();
    }
  }, [activeId, activeIndex]);

  useEffect(() => {
    const onOpenPhoto = (event: Event) => {
      const photoId = (event as CustomEvent<string>).detail;
      if (!photoId || !photos.some((photo) => photo.id === photoId)) return;
      setActiveId(photoId);
      setPhotoQuery(photoId);
    };

    window.addEventListener(OPEN_PHOTO_EVENT, onOpenPhoto);
    return () => window.removeEventListener(OPEN_PHOTO_EVENT, onOpenPhoto);
  }, [photos]);

  useGSAP(() => {
    if (!root.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const tiles = gsap.utils.toArray<HTMLElement>('.archive-cell');
    gsap.set(tiles, { opacity: 0, scale: 0.985, transformOrigin: 'center center' });

    ScrollTrigger.batch(tiles, {
      start: 'top 101%',
      once: true,
      batchMax: 42,
      interval: 0.04,
      onEnter: (batch) => {
        gsap.to(batch, {
          opacity: 1,
          scale: 1,
          duration: 0.42,
          stagger: 0.009,
          ease: 'power2.out',
          overwrite: true
        });
      }
    });

    ScrollTrigger.refresh();
  }, { scope: root, dependencies: [motionKey, photos.length], revertOnUpdate: true });

  useGSAP(() => {
    if (!root.current) return;
    const loadedImages = root.current.querySelectorAll<HTMLImageElement>('.archive-thumb[data-revealed="true"]');
    const blocks = root.current.querySelectorAll<HTMLElement>('.archive-color-block');
    const hoverBlocks = root.current.querySelectorAll<HTMLElement>('.archive-hover-color');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (paletteMode) {
      gsap.set(hoverBlocks, { opacity: 0, scale: 0.025, borderRadius: '50%' });
    }

    if (reducedMotion) {
      gsap.set(loadedImages, { opacity: paletteMode ? 0 : 1 });
      gsap.set(blocks, { opacity: paletteMode ? 1 : 0 });
      return;
    }

    gsap.to(loadedImages, {
      opacity: paletteMode ? 0 : 1,
      duration: 0.42,
      ease: 'power2.out',
      overwrite: true
    });
    gsap.to(blocks, {
      opacity: paletteMode ? 1 : 0,
      duration: 0.52,
      stagger: { amount: 0.16, from: 'random' },
      ease: 'power2.out',
      overwrite: true
    });
  }, { scope: root, dependencies: [paletteMode] });

  const open = (photo: Photo) => {
    setActiveId(photo.id);
    setPhotoQuery(photo.id);
  };

  const close = () => {
    setActiveId(null);
    setPhotoQuery();
  };

  if (photos.length === 0) {
    return <p className="empty-state">No photographs match these filters.</p>;
  }

  return (
    <>
      <section ref={root} className={`archive-grid${paletteMode ? ' is-palette' : ''}`} aria-label={ariaLabel}>
        {photos.map((photo, index) => (
          <figure className="archive-cell" key={photo.id}>
            <button
              type="button"
              className="archive-photo"
              onClick={() => open(photo)}
              onPointerEnter={(event) => beginColorField(event, paletteMode)}
              onPointerMove={(event) => updateHoverOrigin(event, paletteMode)}
              onPointerLeave={(event) => endColorField(event, paletteMode)}
              aria-label={`Open ${photo.alt}`}
            >
              <span className="archive-skeleton" aria-hidden="true" />
              <span
                className="archive-hover-color"
                style={{ backgroundColor: photo.dominantColor }}
                aria-hidden="true"
              />
              <span
                className="archive-color-block"
                style={{ backgroundColor: photo.dominantColor, color: readableText(photo.dominantColor) }}
                aria-hidden="true"
              >
                <span>{photo.dominantColor.toUpperCase()}</span>
              </span>
              <img
                className="archive-thumb"
                src={assetPath(photo.thumbSrc)}
                alt={photo.alt}
                width="320"
                height="320"
                loading={index < 18 ? 'eager' : 'lazy'}
                fetchPriority={index < 8 ? 'high' : 'auto'}
                decoding="async"
                onLoad={(event) => revealLoadedThumbnail(event.currentTarget, paletteMode)}
                ref={(node) => {
                  if (node?.complete && node.naturalWidth > 0) revealLoadedThumbnail(node, paletteMode);
                }}
              />
            </button>
          </figure>
        ))}
      </section>

      {activeIndex >= 0 ? (
        <Suspense fallback={null}>
          <LazyPhotoLightbox
            photos={photos}
            index={activeIndex}
            onIndexChange={(nextIndex) => {
              const next = photos[nextIndex];
              setActiveId(next.id);
              setPhotoQuery(next.id);
            }}
            onClose={close}
          />
        </Suspense>
      ) : null}
    </>
  );
}
