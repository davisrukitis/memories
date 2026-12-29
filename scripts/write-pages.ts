import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatDate } from '../src/lib/dates';
import type { Photo } from '../src/lib/types';
import { site } from '../src/site';

/**
 * Writes one real HTML file per roll and photograph. The app inside is the same;
 * only the title and preview tags differ, so shared links open normally and show
 * the right picture in chats.
 */

type Page = {
  title: string;
  description: string;
  path: string;
  image?: { path: string; width: number; height: number };
  hidden?: boolean;
};

const escapeHtml = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export function renderPage(template: string, page: Page) {
  let html = template.replace(/<title>.*?<\/title>/, () => `<title>${escapeHtml(page.title)}</title>`);

  const setMeta = (attribute: 'name' | 'property', name: string, content: string | number) => {
    const tag = `<meta ${attribute}="${name}" content="${escapeHtml(String(content))}" />`;
    const existing = new RegExp(`<meta ${attribute}="${name}"[^>]*>`);
    html = existing.test(html)
      ? html.replace(existing, () => tag)
      : html.replace('</head>', () => `  ${tag}\n  </head>`);
  };

  setMeta('name', 'description', page.description);
  setMeta('property', 'og:title', page.title);
  setMeta('property', 'og:description', page.description);
  setMeta('property', 'og:url', `${site.url}${encodeURI(page.path)}`);
  setMeta('name', 'twitter:title', page.title);
  setMeta('name', 'twitter:description', page.description);
  if (page.image) {
    const address = `${site.url}/${encodeURI(page.image.path)}`;
    setMeta('property', 'og:image', address);
    setMeta('property', 'og:image:width', page.image.width);
    setMeta('property', 'og:image:height', page.image.height);
    setMeta('name', 'twitter:image', address);
    setMeta('name', 'twitter:card', 'summary_large_image');
  }
  if (page.hidden) setMeta('name', 'robots', 'noindex');
  return html;
}

function socialImage(photo: Photo) {
  const scale = Math.min(1, 1200 / Math.max(photo.width, photo.height));
  return { path: photo.socialSrc, width: Math.round(photo.width * scale), height: Math.round(photo.height * scale) };
}

async function main() {
  const { galleries } = await import('../src/generated/gallery-data');
  const dist = path.join(process.cwd(), 'dist');
  const template = await fs.readFile(path.join(dist, 'index.html'), 'utf8');
  const suffix = 'Rukitis / Archive';

  const pages: Page[] = [
    { path: '/collections', title: `Collections — ${suffix}`, description: `${galleries.length} collections inside one archive.` },
    { path: '/favorites', title: `Favorites — ${suffix}`, description: 'Photographs liked on this device.' },
    { path: '/admin', title: `Upload — ${suffix}`, description: 'Add film to the archive.', hidden: true }
  ];

  for (const gallery of galleries) {
    const cover = gallery.photos.find((photo) => photo.id === gallery.cover);
    pages.push({
      path: `/g/${gallery.slug}`,
      title: `${gallery.title} — ${suffix}`,
      description: gallery.description || `${gallery.photos.length} photographs.`,
      image: cover && socialImage(cover)
    });
    for (const photo of gallery.photos) {
      const { caption, takenOn, camera, film } = photo.metadata;
      pages.push({
        path: `/g/${gallery.slug}/${photo.key}`,
        title: `${photo.alt} — ${suffix}`,
        description: caption ?? [takenOn && formatDate(takenOn), camera, film].filter(Boolean).join(', '),
        image: socialImage(photo)
      });
    }
  }

  await Promise.all(pages.map(async (page) => {
    const file = path.join(dist, `${page.path}.html`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, renderPage(template, page));
  }));
  // Unknown addresses still get the app, with an honest "not found" status.
  await fs.writeFile(path.join(dist, '404.html'), template);
  console.log(`Wrote ${pages.length} pages.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
