'use client';

import { useEffect } from 'react';

/**
 * Hides the server-rendered #sh-boot-loader once React has mounted.
 * The loader is plain HTML/CSS in layout.jsx so it paints before any JS
 * bundle (dev or prod) finishes loading.
 *
 * NOTE: we hide (display:none) instead of remove() — the node is part of
 * React's rendered tree, and deleting it makes later reconciliations crash
 * with "insertBefore ... not a child of this node".
 */
export default function BootLoader() {
  useEffect(() => {
    const el = document.getElementById('sh-boot-loader');
    if (el) el.style.display = 'none';
  }, []);
  return null;
}
