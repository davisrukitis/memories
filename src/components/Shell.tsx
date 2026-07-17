import { useEffect, useRef, type ReactNode } from 'react';
import { allPhotos, galleries } from '../generated/gallery-data';
import { useFavoritePhotoIds } from '../lib/favorites';
import { navigate } from '../lib/routes';
import { gsap, useGSAP } from '../lib/motion';
import { SiteFooter } from './SiteFooter';

type ShellProps = {
  children: ReactNode;
  motionKey?: string;
  paletteMode?: boolean;
  onPaletteToggle?: () => void;
  onRandom?: () => void;
};

function PointerCoordinates() {
  const readout = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let frame = 0;

    const write = (x: number, y: number) => {
      if (!readout.current) return;
      const px = String(Math.round(x)).padStart(4, '0');
      const py = String(Math.round(y)).padStart(4, '0');
      readout.current.textContent = `X ${px}  Y ${py}`;
    };

    write(window.innerWidth / 2, window.innerHeight / 2);

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => write(event.clientX, event.clientY));
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  return <span ref={readout} className="pointer-coordinates" aria-hidden="true">X 0000&nbsp;&nbsp;Y 0000</span>;
}

export function Shell({ children, motionKey = 'page', paletteMode = false, onPaletteToggle, onRandom }: ShellProps) {
  const root = useRef<HTMLElement>(null);
  const navSwatches = allPhotos.slice(0, 3).map((photo) => photo.dominantColor);
  const favoritePhotoIds = useFavoritePhotoIds();

  useGSAP(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.from('.site-nav > *', {
      y: -5,
      opacity: 0,
      duration: 0.4,
      stagger: 0.035,
      ease: 'power2.out'
    });
  }, { scope: root, dependencies: [motionKey], revertOnUpdate: true });

  return (
    <main ref={root} className="site-shell">
      <nav className="site-nav" aria-label="Primary navigation">
        <div className="site-nav-left">
          <button type="button" className="site-wordmark" onClick={() => navigate('/')}>
            Full archive
          </button>
          <button type="button" onClick={() => navigate('/collections')}>
            Collections&nbsp;{String(galleries.length).padStart(2, '0')}
          </button>
          <button type="button" className="site-favorites-link" onClick={() => navigate('/favorites')}>
            Favorites&nbsp;{String(favoritePhotoIds.size).padStart(2, '0')}
          </button>
        </div>

        <PointerCoordinates />

        {onPaletteToggle || onRandom ? (
          <div className="site-nav-actions">
            {onRandom ? (
              <button type="button" className="random-toggle" onClick={onRandom}>
                Random
              </button>
            ) : null}
            {onPaletteToggle ? (
              <button
                type="button"
                className={`palette-toggle${paletteMode ? ' is-active' : ''}`}
                onClick={onPaletteToggle}
                aria-pressed={paletteMode}
                aria-label={paletteMode ? 'Show photographs' : 'Show color palette'}
              >
                <span className="palette-toggle-swatches" aria-hidden="true">
                  {navSwatches.map((color, index) => (
                    <span key={`${color}-${index}`} style={{ background: color }} />
                  ))}
                </span>
                <span>{paletteMode ? 'Images' : 'Palette'}</span>
              </button>
            ) : null}
          </div>
        ) : <span className="site-nav-spacer" />}
      </nav>

      {children}

      <SiteFooter />
    </main>
  );
}
