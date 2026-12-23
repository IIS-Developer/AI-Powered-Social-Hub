'use client';

import React from 'react';

export default function LoadingScreen({ label = 'Loading your workspace…' }) {
  return (
    <div className="neu-loader-screen" role="status" aria-live="polite">
      <div className="neu-loader-card">
        <div className="neu-simple-spinner" aria-hidden="true" />
        {label ? <p className="neu-loader-label">{label}</p> : null}
      </div>
    </div>
  );
}
