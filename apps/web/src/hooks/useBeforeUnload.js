'use client';

import { useEffect } from 'react';

/**
 * Prompts with the browser's native unload confirmation while `active` is true
 * (e.g. while an Excel or PDF upload is in flight).
 */
export function useBeforeUnload(active) {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return undefined;
    const handler = (e) => {
      e.preventDefault();
      e.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [active]);
}
