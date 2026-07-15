import { useEffect, useState } from 'react';

export const FAVORITES_STORAGE_KEY = 'rukitis-photo-archive-likes-v1';
export const FAVORITES_CHANGE_EVENT = 'rukitis:photo-favorites-change';

export function readFavoritePhotoIds() {
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set<string>();
    return new Set(parsed.filter((value): value is string => typeof value === 'string'));
  } catch {
    return new Set<string>();
  }
}

export function writeFavoritePhotoIds(ids: Set<string>) {
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // The archive remains usable when storage is unavailable or blocked.
  }

  window.dispatchEvent(new CustomEvent(FAVORITES_CHANGE_EVENT));
}

export function toggleFavoritePhotoId(photoId: string) {
  const next = readFavoritePhotoIds();
  if (next.has(photoId)) next.delete(photoId);
  else next.add(photoId);
  writeFavoritePhotoIds(next);
  return next;
}

export function useFavoritePhotoIds() {
  const [ids, setIds] = useState<Set<string>>(() => readFavoritePhotoIds());

  useEffect(() => {
    const refresh = () => setIds(readFavoritePhotoIds());
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === FAVORITES_STORAGE_KEY) refresh();
    };

    window.addEventListener(FAVORITES_CHANGE_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(FAVORITES_CHANGE_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return ids;
}
