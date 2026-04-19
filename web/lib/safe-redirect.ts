export function safePath(raw: string | null, fallback = '/dashboard'): string {
  if (!raw) return fallback;
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  return fallback;
}
