'use client';

import { useCallback, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';

export async function computeFileTargetScope(name, size) {
  const raw = `${String(name || '')}:${Number(size || 0)}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const encoded = new TextEncoder().encode(raw);
      const digest = await window.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // fallback below
    }
  }
  return null;
}

export function useSendVerification() {
  const { user } = useAuth();
  const tokenCacheRef = useRef(new Map());
  const pendingResolverRef = useRef(null);
  const [modalState, setModalState] = useState({
    open: false,
    purpose: null,
    targetId: null,
    whatsappAccountId: null,
    targetScope: null,
    actionLabel: '',
  });

  const makeCacheKey = ({ purpose, targetId, whatsappAccountId, targetScope }) =>
    `${purpose}:${targetId ?? 'none'}:${whatsappAccountId ?? 'none'}:${targetScope ?? 'none'}`;

  const clearCachedToken = useCallback((params) => {
    tokenCacheRef.current.delete(makeCacheKey(params));
  }, []);

  const verifyBeforeSend = useCallback(
    (
      { purpose, targetId = null, whatsappAccountId, targetScope = null, actionLabel = '' },
      { forcePrompt = false } = {}
    ) => {
      if (!forcePrompt && !user?.requireSendVerification) {
        return Promise.resolve(null);
      }

      const key = makeCacheKey({ purpose, targetId, whatsappAccountId, targetScope });
      if (!forcePrompt) {
        const cached = tokenCacheRef.current.get(key);
        if (cached && cached.expiresAt > Date.now() + 5000) {
          return Promise.resolve(cached.token);
        }
      }

      return new Promise((resolve) => {
        pendingResolverRef.current = { resolve, key };
        setModalState({
          open: true,
          purpose,
          targetId,
          whatsappAccountId,
          targetScope,
          actionLabel,
        });
      });
    },
    [user?.requireSendVerification]
  );

  const handleSuccess = useCallback((token, expiresInSeconds = 120) => {
    const pending = pendingResolverRef.current;
    pendingResolverRef.current = null;
    setModalState((prev) => ({ ...prev, open: false }));
    if (pending) {
      tokenCacheRef.current.set(pending.key, {
        token,
        expiresAt: Date.now() + Number(expiresInSeconds || 120) * 1000,
      });
      pending.resolve(token);
    }
  }, []);

  const handleCancel = useCallback(() => {
    const pending = pendingResolverRef.current;
    pendingResolverRef.current = null;
    setModalState((prev) => ({ ...prev, open: false }));
    if (pending) {
      pending.resolve('cancelled');
    }
  }, []);

  const withSendVerification = useCallback(
    async (params, sendFn) => {
      const token = await verifyBeforeSend(params);
      if (token === 'cancelled') {
        return { cancelled: true, result: null };
      }

      try {
        const result = await sendFn(token);
        clearCachedToken(params);
        return { cancelled: false, result };
      } catch (err) {
        const isTokenErr =
          err?.status === 403 &&
          (err?.code === 'SEND_VERIFY_TOKEN_REQUIRED' || err?.code === 'SEND_VERIFY_TOKEN_INVALID');
        if (!isTokenErr) {
          throw err;
        }

        clearCachedToken(params);
        const freshToken = await verifyBeforeSend(params, { forcePrompt: true });
        if (freshToken === 'cancelled') {
          return { cancelled: true, result: null };
        }
        const retryResult = await sendFn(freshToken);
        clearCachedToken(params);
        return { cancelled: false, result: retryResult };
      }
    },
    [verifyBeforeSend, clearCachedToken]
  );

  return {
    verifyBeforeSend,
    withSendVerification,
    modalProps: {
      open: modalState.open,
      userEmail: user?.email || '',
      actionLabel: modalState.actionLabel,
      purpose: modalState.purpose,
      targetId: modalState.targetId,
      whatsappAccountId: modalState.whatsappAccountId,
      targetScope: modalState.targetScope,
      onSuccess: handleSuccess,
      onCancel: handleCancel,
    },
  };
}
