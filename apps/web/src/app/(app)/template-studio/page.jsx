'use client';

import dynamic from 'next/dynamic';
import SkeletonPage from '../../../components/shared/SkeletonPage';

const TemplateStudioInner = dynamic(() => import('./page.client'), {
  ssr: false,
  loading: () => <SkeletonPage />,
});

export default function TemplateStudioPage() {
  return <TemplateStudioInner />;
}
