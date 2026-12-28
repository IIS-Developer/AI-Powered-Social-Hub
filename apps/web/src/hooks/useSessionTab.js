'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Persists an active tab key in sessionStorage per user so refreshing
 * keeps the user on the same tab without ESLint set-state-in-effect warnings.
 */
export function useSessionTab(storagePrefix, defaultTab, userId) {
  const [activeTab, setActiveTabState] = useState(defaultTab);

  useEffect(() => {
    if (!userId || typeof window === 'undefined') return;
    try {
      const saved = window.sessionStorage.getItem(`${storagePrefix}_${userId}`);
      if (saved) queueMicrotask(() => setActiveTabState(saved));
    } catch {
      // ignore storage error
    }
  }, [storagePrefix, userId]);

  const setActiveTab = useCallback(
    (tab) => {
      setActiveTabState(tab);
      if (userId && typeof window !== 'undefined') {
        try {
          window.sessionStorage.setItem(`${storagePrefix}_${userId}`, tab);
        } catch {
          // ignore storage error
        }
      }
    },
    [storagePrefix, userId]
  );

  return [activeTab, setActiveTab];
}
