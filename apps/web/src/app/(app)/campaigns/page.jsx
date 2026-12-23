'use client';

import dynamic from 'next/dynamic';
import SkeletonPage from '../../../components/shared/SkeletonPage';

const CampaignsInner = dynamic(() => import('./page.client'), {
  ssr: false,
  loading: () => <SkeletonPage />,
});

export default function CampaignsPage() {
  return <CampaignsInner />;
}
