'use client';

import React, { useEffect, useMemo } from 'react';

function makeLocalRefId() {
  return Math.random().toString(36).slice(2, 10);
}

export default function GlobalError({ error }) {
  const refId = useMemo(() => error?.digest || makeLocalRefId(), [error?.digest]);

  useEffect(() => {
    console.error('[GlobalError]', { refId, name: error?.name || 'Error' });
  }, [error, refId]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#E8E8E8',
          color: '#27272A',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          padding: 24,
        }}
      >
        <div
          style={{
            maxWidth: 460,
            width: '100%',
            background: '#EFEFEF',
            borderRadius: 20,
            padding: 28,
            boxShadow: '8px 8px 18px #CACACA, -8px -8px 18px #FFFFFF',
            textAlign: 'center',
          }}
        >
          <h1 style={{ margin: '0 0 10px', fontSize: 22 }}>The app hit an unexpected problem.</h1>
          <p style={{ margin: '0 0 18px', fontSize: 14, color: '#52525B' }}>Ref: {refId}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: '10px 20px',
              borderRadius: 12,
              border: 'none',
              background: '#7B68EE',
              color: '#FFFFFF',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
