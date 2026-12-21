'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Counts down Retry-After seconds from an API error (e.g. 429 or 503).
 * Cleans up its interval on unmount.
 */
export function useRetryAfterCountdown() {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const startCountdown = useCallback((seconds) => {
    const n = Math.max(0, Math.ceil(Number(seconds) || 0));
    if (n > 0) setSecondsLeft(n);
  }, []);

  const triggerFromError = useCallback(
    (err) => {
      if (err?.retryAfterSeconds) {
        startCountdown(err.retryAfterSeconds);
      }
    },
    [startCountdown]
  );

  return {
    secondsLeft,
    isCoolingDown: secondsLeft > 0,
    cooldownLabel: secondsLeft > 0 ? `Try again in ${secondsLeft}s` : null,
    startCountdown,
    triggerFromError,
  };
}
