# Rukitis / Archive

A minimal, static personal photo archive built for a few hundred images rather than a handful of portfolio cards.

The visual system stays deliberately narrow: **white, black, `#0b63ff`**, Instrument Serif, Inter and JetBrains Mono. The main view is a dense square visual index; full-resolution files are only loaded when a photograph is opened.

## Add film

Open [gallery.rukitis.com/admin](https://gallery.rukitis.com/admin).

1. Drop the folder or zip from the lab. An order with several rolls is split by folder, and rolls already in the archive are left out.
2. Fill in camera, lens, film and date once for the whole roll.
3. Pick the first and the last frame of a place, then type the place. Repeat for the next one.
4. Press Publish. The site is live a few minutes later, and the page says when.

Click an existing roll on the same page to change its labels, its cover or remove frames. If the lab folder contains a `photos.json` or `gallery.json` in the format below, its labels are filled in automatically.

**Signing in.** The page needs a GitHub key once per device; it links to a pre-filled form for making one. The key can only write to this repository, and stays in that browser. To cut off a lost device, delete the key in GitHub under Settings, Developer settings, Personal access tokens.

Every publish is one commit, so anything can be undone with `git revert`. Scans larger than 2000 px are resized to 2000 px in the browser, which also drops their EXIF.

### Growing later

GitHub recommends keeping a repository under 1 GB. The upload page shows how much is used; a roll takes about 20 MB. When space runs out, move the photographs to Cloudflare R2: replace `src/admin/github.ts`, the only file that stores anything, and let `scripts/generate-gallery.ts` read from the bucket.

## Overview

- Added a local `/favorites` archive generated from the visitor's liked photograph IDs. `Favorites XX` appears directly under Full archive and Collections and updates immediately.
- Rebuilt gallery hover motion with direct GSAP transforms: a dominant-color veil grows from the pointer while the photograph drifts by only a few pixels through `quickTo()`.
- Reworked the footer into one aligned composition: the copy/links, cursor-tilting blue logo tile and portrait share a common height on large desktop layouts.
- Added large-viewport type scaling so the archive headline and tiny interface text do not feel undersized on 2K/4K displays.
- The lightbox now uses a fixed contain stage, so landscape, portrait, square and panoramic photographs always remain fully visible without cropping or overflowing the viewport.
- The desktop metadata panel no longer has its own scrollbar. Metadata spacing and globe size adapt to viewport height so the complete side panel stays composed as one page.
- Added a white / pale-blue footer with the archive owner statement, LinkedIn, rukitis.com, email contact and `public/davis-portrait.webp`.
- Added a deliberately local-only heart interaction in the lightbox. Likes are stored in `localStorage` on that browser/device, so no database, account system or fake public counter is required.
- Fixed the headline color reveal with an extra-tall cursor mask so letter bottoms and descenders are no longer stranded in blue.
- Photograph hover is now one slow dominant-color field: it grows from the pointer, pauses, then fills the whole square after a sustained hover.
- The inline headline photograph samples up to eight images across the archive, holds each for 4 seconds, then uses a 2-second blur → dominant color → next-image transition.
- The globe coordinate pipeline is now **EXIF GPS → explicit JSON GPS → build-time geocoding from JSON `location + country` → hidden**. Manual coordinates are not required for normal use.
- Compact three-row archive navigation with a desktop-only live `X / Y` pointer readout.
- A **Palette** switch turns the entire archive into color blocks generated from each photograph.
- Every image receives a build-time dominant hex color plus a small four-color palette, with no runtime image analysis.
- The large serif archive statement has a cursor-following blue-to-black radial reveal and a slow multi-image inline fragment transition.
- Dense square archive designed for ~300+ photographs.
- 320×320 WebP thumbnails are generated at build time and lazy-loaded below the first screen.
- `/` shows every photograph across every collection.
- `/g/<gallery-slug>` gives any emphasized collection its own shareable page.
- `/collections` is a quiet index of those separate collections.
- Filters for **Camera, Lens, Film, Year and Country**.
- Build-time EXIF reading where metadata exists.
- Manual metadata through `photos.json` or per-image sidecar JSON files.
- A custom white lightbox with progressive preview loading, metadata, keyboard navigation, touch swiping and shareable `/g/<roll>/<photo>` pages with link previews.
- A non-interactive, light geographic globe below the metadata showing only the active photograph location when coordinates exist.
- GSAP handles interface motion; there are no decorative CSS transition systems.

## Run it

```bash
npm install
npm run dev
```

Production check:

```bash
npm test
npm run build
```

Images that did not change are copied from the live site instead of being processed again (`scripts/reuse.ts`). Set `GALLERY_REUSE=0` to process everything locally.

## Add photographs by hand

The upload page writes the same files described here. To do it manually, create folders inside:

```text
public/content/galleries/
```

For a mostly single-gallery archive, use one main folder:

```text
public/content/galleries/archive/
  gallery.json
  photos.json
  001.jpg
  002.jpg
  003.webp
  ...
```

Any extra folder becomes an optional separate collection and receives a page at `/g/<folder-name>`. Every image from every folder still appears together on `/`.

## Gallery metadata and defaults

`gallery.json` can contain both collection information and defaults shared by many analog scans:

```json
{
  "title": "Archive",
  "description": "Personal photographs.",
  "location": "Riga",
  "country": "Latvia",
  "featured": true,
  "cover": "001.jpg",
  "defaults": {
    "camera": "Nikon F3",
    "lens": "Nikkor 50mm f/1.4",
    "film": "Kodak Portra 400",
    "scanner": "Noritsu HS-1800"
  }
}
```

Defaults are useful when a whole roll shares the same camera, lens, film or scanner.

## Add metadata to individual images

The easiest bulk method is `photos.json` inside the gallery folder:

```json
{
  "001.jpg": {
    "location": "Doha",
    "country": "Qatar",
    "takenOn": "2026-05-09",
    "camera": "Apple iPhone 17 Pro",
    "focalLength": 7,
    "aperture": 1.8,
    "shutterSpeed": "1/2445",
    "iso": 80
  },
  "002.jpg": {
    "location": "Riga",
    "country": "Latvia",
    "takenOn": "2025-09-18",
    "camera": "Leica M6",
    "lens": "Summicron-M 35mm f/2",
    "film": "Kodak Portra 400",
    "scanner": "Noritsu HS-1800"
  }
}
```

Generate empty entries automatically after adding a large batch:

```bash
npm run metadata:init -- --gallery archive
```

That updates `public/content/galleries/archive/photos.json` with any missing filenames without overwriting existing metadata.

For a single-photo override, add a sidecar file next to the image:

```text
001.jpg
001.jpg.json
```

Example:

```json
{
  "caption": "Late afternoon after the rain.",
  "country": "Latvia",
  "takenOn": "2026-04-18"
}
```

## Metadata priority

The generator combines sources in this order, with later values winning:

```text
embedded EXIF
→ gallery defaults
→ photos.json
→ image.ext.json sidecar
```

EXIF written by a film scanner is ignored, because it names the scanner as the camera and the scan date as the date taken.

This means iPhone/JPEG photographs can use their embedded EXIF automatically, while analog scans can be described manually without changing application code.

Supported metadata fields:

```text
alt
caption
location
country
takenOn
camera
lens
film
scanner
focalLength
aperture
shutterSpeed
iso
latitude
longitude
altitude
```

Latitude and longitude should preferably be decimal degrees. DMS strings are also parsed when possible. They are optional: a `location` plus `country` is enough for the build-time geocoder to attempt resolving a globe point.

## How ~300 images behave

The archive does **not** paginate 300 photographs into portfolio pages. It renders them as a dense square visual index.

- Desktop cells are roughly 70–112 CSS pixels depending on viewport width.
- Mobile keeps a similarly dense 5–6-column index when space allows.
- The browser receives generated 320px square WebP thumbnails for the grid rather than loading 300 original scans.
- Images below the first screen use native lazy loading.
- Opening a photo loads a small aspect-correct preview immediately, then the optimized 3200px display image; adjacent photos preload only their previews.
- Filters run locally and instantly over the generated metadata index.
- The palette view is essentially free at runtime: dominant colors and supporting palettes are calculated by Sharp during the build and written into the static photo index.

For this scale, 300 DOM image cells are intentionally simpler and more reliable than virtualization. The expensive part is image bytes, which the thumbnail pipeline avoids.

## Local likes / favorites

The heart in the lightbox is intentionally personal rather than social. Clicking it stores the photograph ID in the visitor's browser under:

```text
rukitis-photo-archive-likes-v1
```

That means:

- no database is required;
- no login or account system is required;
- the state persists on the same browser/device;
- `Favorites XX` in the top-left updates immediately;
- `/favorites` becomes a private, locally generated image list for that browser;
- there is no misleading public like count.

A true shared count across all visitors would require a writable backend or hosted datastore. For this archive, the local favorite behavior keeps the interaction without turning the gallery into a social product.

## Footer

The footer content is defined in:

```text
src/components/SiteFooter.tsx
```

The portrait and monogram assets live at:

```text
public/davis-portrait.webp
public/d-logo.svg
```

Replace either file using the same filename to update the footer without touching component code. The blue logo tile uses GSAP `utils.interpolate()` and `quickTo()` for its pointer-driven perspective tilt.

## Geographic globe

The lightbox globe is deliberately non-interactive. It uses a local world atlas and SVG orthographic projection, so there is no runtime map tile service, API key or interactive-map dependency.

The globe appears only when a usable location can be resolved. Coordinates are resolved in this order:

```text
1. Embedded EXIF GPS
2. Explicit latitude / longitude in gallery JSON or an image sidecar
3. Build-time geocoding of JSON location + country
4. No result → hide the globe
```

The third step uses the public OpenStreetMap Nominatim search service only during the build, deduplicates repeated place names, runs single-threaded at no more than one request per second, and caches successful results in:

```text
public/content/geocoding-cache.json
```

Commit that cache with the archive so repeated builds do not query the same location again. Set `GALLERY_GEOCODE=0` to disable build-time geocoding. For identification, the generator sends an application-specific User-Agent; `GALLERY_GEOCODER_USER_AGENT` can override it, and `NOMINATIM_EMAIL` can optionally add a contact email.

The globe rotates to the active photograph and shows exactly one `#0b63ff` location mark rather than every point in the archive. Its surface uses the same white / pale blue / black language as the rest of the site. When a point was geocoded, a tiny OpenStreetMap attribution appears beneath it.

## Image formats

The gallery handles common web image formats directly and generates WebP thumbnails through Sharp. The generator also includes TIFF/HEIC/HEIF input paths for conversion where the installed Sharp/libvips build supports decoding those formats. For the most predictable GitHub Actions deployment, JPEG, PNG, WebP and AVIF are the safest source formats.

## Site identity

The address and the repository are in:

```text
src/site.ts
```

The default palette is defined in `src/styles.css`:

```css
--paper: #ffffff;
--ink: #090909;
--blue: #0b63ff;
```

## Deploying

Cloudflare Pages builds every push to `main` with `npm run build` and serves `dist/` at `gallery.rukitis.com`. Other branches get a preview address.

`scripts/write-pages.ts` writes a real HTML file for every roll and photograph, so links open normally and show the right picture in chats. `public/_headers` lets browsers keep images for a year; their addresses change whenever the image does.

## Slow connections and loading states

This version does not use an extra skeleton-screen dependency. The archive grid already has deterministic square geometry, so each unloaded thumbnail renders as a quiet near-white placeholder with a restrained blue point; when the thumbnail arrives, GSAP reveals it without layout shift.

The lightbox uses a three-step progressive image path:

```text
placeholder → 960px aspect-correct preview → 3200px display image
```

Adjacent photographs preload only their lightweight previews, so navigation feels immediate without competing with the active full image on a slow connection. Source scans are never sent directly to the browser: the build generates display WebPs capped at 3200px on the long edge.

The project-level `.npmrc` explicitly uses the public npm registry so installs do not inherit the internal registry URL that accidentally appeared in the previous package lock.
