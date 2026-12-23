'use client';

import dynamic from 'next/dynamic';
import SkeletonPage from '../../../components/shared/SkeletonPage';

const WhatsAppInner = dynamic(() => import('./page.client'), {
  ssr: false,
  loading: () => <SkeletonPage />,
});

export default function WhatsAppPage() {
  return <WhatsAppInner />;
}
