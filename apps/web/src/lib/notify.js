'use client';

import { Button, notification } from 'antd';
import { resolveErrorInfo } from './errorMessages';

// Registered by NotificationBridge from App.useApp() so every notify.* call
// shares the themed, configured antd notification instance.
let notificationApi = null;
const openKeys = [];

export function setNotificationApi(instance) {
  notificationApi = instance;
}

function notify(type, title, description, options = {}) {
  const api = notificationApi || notification;
  const { action, duration, key, onClose, ...rest } = options;

  const notifyKey = key || `neu-notify-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  while (openKeys.length >= 3) {
    const oldest = openKeys.shift();
    api.destroy(oldest);
  }
  openKeys.push(notifyKey);

  const defaultDuration = type === 'success' || type === 'info' ? 4.5 : type === 'warning' ? 7 : 9;

  api.open({
    key: notifyKey,
    type,
    message: title,
    description,
    placement: 'topRight',
    duration: duration ?? defaultDuration,
    showProgress: true,
    pauseOnHover: true,
    className: 'neu-notify',
    style: {
      background: 'var(--neu-surface, #ffffff)',
      border: '1px solid var(--neu-border, rgba(15, 23, 42, 0.08))',
      borderRadius: 'var(--neu-radius-md, 12px)',
      boxShadow: 'var(--neu-shadow-raised, 0 12px 32px rgba(15, 23, 42, 0.12))',
    },
    styles: {
      content: { color: 'var(--neu-text, #1e2235)' },
    },
    actions: action ? (
      <Button
        type="primary"
        size="small"
        onClick={() => {
          api.destroy(notifyKey);
          action.onClick?.();
        }}
      >
        {action.label}
      </Button>
    ) : undefined,
    onClose: () => {
      const idx = openKeys.indexOf(notifyKey);
      if (idx >= 0) openKeys.splice(idx, 1);
      onClose?.();
    },
    ...rest,
  });
}

function describeArg(arg) {
  if (arg == null) return '';
  if (typeof arg === 'string') return arg;
  if (typeof arg === 'number') return String(arg);
  if (arg instanceof Error) return arg.message;
  if (typeof arg === 'object') {
    if (typeof arg.message === 'string' && arg.message) return arg.message;
    try {
      return JSON.stringify(arg);
    } catch {
      return String(arg);
    }
  }
  return String(arg);
}

export function notifySuccess(title, description, options) {
  notify('success', title, describeArg(description), options);
}

export function notifyWarning(title, description, options) {
  notify('warning', title, describeArg(description), options);
}

export function notifyError(title, description, options) {
  notify('error', title, describeArg(description), { duration: 9, ...options });
}

export function notifyInfo(title, description, options) {
  notify('info', title, describeArg(description), options);
}

/**
 * Displays a safe, user-friendly notification for any API or network error.
 * Attaches a "Connect WhatsApp" action button when WHATSAPP_NOT_CONNECTED
 * (or session-logged-out/needs-reconnect) is returned and onConnectWhatsApp is provided.
 */
export function notifyApiError(err, { onConnectWhatsApp, ...options } = {}) {
  if ((err instanceof ReferenceError || err instanceof TypeError || err instanceof SyntaxError) && !err?.status && !err?.code) {
    console.error('[notifyApiError:UnexpectedClientError]', err);
  }
  const info = resolveErrorInfo(err);
  const action =
    info.actionType === 'CONNECT_WHATSAPP' && typeof onConnectWhatsApp === 'function'
      ? {
          label: info.recoveryLabel || 'Connect WhatsApp',
          onClick: onConnectWhatsApp,
        }
      : options.action;

  notify('error', info.title, info.message, {
    duration: 9,
    ...options,
    ...(action ? { action } : {}),
  });
  return info;
}

/**
 * Maps backend VALIDATION_ERROR details ([{ path, message }]) onto an Ant Design Form instance.
 * Returns true if field errors were applied.
 */
export function applyFieldErrors(form, err) {
  if (!form || err?.code !== 'VALIDATION_ERROR' || !Array.isArray(err?.details) || err.details.length === 0) {
    return false;
  }
  const fields = err.details
    .filter((d) => d?.path)
    .map((d) => ({
      name: String(d.path).split('.'),
      errors: [String(d.message || 'Invalid value')],
    }));
  if (fields.length === 0) return false;
  form.setFields(fields);
  return true;
}
