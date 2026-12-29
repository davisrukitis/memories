export type PhotoMetadata = {
  alt?: string;
  caption?: string;
  location?: string;
  country?: string;
  takenOn?: string;
  camera?: string;
  lens?: string;
  film?: string;
  scanner?: string;
  focalLength?: string;
  aperture?: string;
  shutterSpeed?: string;
  iso?: string;
  latitude?: number;
  longitude?: number;
  altitude?: string;
  coordinateSource?: 'exif' | 'json' | 'geocoded';
};

export type Photo = {
  /** "<roll>/<file name>". Favorites and links depend on it, so it never changes. */
  id: string;
  /** Short name used in the photograph's page address. */
  key: string;
  gallery: string;
  galleryTitle?: string;
  src: string;
  thumbSrc: string;
  previewSrc: string;
  socialSrc: string;
  dominantColor: string;
  palette: string[];
  alt: string;
  width: number;
  height: number;
  metadata: PhotoMetadata;
  year: string;
};

export type Gallery = {
  slug: string;
  title: string;
  description: string;
  /** Id of the cover photograph. */
  cover: string;
  date: string;
  location: string;
  country: string;
  featured: boolean;
  photos: Photo[];
};
