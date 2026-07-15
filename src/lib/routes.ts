import { appPath, stripBase } from './base';

export type Route =
  | { name: 'home' }
  | { name: 'all' }
  | { name: 'collections' }
  | { name: 'favorites' }
  | { name: 'gallery'; slug: string };

export function parseRoute(pathname = window.location.pathname): Route {
  const clean = (stripBase(pathname).replace(/\/$/, '') || '/');
  if (clean === '/') return { name: 'home' };
  if (clean === '/all') return { name: 'all' };
  if (clean === '/collections') return { name: 'collections' };
  if (clean === '/favorites') return { name: 'favorites' };
  const match = clean.match(/^\/g\/([^/]+)$/);
  if (match) return { name: 'gallery', slug: decodeURIComponent(match[1]) };
  return { name: 'home' };
}

export function navigate(path: string) {
  window.history.pushState({}, '', appPath(path));
  window.dispatchEvent(new PopStateEvent('popstate'));
}
