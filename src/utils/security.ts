/**
 * Client-side input sanitization & safe URL validation helpers.
 * Blocks null-byte injection, control characters, javascript:/vbscript:/data: URL injection,
 * and ensures dynamic image sources are strictly allowlisted.
 */

const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
const DANGEROUS_PROTOCOL_REGEX = /^(?:javascript|vbscript|file|blob):/i;

/**
 * Strips null bytes and unsafe invisible control characters, trimming to maxLen.
 * Preserves full Bengali Unicode characters, spaces, and standard newlines.
 */
export function sanitizePlainText(input: unknown, maxLen = 500): string {
  if (typeof input !== 'string') return '';
  return input.replace(CONTROL_CHARS_REGEX, '').trim().slice(0, maxLen);
}

/**
 * Validates that a URL is strictly http:, https:, or a safe relative path (starting with single '/').
 * Blocks javascript:, vbscript:, protocol-relative //evil.com, and data: URI injection.
 */
export function isSafeHttpUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.replace(CONTROL_CHARS_REGEX, '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (DANGEROUS_PROTOCOL_REGEX.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Validates image src strings: allows strict raster base64 data URLs (jpeg/png/webp)
 * or safe http(s) / same-origin relative paths. Blocks SVG data URLs (which can contain scripts).
 */
export function isSafeImageSrc(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:')) {
    return SAFE_IMAGE_DATA_URL_REGEX.test(trimmed);
  }
  return isSafeHttpUrl(trimmed);
}

/**
 * Returns a clean canonical same-origin URL without arbitrary query/hash parameters
 * to prevent query-string reflection into links or canonical tags.
 */
export function getSafeCanonicalUrl(): string {
  if (typeof window === 'undefined') return '/';
  try {
    const origin = window.location.origin;
    const pathname = window.location.pathname.replace(/\/{2,}/g, '/') || '/';
    const parsed = new URL(pathname, origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '/';
    return parsed.origin + parsed.pathname;
  } catch {
    return '/';
  }
}

/**
 * Safely parses JSON while dropping prototype-pollution keys (__proto__, constructor, prototype).
 */
export function safeJsonParse<T = unknown>(raw: string): T | null {
  try {
    return JSON.parse(raw, (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return undefined;
      }
      return value;
    }) as T;
  } catch {
    return null;
  }
}
