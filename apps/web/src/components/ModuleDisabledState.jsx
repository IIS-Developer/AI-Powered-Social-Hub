'use client';

import React from 'react';
import Link from 'next/link';
import { LockOutlined } from '@ant-design/icons';
import { useAuth } from '../context/AuthContext';

export function useIsModuleEnabled(moduleKey) {
  const { user } = useAuth();
  if (!user || user.role === 'super_admin') return true;
  const mods = user.enabledModules || [];
  return mods.includes('*') || mods.includes(moduleKey);
}

export default function ModuleDisabledState({ featureName = 'This feature' }) {
  return (
    <div className="neu-empty-state">
      <span className="chip chip--peach" aria-hidden="true" style={{ marginBottom: 14 }}>
        <LockOutlined />
      </span>
      <h2 style={{ margin: '0 0 8px 0', fontSize: 22, color: 'var(--neu-heading)' }}>
        {featureName} isn&apos;t enabled for your workspace
      </h2>
      <p style={{ margin: '0 0 20px 0', fontSize: 15, color: 'var(--neu-muted)' }}>
        Contact your workspace administrator or platform support to enable this feature on your plan.
      </p>
      <Link href="/dashboard" className="button button--primary" style={{ textDecoration: 'none' }}>
        Back to Overview
      </Link>
    </div>
  );
}
