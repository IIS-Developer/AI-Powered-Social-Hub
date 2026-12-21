'use client';

import dynamic from 'next/dynamic';

const WhatsAppInner = dynamic(() => import('./page.client'), {
  ssr: false,
  loading: () => null,
});

export default function WhatsAppPage() {
  return <WhatsAppInner />;
}