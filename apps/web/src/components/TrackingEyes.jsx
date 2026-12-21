'use client';

import React, { useEffect, useRef } from 'react';

const SIZES = {
  sm: { shell: 108, eye: 38, iris: 18, pupil: 10, maxOffset: 8, gap: 10, pad: '14px 18px' },
  md: { shell: 146, eye: 52, iris: 24, pupil: 13, maxOffset: 12, gap: 14, pad: '18px 24px' },
  lg: { shell: 184, eye: 66, iris: 30, pupil: 16, maxOffset: 15, gap: 18, pad: '22px 30px' },
};

export default function TrackingEyes({ size = 'md', label = '' }) {
  const cfg = SIZES[size] || SIZES.md;

  const leftEyeRef = useRef(null);
  const rightEyeRef = useRef(null);
  const leftIrisRef = useRef(null);
  const rightIrisRef = useRef(null);

  // Refs prevent React re-renders during cursor tracking
  const targetRef = useRef({ x: 0, y: 0, hasPointer: false });
  const currentRef = useRef({ lx: 0, ly: 0, rx: 0, ry: 0 });

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const handlePointerMove = (e) => {
      targetRef.current.x = e.clientX;
      targetRef.current.y = e.clientY;
      targetRef.current.hasPointer = true;
    };

    const handlePointerLeave = () => {
      targetRef.current.hasPointer = false;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', handlePointerLeave);

    let rafId;
    const ease = prefersReducedMotion ? 1 : 0.14;

    const computeOffset = (eyeEl) => {
      if (!eyeEl || !targetRef.current.hasPointer) return { x: 0, y: 0 };
      const rect = eyeEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = targetRef.current.x - cx;
      const dy = targetRef.current.y - cy;
      const angle = Math.atan2(dy, dx);
      const dist = Math.min(Math.hypot(dx, dy) * 0.16, cfg.maxOffset);
      return {
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist,
      };
    };

    const animate = () => {
      const leftTarget = computeOffset(leftEyeRef.current);
      const rightTarget = computeOffset(rightEyeRef.current);

      const c = currentRef.current;
      c.lx += (leftTarget.x - c.lx) * ease;
      c.ly += (leftTarget.y - c.ly) * ease;
      c.rx += (rightTarget.x - c.rx) * ease;
      c.ry += (rightTarget.y - c.ry) * ease;

      if (leftIrisRef.current) {
        leftIrisRef.current.style.transform = `translate3d(${c.lx.toFixed(2)}px, ${c.ly.toFixed(2)}px, 0)`;
      }
      if (rightIrisRef.current) {
        rightIrisRef.current.style.transform = `translate3d(${c.rx.toFixed(2)}px, ${c.ry.toFixed(2)}px, 0)`;
      }

      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      document.documentElement.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, [cfg.maxOffset]);

  const shellStyle = {
    display: 'inline-flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 12,
    padding: cfg.pad,
    borderRadius: 24,
    background: 'var(--neu-base, #e8ecf4)',
    boxShadow:
      'var(--neu-shadow-raised, 8px 8px 18px rgba(163, 177, 198, 0.55), -8px -8px 18px rgba(255, 255, 255, 0.9))',
  };

  const eyeWellStyle = {
    width: cfg.eye,
    height: cfg.eye,
    borderRadius: '50%',
    background: 'var(--neu-base, #e8ecf4)',
    boxShadow:
      'var(--neu-shadow-inset, inset 4px 4px 9px rgba(163, 177, 198, 0.65), inset -4px -4px 9px rgba(255, 255, 255, 0.95))',
    display: 'grid',
    placeItems: 'center',
    position: 'relative',
    overflow: 'hidden',
  };

  const irisStyle = {
    width: cfg.iris,
    height: cfg.iris,
    borderRadius: '50%',
    background: 'var(--neu-base, #e8ecf4)',
    boxShadow:
      '-3px -3px 8px rgba(255, 255, 255, 0.85), 4px 4px 10px rgba(163, 177, 198, 0.55), 0 0 0 3px rgba(123, 104, 238, 0.12)',
    display: 'grid',
    placeItems: 'center',
    willChange: 'transform',
  };

  const pupilStyle = {
    width: cfg.pupil,
    height: cfg.pupil,
    borderRadius: '50%',
    background: 'linear-gradient(145deg, var(--neu-accent, #7B68EE) 0%, var(--neu-accent-end, #9370DB) 100%)',
    position: 'relative',
    boxShadow:
      '0 3px 8px rgba(123, 104, 238, 0.35), inset -1px -1px 4px rgba(63, 63, 70, 0.3), inset 1px 1px 4px rgba(255, 255, 255, 0.4)',
  };

  const glintStyle = {
    width: Math.max(3, Math.round(cfg.pupil * 0.32)),
    height: Math.max(3, Math.round(cfg.pupil * 0.32)),
    borderRadius: '50%',
    background: 'rgba(255, 255, 255, 0.9)',
    position: 'absolute',
    top: '18%',
    left: '20%',
  };

  return (
    <div style={shellStyle} role="status" aria-live="polite">
      <div style={{ display: 'flex', alignItems: 'center', gap: cfg.gap }} aria-hidden="true">
        <div ref={leftEyeRef} style={eyeWellStyle}>
          <div ref={leftIrisRef} style={irisStyle}>
            <div style={pupilStyle}>
              <span style={glintStyle} />
            </div>
          </div>
        </div>
        <div ref={rightEyeRef} style={eyeWellStyle}>
          <div ref={rightIrisRef} style={irisStyle}>
            <div style={pupilStyle}>
              <span style={glintStyle} />
            </div>
          </div>
        </div>
      </div>
      {label ? (
        <span
          style={{
            fontSize: 13,
            fontWeight: 500,
            color: 'var(--neu-muted, #6b7280)',
            letterSpacing: '0.01em',
          }}
        >
          {label}
        </span>
      ) : null}
    </div>
  );
}