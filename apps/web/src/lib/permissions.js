import { PERMISSIONS } from '@social-hub/shared';
import { NAVIGATION_REGISTRY } from './navigation';

export const MODULE_LABELS = {
  dashboard: 'Dashboard',
  users: 'Team & Users',
  dynamic_fields: 'Custom Fields',
  contacts: 'Contacts & Groups',
  whatsapp: 'WhatsApp Accounts',
  campaigns: 'Campaigns',
  pdf_templates: 'PDF Templates',
  pdf_generation: 'PDF Generation',
  pdf_delivery: 'PDF Delivery',
  reports: 'Reports & Logs',
};

export const ACTION_LABELS = {
  view: 'View',
  add: 'Add / Create',
  edit: 'Edit / Update',
  delete: 'Delete / Deactivate',
  import: 'Import Excel / CSV',
  export: 'Export Data',
  send: 'Send / Deliver',
};

export const PERMISSION_GROUPS = Object.values(PERMISSIONS).reduce((acc, code) => {
  const [mod, action] = String(code).split(':');
  const existing = acc.find((g) => g.module === mod);
  const item = { code, label: `${ACTION_LABELS[action] || action}` };
  if (existing) {
    existing.items.push(item);
  } else {
    acc.push({ module: mod, title: MODULE_LABELS[mod] || mod, items: [item] });
  }
  return acc;
}, []);

/**
 * Role-free permission model:
 *  - super_admin / client_admin -> everything
 *  - client_staff -> only codes present in user.permissions (explicit allows)
 */
export function hasPermission(user, code) {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  const perms = user.permissions || [];
  return perms.includes('*') || perms.includes(code);
}

export function hasAnyPermission(user, codes = []) {
  return codes.some((c) => hasPermission(user, c));
}

export function hasModule(user, moduleKey) {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  const mods = user.enabledModules || [];
  return mods.includes('*') || mods.includes(moduleKey);
}

export function isSidebarItemEnabled(user, sidebarKey) {
  if (!user || !sidebarKey) return true;
  if (user.role === 'super_admin') return true;
  return user.sidebarConfig?.[sidebarKey] !== false;
}

/**
 * Route -> access requirement. `perms` = any-of permission codes,
 * `module` = tenant module that must be enabled.
 */
export const ROUTE_ACCESS = NAVIGATION_REGISTRY.reduce((acc, item) => {
  if (item.perms || item.module || item.moduleAny || item.sidebarKey) {
    acc[item.path] = {
      ...(item.module ? { module: item.module } : {}),
      ...(item.moduleAny ? { moduleAny: item.moduleAny } : {}),
      ...(item.perms ? { perms: item.perms } : {}),
      ...(item.sidebarKey ? { sidebarKey: item.sidebarKey } : {}),
    };
  }
  return acc;
}, {});

export function canAccessRoute(user, pathname) {
  if (pathname === '/users' && user?.role === 'client_staff') return false;
  const req = ROUTE_ACCESS[pathname];
  if (!req) return true;
  if (req.sidebarKey && !isSidebarItemEnabled(user, req.sidebarKey)) return false;
  const moduleOk = req.module
    ? hasModule(user, req.module)
    : req.moduleAny
      ? req.moduleAny.some((m) => hasModule(user, m))
      : true;
  return moduleOk && hasAnyPermission(user, req.perms || []);
}

/** Sidebar nav definition — derived from NAVIGATION_REGISTRY (single source of truth). */
export const NAV_ITEMS = NAVIGATION_REGISTRY.filter((item) => !item.hiddenFromMainNav && item.group !== 'platform');

export function canAccessNavItem(user, item) {
  if (item.key === '/users' && user?.role === 'client_staff') return false;
  if (item.sidebarKey && !isSidebarItemEnabled(user, item.sidebarKey)) return false;
  const moduleOk = item.module
    ? hasModule(user, item.module)
    : item.moduleAny
      ? item.moduleAny.some((m) => hasModule(user, m))
      : true;
  return moduleOk && hasAnyPermission(user, item.perms || []);
}

export const ROLE_LABELS = {
  super_admin: 'Super Admin',
  client_admin: 'Client Admin',
  client_staff: 'Client Staff',
};

/** antd Select options for tenant (non-super-admin) roles. */
export const CLIENT_ROLE_OPTIONS = [
  { label: ROLE_LABELS.client_admin, value: 'client_admin' },
  { label: ROLE_LABELS.client_staff, value: 'client_staff' },
];

export function getDefaultLandingRoute(user) {
  if (!user) return '/dashboard';
  if (user.role === 'super_admin' || canAccessRoute(user, '/dashboard')) {
    return '/dashboard';
  }
  const firstAllowed = NAV_ITEMS.find((item) => item.key !== '/dashboard' && canAccessNavItem(user, item));
  return firstAllowed ? firstAllowed.key : '/dashboard';
}
