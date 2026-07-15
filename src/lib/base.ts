const base = import.meta.env.BASE_URL || '/';
export const basePath = base.endsWith('/') ? base : `${base}/`;

export function stripBase(pathname: string) {
  if (basePath !== '/' && pathname.startsWith(basePath.slice(0, -1))) {
    return pathname.slice(basePath.length - 1) || '/';
  }
  return pathname;
}

export function appPath(path: string) {
  const normalized = path.startsWith('/') ? path.slice(1) : path;
  return `${basePath}${normalized}`.replace(/\/\/$/, '/') || '/';
}

export function assetPath(path: string) {
  const normalized = path.replace(/^\//, '');
  return `${basePath}${normalized}`;
}
