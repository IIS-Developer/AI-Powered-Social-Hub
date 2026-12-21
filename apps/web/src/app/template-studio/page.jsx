'use client';

import dynamic from 'next/dynamic';

const TemplateStudioInner = dynamic(() => import('./page.client'), {
  ssr: false,
  loading: () => null,
});

export default function TemplateStudioPage() {
  return <TemplateStudioInner />;
}