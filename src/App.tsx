import { lazy, Suspense, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { allPhotos, galleries, type Gallery, type Photo } from './generated/gallery-data';
import { ArchiveGrid, openArchivePhoto } from './components/ArchiveGrid';
import { emptyFilters, FilterBar, type FilterKey, type FilterState } from './components/FilterBar';
import { Shell } from './components/Shell';
import { appPath, assetPath } from './lib/base';
import { useFavoritePhotoIds } from './lib/favorites';
import { gsap, useGSAP } from './lib/motion';
import { navigate, parseRoute, type Route } from './lib/routes';

const AdminPage = lazy(() => import('./admin/AdminPage'));

/** A shared photograph link opens its roll with that photograph on top. */
function openSharedPhoto(route: Route) {
  if (route.name !== 'gallery' || !route.photoKey) return;
  const photo = galleries
    .find((gallery) => gallery.slug === route.slug)?.photos
    .find((item) => item.key === route.photoKey);
  const query = photo ? `?photo=${encodeURIComponent(photo.id)}` : '';
  window.history.replaceState({}, '', `${appPath(`/g/${encodeURIComponent(route.slug)}`)}${query}`);
}

openSharedPhoto(parseRoute());

function useRoute() {
  const [route, setRoute] = useState<Route>(() => parseRoute());

  useEffect(() => {
    const onPop = () => {
      setRoute(parseRoute());
      window.scrollTo(0, 0);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return route;
}

function InlinePhoto({ photos }: { photos: Photo[] }) {
  const root = useRef<HTMLSpanElement>(null);
  const sequence = useMemo(() => {
    const unique = photos.filter((photo, index, items) => items.findIndex((candidate) => candidate.id === photo.id) === index);
    if (unique.length <= 8) return unique;

    return Array.from({ length: 8 }, (_, index) => {
      const sourceIndex = Math.round((index * (unique.length - 1)) / 7);
      return unique[sourceIndex];
    });
  }, [photos]);

  useGSAP(() => {
    if (!root.current || sequence.length === 0) return;

    const images = gsap.utils.toArray<HTMLImageElement>('.inline-photo-frame', root.current);
    const colorLayer = root.current.querySelector<HTMLElement>('.inline-photo-color');
    if (!images.length || !colorLayer) return;

    gsap.set(images, { opacity: 0, filter: 'blur(0px)', scale: 1 });
    gsap.set(images[0], { opacity: 1, filter: 'blur(0px)', scale: 1 });
    gsap.set(colorLayer, { opacity: 0, backgroundColor: sequence[0]?.dominantColor ?? '#0b63ff' });

    if (sequence.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const timeline = gsap.timeline({ repeat: -1 });

    sequence.forEach((photo, index) => {
      const current = images[index];
      const next = images[(index + 1) % images.length];
      if (!current || !next) return;

      timeline
        .to({}, { duration: 4 })
        .set(colorLayer, { backgroundColor: photo.dominantColor })
        .to(current, {
          filter: 'blur(12px)',
          scale: 1.05,
          opacity: 0.14,
          duration: 0.75,
          ease: 'power2.in'
        })
        .to(colorLayer, {
          opacity: 1,
          duration: 0.75,
          ease: 'power2.inOut'
        }, '<')
        .set(next, { opacity: 1, filter: 'blur(12px)', scale: 1.05 })
        .set(current, { opacity: 0 })
        .to(next, {
          filter: 'blur(0px)',
          scale: 1,
          duration: 1.25,
          ease: 'power3.out'
        })
        .to(colorLayer, {
          opacity: 0,
          duration: 1.25,
          ease: 'power2.out'
        }, '<');
    });

    return () => timeline.kill();
  }, { scope: root, dependencies: [sequence.map((photo) => photo.id).join('|')] });

  if (!sequence[0]) return null;

  return (
    <span ref={root} className="inline-photo" aria-hidden="true">
      {sequence.map((photo, index) => (
        <img
          key={photo.id}
          className="inline-photo-frame"
          src={assetPath(photo.thumbSrc)}
          alt=""
          loading={index === 0 ? 'eager' : 'lazy'}
          decoding="async"
        />
      ))}
      <span className="inline-photo-color" />
    </span>
  );
}

function PageIntro({ children, motionKey }: { children: ReactNode; motionKey: string }) {
  const root = useRef<HTMLElement>(null);
  const hoverLayer = useRef<HTMLHeadingElement>(null);

  useGSAP(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timeline = gsap.timeline({ defaults: { ease: 'power2.out' } });
    timeline
      .from('.page-intro-title-base', { y: 10, opacity: 0, duration: 0.65 })
      .from('.inline-photo', { scale: 0.82, opacity: 0, duration: 0.4 }, '-=0.38');
  }, { scope: root, dependencies: [motionKey], revertOnUpdate: true });

  const moveMask = (event: PointerEvent<HTMLDivElement>) => {
    if (!root.current || !hoverLayer.current || event.pointerType !== 'mouse') return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    gsap.to(root.current, {
      '--headline-x': `${x}px`,
      '--headline-y': `${y}px`,
      duration: 0.28,
      ease: 'power3.out',
      overwrite: true
    });
    gsap.to(hoverLayer.current, { opacity: 1, duration: 0.18, ease: 'power2.out', overwrite: true });
  };

  const leaveMask = () => {
    if (!hoverLayer.current) return;
    gsap.to(hoverLayer.current, { opacity: 0, duration: 0.5, ease: 'power2.out', overwrite: true });
  };

  return (
    <header ref={root} className="page-intro">
      <div className="page-intro-headline" onPointerMove={moveMask} onPointerLeave={leaveMask}>
        <h1 className="page-intro-title page-intro-title-base">{children}</h1>
        <h1 ref={hoverLayer} className="page-intro-title page-intro-title-hover" aria-hidden="true">{children}</h1>
      </div>
    </header>
  );
}

function photoMatches(photo: Photo, filters: FilterState) {
  return (Object.keys(filters) as FilterKey[]).every((key) => {
    const selected = filters[key];
    if (!selected) return true;
    if (key === 'year') return photo.year === selected;
    return photo.metadata[key] === selected;
  });
}

function ArchivePage({
  photos,
  motionKey,
  intro,
  ariaLabel
}: {
  photos: Photo[];
  motionKey: string;
  intro: ReactNode;
  ariaLabel: string;
}) {
  const [filters, setFilters] = useState<FilterState>(emptyFilters);
  const [paletteMode, setPaletteMode] = useState(false);
  const filteredPhotos = useMemo(() => photos.filter((photo) => photoMatches(photo, filters)), [photos, filters]);
  const filterMotionKey = `${motionKey}:${Object.values(filters).join('|')}`;

  const openRandom = () => {
    if (filteredPhotos.length === 0) return;
    const currentId = new URLSearchParams(window.location.search).get('photo');
    const candidates = filteredPhotos.length > 1
      ? filteredPhotos.filter((photo) => photo.id !== currentId)
      : filteredPhotos;
    const photo = candidates[Math.floor(Math.random() * candidates.length)];
    if (photo) openArchivePhoto(photo.id);
  };

  useEffect(() => {
    setFilters(emptyFilters);
    setPaletteMode(false);
  }, [motionKey]);

  return (
    <Shell
      motionKey={motionKey}
      paletteMode={paletteMode}
      onPaletteToggle={() => setPaletteMode((value) => !value)}
      onRandom={openRandom}
    >
      <PageIntro motionKey={motionKey}>{intro}</PageIntro>
      <div className="archive-wrap">
        <div className="archive-status" aria-live="polite">
          <span>{String(filteredPhotos.length).padStart(3, '0')} photographs</span>
          {filteredPhotos.length !== photos.length ? <span>of {String(photos.length).padStart(3, '0')}</span> : <span>{paletteMode ? 'chromatic index' : 'visual index'}</span>}
        </div>
        <ArchiveGrid
          photos={filteredPhotos}
          ariaLabel={ariaLabel}
          motionKey={filterMotionKey}
          paletteMode={paletteMode}
        />
      </div>
      <FilterBar photos={photos} value={filters} onChange={setFilters} />
    </Shell>
  );
}

function HomePage() {
  return (
    <ArchivePage
      photos={allPhotos}
      motionKey="home"
      ariaLabel="All photographs"
      intro={<>A visual index of {allPhotos.length} <InlinePhoto photos={allPhotos} /> photographs.</>}
    />
  );
}


function FavoritesPage() {
  const favoritePhotoIds = useFavoritePhotoIds();
  const favoritePhotos = useMemo(
    () => allPhotos.filter((photo) => favoritePhotoIds.has(photo.id)),
    [favoritePhotoIds]
  );

  return (
    <ArchivePage
      photos={favoritePhotos}
      motionKey={`favorites-${favoritePhotos.map((photo) => photo.id).join('|')}`}
      ariaLabel="Favorite photographs on this device"
      intro={<>Your private list of {favoritePhotos.length} <InlinePhoto photos={favoritePhotos.length ? favoritePhotos : allPhotos} /> liked photographs.</>}
    />
  );
}

function GalleryPage({ slug }: { slug: string }) {
  const gallery = useMemo(() => galleries.find((item) => item.slug === slug), [slug]);

  if (!gallery) {
    return (
      <Shell motionKey={`missing-${slug}`}>
        <PageIntro motionKey={`missing-${slug}`}>This collection does not exist.</PageIntro>
        <div className="missing-action">
          <button type="button" onClick={() => navigate('/')}>Back to archive</button>
        </div>
      </Shell>
    );
  }

  const context = [gallery.location, gallery.country, gallery.date].filter(Boolean).join(', ');

  return (
    <ArchivePage
      photos={gallery.photos}
      motionKey={gallery.slug}
      ariaLabel={gallery.title}
      intro={
        <>
          {gallery.photos.length} <InlinePhoto photos={gallery.photos} /> photographs from <i>{gallery.title}</i>{context ? `, ${context}` : ''}.
        </>
      }
    />
  );
}

function CollectionRow({ gallery, index }: { gallery: Gallery; index: number }) {
  const root = useRef<HTMLButtonElement>(null);

  useGSAP(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.from(root.current, {
      y: 8,
      opacity: 0,
      duration: 0.5,
      delay: index * 0.035,
      ease: 'power2.out'
    });
  }, { scope: root, dependencies: [gallery.slug] });

  return (
    <button ref={root} type="button" className="collection-row" onClick={() => navigate(`/g/${gallery.slug}`)}>
      <span>{String(index + 1).padStart(2, '0')}</span>
      <span className="collection-row-title">{gallery.title}</span>
      <span>{gallery.location || gallery.country || '—'}</span>
      <span>{String(gallery.photos.length).padStart(3, '0')}</span>
      <span className="collection-row-strip" aria-hidden="true">
        {gallery.photos.slice(0, 6).map((photo) => (
          <img key={photo.id} src={assetPath(photo.thumbSrc)} alt="" loading="lazy" />
        ))}
      </span>
    </button>
  );
}

function CollectionsPage() {
  return (
    <Shell motionKey="collections">
      <PageIntro motionKey="collections">
        {galleries.length} <InlinePhoto photos={allPhotos} /> collections inside one archive.
      </PageIntro>
      <section className="collections-index" aria-label="Collections">
        {galleries.map((gallery, index) => (
          <CollectionRow key={gallery.slug} gallery={gallery} index={index} />
        ))}
      </section>
    </Shell>
  );
}

export default function App() {
  const route = useRoute();
  if (route.name === 'admin') return <Suspense fallback={null}><AdminPage /></Suspense>;
  if (route.name === 'gallery') return <GalleryPage slug={route.slug} />;
  if (route.name === 'collections') return <CollectionsPage />;
  if (route.name === 'favorites') return <FavoritesPage />;
  return <HomePage />;
}
