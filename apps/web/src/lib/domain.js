import { useEffect, useState } from 'react';

const RESERVED_SUBDOMAINS = new Set([
  'www',
  'admin',
  'api',
  'app',
  'login',
  'super-admin',
  'shop',
  'dashboard',
  'static',
  'assets',
  'mail',
  'localhost',
]);

/**
 * Extract the tenant shop slug from the current browser hostname
 * (e.g. `wedding-demo.localhost` -> `'wedding-demo'`), or null on root domain.
 */
export function getCurrentShopSlug() {
  if (typeof window === 'undefined') return null;
  const host = String(window.location.hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1') return null;

  if (host.endsWith('.localhost')) {
    const sub = host.slice(0, -'.localhost'.length);
    return sub && !sub.includes('.') && !RESERVED_SUBDOMAINS.has(sub) ? sub : null;
  }

  const baseDomain = String(process.env.NEXT_PUBLIC_BASE_DOMAIN || '').trim().toLowerCase();
  if (baseDomain && host.endsWith(`.${baseDomain}`)) {
    const sub = host.slice(0, -(baseDomain.length + 1));
    return sub && !sub.includes('.') && !RESERVED_SUBDOMAINS.has(sub) ? sub : null;
  }

  return null;
}

/**
 * Resolve the root platform URL (stripping any tenant subdomain) so
 * "Landing" and "Back to main site" links leave `<slug>.localhost:3000`.
 */
export function getRootPlatformUrl(targetPath = '/') {
  const normalizedPath = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  if (typeof window === 'undefined') return normalizedPath;

  const { protocol, hostname, port } = window.location;
  const host = String(hostname || '').toLowerCase();
  if (host.endsWith('.localhost')) {
    const portSuffix = port ? `:${port}` : '';
    return `${protocol}//localhost${portSuffix}${normalizedPath}`;
  }

  const baseDomain = String(process.env.NEXT_PUBLIC_BASE_DOMAIN || '').trim();
  if (baseDomain && host !== baseDomain.toLowerCase()) {
    return `https://${baseDomain}${normalizedPath}`;
  }

  return normalizedPath;
}

/**
 * Hydration-safe wrapper around getRootPlatformUrl.
 * Returns the plain path during SSR and the first client render (identical
 * markup), then upgrades to the absolute root-domain URL after mount.
 */
export function useRootPlatformUrl(targetPath = '/') {
  const normalizedPath = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  const [url, setUrl] = useState(normalizedPath);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setUrl(getRootPlatformUrl(normalizedPath));
    });
    return () => {
      active = false;
    };
  }, [normalizedPath]);
  return url;
}
