import { useRef } from 'react';
import { assetPath } from '../lib/base';
import { gsap, useGSAP } from '../lib/motion';

type FooterLink = {
  label: string;
  detail: string;
  href: string;
  kind?: 'email';
};

const footerLinks: FooterLink[] = [
  {
    label: 'LinkedIn',
    detail: '/in/davis-rukitis',
    href: 'https://www.linkedin.com/in/davis-rukitis/'
  },
  {
    label: 'rukitis.com',
    detail: 'Visit website',
    href: 'https://www.rukitis.com/'
  },
  {
    label: 'Contact via',
    detail: 'Email',
    href: 'mailto:davis@rukitis.com',
    kind: 'email'
  }
];

function ArrowIcon() {
  return (
    <svg viewBox="0 0 15 15" aria-hidden="true">
      <path d="M1 .7h13.993v13.993h-1.957V4.041l-10.66 10.66-1.383-1.385L11.652 2.657H1V.7Z" fill="currentColor" />
    </svg>
  );
}

function MailIcon() {
  return (
    <svg viewBox="0 0 23 15" aria-hidden="true">
      <path fillRule="evenodd" clipRule="evenodd" d="M0 0h23v14.6H0V0Zm2 3.173V12.6h19V3.173l-9.5 8.136L2 3.173ZM19.295 2H3.705L11.5 8.676 19.295 2Z" fill="currentColor" />
    </svg>
  );
}

function TiltPortraitTile() {
  const root = useRef<HTMLElement>(null);

  useGSAP(() => {
    const tile = root.current;
    const surface = tile?.querySelector<HTMLElement>('.site-footer-logo-surface');
    const portrait = tile?.querySelector<HTMLImageElement>('.site-footer-logo-background');
    const logo = tile?.querySelector<HTMLImageElement>('.site-footer-logo-mark');
    if (!tile || !surface || !portrait || !logo) return;

    gsap.set(surface, {
      transformPerspective: 900,
      transformOrigin: '50% 50%',
      transformStyle: 'preserve-3d'
    });
    gsap.set(portrait, { scale: 1.035, transformOrigin: '50% 50%' });
    gsap.set(logo, { transformPerspective: 900, transformOrigin: '50% 50%', z: 28 });

    const rotateX = gsap.quickTo(surface, 'rotationX', { duration: 0.7, ease: 'power3.out' });
    const rotateY = gsap.quickTo(surface, 'rotationY', { duration: 0.7, ease: 'power3.out' });
    const surfaceScale = gsap.quickTo(surface, 'scale', { duration: 0.6, ease: 'power3.out' });
    const portraitX = gsap.quickTo(portrait, 'xPercent', { duration: 0.8, ease: 'power3.out' });
    const portraitY = gsap.quickTo(portrait, 'yPercent', { duration: 0.8, ease: 'power3.out' });
    const logoX = gsap.quickTo(logo, 'x', { duration: 0.72, ease: 'power3.out' });
    const logoY = gsap.quickTo(logo, 'y', { duration: 0.72, ease: 'power3.out' });

    const onMove = (event: PointerEvent) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const rect = tile.getBoundingClientRect();
      const px = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1)));
      const py = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(rect.height, 1)));

      rotateY(gsap.utils.interpolate(-7, 7, px));
      rotateX(gsap.utils.interpolate(7, -7, py));
      surfaceScale(1.012);
      portraitX(gsap.utils.interpolate(-1.25, 1.25, px));
      portraitY(gsap.utils.interpolate(-1.25, 1.25, py));
      logoX(gsap.utils.interpolate(-4, 4, px));
      logoY(gsap.utils.interpolate(-4, 4, py));
    };

    const onLeave = () => {
      rotateX(0);
      rotateY(0);
      surfaceScale(1);
      portraitX(0);
      portraitY(0);
      logoX(0);
      logoY(0);
    };

    tile.addEventListener('pointermove', onMove);
    tile.addEventListener('pointerleave', onLeave);
    return () => {
      tile.removeEventListener('pointermove', onMove);
      tile.removeEventListener('pointerleave', onLeave);
    };
  }, { scope: root });

  return (
    <figure ref={root} className="site-footer-logo-tile" aria-label="Dāvis R. monogram">
      <div className="site-footer-logo-surface">
        <img
          className="site-footer-logo-background"
          src={assetPath('davis-portrait.webp')}
          alt=""
          loading="lazy"
          decoding="async"
        />
        <img
          className="site-footer-logo-mark"
          src={assetPath('d-logo.svg')}
          alt="Dāvis R."
          loading="lazy"
          decoding="async"
        />
      </div>
    </figure>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer" aria-label="About and contact">
      <div className="site-footer-main">
        <div className="site-footer-copy">
          <p className="site-footer-quote">Come on, Lou. We like this place.</p>
          <p className="site-footer-name">Dāvis R.</p>
          <p className="site-footer-role">Personal Photo Archive</p>
        </div>

        <div className="site-footer-links">
          {footerLinks.map((link) => (
            <a
              key={link.href}
              className="site-footer-link"
              href={link.href}
              target={link.kind === 'email' ? undefined : '_blank'}
              rel={link.kind === 'email' ? undefined : 'noreferrer'}
              aria-label={link.kind === 'email' ? 'Email davis@rukitis.com' : `${link.label}: ${link.detail}`}
            >
              <span className="site-footer-link-copy">
                <strong>{link.label}</strong>
                <span>{link.detail}</span>
              </span>
              <span className="site-footer-link-icon">
                {link.kind === 'email' ? <MailIcon /> : <ArrowIcon />}
              </span>
            </a>
          ))}
        </div>
      </div>

      <TiltPortraitTile />
    </footer>
  );
}
