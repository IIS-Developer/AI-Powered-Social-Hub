'use client';

import dynamic from 'next/dynamic';
import LoadingScreen from '../../components/LoadingScreen';

const CampaignsInner = dynamic(() => import('./page.client'), {
  ssr: false,
  loading: () => <LoadingScreen label="Loading Campaigns…" />,
});

export default function CampaignsPage() {
  return <CampaignsInner />;
}
