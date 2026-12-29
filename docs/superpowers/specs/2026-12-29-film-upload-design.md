# Adding film to the archive: design

Approved in conversation on 2026-12-29 ("sounds right, run with it").

## Why

Rolls stopped being added because each one meant hand-writing a label for every frame. In the existing 15 rolls the camera and lens never change within a roll, the film changes in one, and the place changes at most five times. Labelling should cost one line per roll plus one per place.

## Goals

- `/admin`: drop what the lab sends, label it by roll and by run of frames, publish. Works on a phone.
- One lab order can hold several rolls (order `0144` holds `2492`, `2493`, `2494`, `6467`, `6468`). Take the whole folder or zip, and skip rolls already in the archive.
- If a `photos.json` or `gallery.json` comes along with the scans, use its labels.
- Edit existing rolls the same way.
- Only new photographs are processed when the site builds.
- Rolls and photographs are real pages with link previews. Newest rolls first. Titles read "Sigulda, 01". A Film filter. Images are cached by browsers.
- The look stays as it is: white, black, `#0b63ff`, Instrument Serif, Inter, JetBrains Mono.

## Not doing

Deleting whole rolls, adding frames to a published roll, moving photographs out of GitHub, comments or accounts.

## Approaches

1. **Upload page that writes to GitHub (picked).** Nothing new to host; every change is a commit that can be undone.
2. Ready-made Git CMS. Still one form per photograph, which is the original problem.
3. Upload tool on the computer. No login, but needs a terminal and never works from a phone.

**Login.** The page talks to GitHub directly with a token that can only write to this repository. The token is entered once per device and stays in that browser. Without it the page can do nothing, so there is no server, password store or Cloudflare setting to maintain. This is simpler than the Cloudflare login mentioned in the conversation and protects the same thing.

## Growing later

GitHub recommends repositories under 1 GB; the archive uses about 330 MB and a roll about 20 MB. The upload page shows how much is used. All storage calls live in `src/admin/github.ts`, and the site only reads the paths written by the generator, so moving photographs to Cloudflare R2 means replacing that one file and the generator's source folder.

## Rules

- Scans wider or taller than 2000 px are resized to 2000 px in the browser, matching the existing archive.
- Labels shared by every frame go in `gallery.json` `defaults`; only differences go in `photos.json`. Existing files keep working unchanged.
- A scanner's own EXIF (camera "Multiple Frame Scanner FS", scan date) is never shown as the camera or the date taken.
- Photograph ids (`<roll>/<file name>`) do not change, so existing favorites and `?photo=` links keep working.
- A build reuses an already processed image only if the source and the image both match their recorded checksums. Otherwise it processes the photograph again.
