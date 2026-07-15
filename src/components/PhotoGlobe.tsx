import { useMemo, useRef } from 'react';
import { geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldData from 'world-atlas/countries-110m.json';
import type { Photo } from '../generated/gallery-data';
import { gsap, useGSAP } from '../lib/motion';

type PhotoGlobeProps = {
  activePhoto: Photo;
};

const SIZE = 360;
const RADIUS = 168;

export function PhotoGlobe({ activePhoto }: PhotoGlobeProps) {
  const root = useRef<SVGSVGElement>(null);
  const latitude = activePhoto.metadata.latitude;
  const longitude = activePhoto.metadata.longitude;
  const hasCoordinates = typeof latitude === 'number' && typeof longitude === 'number';

  const projection = useMemo(
    () => geoOrthographic()
      .translate([SIZE / 2, SIZE / 2])
      .scale(RADIUS)
      .clipAngle(90)
      .precision(0.6)
      .rotate([-(typeof longitude === 'number' ? longitude : 0), -(typeof latitude === 'number' ? latitude : 0)]),
    [latitude, longitude]
  );

  const land = useMemo(() => {
    const atlas = worldData as unknown as { objects: { countries: unknown } };
    return feature(worldData as never, atlas.objects.countries as never);
  }, []);

  const landPath = useMemo(() => geoPath(projection)(land) ?? '', [projection, land]);
  const point = useMemo(() => {
    if (!hasCoordinates) return null;
    return projection([longitude, latitude]);
  }, [hasCoordinates, latitude, longitude, projection]);

  useGSAP(() => {
    if (!root.current || !point) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    gsap.fromTo('.globe-location-point',
      { scale: 0, opacity: 0, transformOrigin: 'center center' },
      { scale: 1, opacity: 1, duration: 0.55, ease: 'power3.out' }
    );
  }, { scope: root, dependencies: [activePhoto.id], revertOnUpdate: true });

  if (!hasCoordinates || !point) return null;

  const locationLabel = [activePhoto.metadata.location, activePhoto.metadata.country].filter(Boolean).join(', ');

  return (
    <div className="globe-block" aria-label={`Location of ${activePhoto.alt}`}>
      <svg
        ref={root}
        className="photo-globe"
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="img"
        aria-label={`Non-interactive globe showing where this photograph was taken${locationLabel ? `: ${locationLabel}` : ''}`}
      >
        <defs>
          <filter id="globe-location-glow" x="-300%" y="-300%" width="700%" height="700%">
            <feGaussianBlur stdDeviation="7" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="#f7f9ff" />
        <path d={landPath} fill="#dfe8ff" />
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke="#c8d8ff" strokeWidth="1" />
        <g className="globe-location-point">
          <circle cx={point[0]} cy={point[1]} r="25" fill="#0b63ff" opacity="0.14" filter="url(#globe-location-glow)" />
          <circle cx={point[0]} cy={point[1]} r="6" fill="#0b63ff" filter="url(#globe-location-glow)" />
          <circle cx={point[0]} cy={point[1]} r="2.2" fill="#ffffff" />
        </g>
      </svg>
      <div className="globe-caption-group">
        <p className="globe-caption">{locationLabel || 'Photograph location'}</p>
        {activePhoto.metadata.coordinateSource === 'geocoded' ? (
          <p className="globe-source">Geocoded with © OpenStreetMap contributors</p>
        ) : null}
      </div>
    </div>
  );
}
