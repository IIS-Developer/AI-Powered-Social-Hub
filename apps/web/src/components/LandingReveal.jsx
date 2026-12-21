'use client';

import React, { useEffect, useRef } from 'react';

/**
 * Lightweight scroll-reveal wrapper for the landing page.
 * Adds .lp-inview once the element enters the viewport; CSS handles the transition.
 * Respects prefers-reduced-motion via globals.css.
 */
export default function LandingReveal({ children, delay = 0, className = '', style }) {
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      el?.classList.add('lp-inview');
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('lp-inview');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -32px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`lp-reveal${className ? ` ${className}` : ''}`}
      style={{ '--lp-delay': `${delay}ms`, ...style }}
    >
      {children}
    </div>
  );
}
