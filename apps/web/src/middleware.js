import { NextResponse } from 'next/server';
export const runtime = 'nodejs';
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

function extractShopSlug(hostHeader) {
  const host = String(hostHeader || '').split(':')[0].trim().toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1') return null;

  if (host.endsWith('.localhost')) {
    const sub = host.slice(0, -'.localhost'.length);
    if (sub && !sub.includes('.') && !RESERVED_SUBDOMAINS.has(sub)) {
      return sub;
    }
    return null;
  }

  const baseDomain = String(process.env.APP_BASE_DOMAIN || '').trim().toLowerCase();
  if (baseDomain && host.endsWith(`.${baseDomain}`)) {
    const sub = host.slice(0, -(baseDomain.length + 1));
    if (sub && !sub.includes('.') && !RESERVED_SUBDOMAINS.has(sub)) {
      return sub;
    }
  }
  return null;
}

export function middleware(request) {
  const { pathname } = request.nextUrl;
  const slug = extractShopSlug(request.headers.get('host'));

  if (slug && (pathname === '/' || pathname === '/login')) {
    const url = request.nextUrl.clone();
    url.pathname = `/shop/${slug}`;
    return NextResponse.rewrite(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/login'],
};
