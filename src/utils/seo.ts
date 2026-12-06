import { getSafeCanonicalUrl } from './security';

const BASE_TITLE = 'জনসেবা রেশন - ন্যায্য মূল্যে পণ্য বিতরণ ও স্মার্ট কার্ড';
const BASE_DESCRIPTION =
  'টিসিবি ও ন্যায্য মূল্যে পণ্য বিতরণ, এনআইডি ভিত্তিক ডিজিটাল স্মার্ট কার্ড, কিউআর কোড উপস্থিতি যাচাই ও স্বচ্ছ রেশন ব্যবস্থাপনা অ্যাপ।';

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string): void {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export type SeoViewContext = 'public' | 'admin' | 'sub_admin' | 'citizen';

/**
 * Synchronizes dynamic canonical URL, OpenGraph/Twitter URLs & image URLs,
 * document title, and robots directive for optimal Google Search indexing.
 * Public landing stays indexable (`index, follow`); authenticated private portals use `noindex`.
 */
export function syncDynamicSeoMeta(view: SeoViewContext, customBrandName?: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const canonicalUrl = getSafeCanonicalUrl();
  const origin = window.location.origin;
  const absoluteShareImage = `${origin}/pwa-512x512.png`;
  const brand = (customBrandName || '').trim();

  upsertCanonical(canonicalUrl);
  upsertMeta('property', 'og:url', canonicalUrl);
  upsertMeta('property', 'og:image', absoluteShareImage);
  upsertMeta('name', 'twitter:image', absoluteShareImage);

  if (view === 'public') {
    document.title = brand && brand !== 'জনসেবা ন্যায্যমূল্য কেন্দ্র'
      ? `${brand} - ${BASE_TITLE}`
      : BASE_TITLE;
    upsertMeta(
      'name',
      'robots',
      'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'
    );
    upsertMeta('name', 'description', BASE_DESCRIPTION);
    upsertMeta('property', 'og:title', document.title);
    upsertMeta('property', 'og:description', BASE_DESCRIPTION);
    upsertMeta('name', 'twitter:title', document.title);
    upsertMeta('name', 'twitter:description', BASE_DESCRIPTION);
  } else if (view === 'admin') {
    document.title = `অ্যাডমিন প্যানেল | জনসেবা রেশন`;
    upsertMeta('name', 'robots', 'noindex, nofollow, noarchive');
  } else if (view === 'sub_admin') {
    document.title = `সাব-অ্যাডমিন প্যানেল | জনসেবা রেশন`;
    upsertMeta('name', 'robots', 'noindex, nofollow, noarchive');
  } else {
    document.title = `নাগরিক পোর্টাল ও স্মার্ট কার্ড | জনসেবা রেশন`;
    upsertMeta('name', 'robots', 'noindex, nofollow, noarchive');
  }
}
