'use client';

import React, { useEffect, useState } from 'react';

export default function LoadingScreen({ label = 'Loading your workspace…' }) {
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setWaking(true), 3500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="neu-loader-screen" role="status" aria-live="polite">
      <div className="neu-loader-card">
        <div className="neu-simple-spinner" aria-hidden="true" />
        {label ? <p className="neu-loader-label">{label}</p> : null}
        {waking && (
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--neu-muted)', textAlign: 'center' }}>
            Waking up server… first load can take up to 50s
          </p>
        )}
      </div>
    </div>
  );
}
