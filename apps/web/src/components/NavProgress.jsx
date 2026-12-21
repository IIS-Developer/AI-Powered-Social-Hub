'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

/**
 * Slim top progress bar that animates on every client-side route change.
 * Purely cosmetic — transform/opacity only, no layout cost.
 */
export default function NavProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [visible, setVisible] = useState(false);
  const timerRef = useRef(null);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setVisible(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    // Complete shortly after navigation settles (pages are mostly client-rendered)
    timerRef.current = setTimeout(() => setVisible(false), 450);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [pathname, searchParams]);

  return (
    <div
      className={`nav-progress${visible ? ' nav-progress--active' : ''}`}
      aria-hidden="true"
    >
      <div className="nav-progress__bar" />
    </div>
  );
}
