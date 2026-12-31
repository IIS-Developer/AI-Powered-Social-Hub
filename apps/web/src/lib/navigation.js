/**
 * Single source of truth for application navigation, route metadata,
 * document titles, breadcrumbs, and access requirements.
 * Sidebar, TopBar, document.title, and route guards all read from here.
 */

export const NAV_GROUPS = [
  { key: 'main', label: null },
  { key: 'platform', label: 'Platform' },
  { key: 'audience', label: 'Audience' },
  { key: 'campaigns', label: 'Campaigns & PDFs' },
];

export const NAVIGATION_REGISTRY = [
  {
    key: '/dashboard',
    path: '/dashboard',
    sidebarKey: 'dashboard',
    label: 'Overview',
    description: 'Workspace health, key metrics, and quick navigation.',
    group: 'main',
    perms: ['dashboard:view'],
    roles: ['super_admin', 'client_admin', 'client_staff'],
  },
  {
    key: '/super-admin',
    path: '/super-admin',
    label: 'Clients & Releases',
    description: 'Manage tenant workspaces, quotas, modules, release notes, and data backups.',
    group: 'platform',
    roles: ['super_admin'],
  },
  {
    key: '/contacts',
    path: '/contacts',
    sidebarKey: 'contacts',
    label: 'Contacts & Groups',
    description: 'Manage audience contacts, smart Excel imports, and recipient groups.',
    group: 'audience',
    module: 'contacts',
    perms: ['contacts:view'],
    roles: ['super_admin', 'client_admin', 'client_staff'],
  },
  {
    key: '/users',
    path: '/users',
    sidebarKey: 'users',
    label: 'Team & Permissions',
    description: 'Invite team members, assign roles, and configure module permissions.',
    group: 'audience',
    module: 'users',
    perms: ['users:view'],
    roles: ['super_admin', 'client_admin'],
  },
  {
    key: '/dynamic-fields',
    path: '/dynamic-fields',
    sidebarKey: 'dynamic_fields',
    label: 'Custom Fields',
    description: 'Define custom contact attributes used in forms, Excel imports, and PDFs.',
    group: 'audience',
    module: 'dynamic_fields',
    perms: ['dynamic_fields:view'],
    roles: ['super_admin', 'client_admin', 'client_staff'],
  },
  {
    key: '/whatsapp',
    path: '/whatsapp',
    sidebarKey: 'whatsapp',
    label: 'WhatsApp',
    description: 'Link sender phones, monitor session status, and review sent message history.',
    group: 'campaigns',
    module: 'whatsapp',
    perms: ['whatsapp:view'],
    roles: ['super_admin', 'client_admin', 'client_staff'],
  },
  {
    key: '/campaigns',
    path: '/campaigns',
    sidebarKey: 'campaigns',
    label: 'Message Campaigns',
    description: 'Create bulk WhatsApp campaigns, upload Excel lists, and track delivery.',
    group: 'campaigns',
    module: 'campaigns',
    perms: ['campaigns:view'],
    roles: ['super_admin', 'client_admin', 'client_staff'],
  },
  {
    key: '/template-studio',
    path: '/template-studio',
    sidebarKey: 'template_studio',
    label: 'Template Studio',
    description: 'Place dynamic fields on PDF templates, generate batches, and deliver via WhatsApp.',
    group: 'campaigns',
    moduleAny: ['pdf_templates', 'pdf_generation'],
    perms: ['pdf_templates:view', 'pdf_generation:view'],
    roles: ['super_admin', 'client_admin', 'client_staff'],
  },
  {
    key: '/reports',
    path: '/reports',
    sidebarKey: 'reports',
    label: 'Reports',
    description: 'Inspect delivery logs, campaign metrics, audit trails, and platform error logs.',
    group: 'campaigns',
    module: 'reports',
    perms: ['reports:view'],
    roles: ['super_admin', 'client_admin', 'client_staff'],
  },
  {
    key: '/settings',
    path: '/settings',
    sidebarKey: 'settings',
    label: 'Settings',
    description: 'Manage reusable message templates and landing page content.',
    group: 'campaigns',
    perms: ['campaigns:view', 'campaigns:add', 'campaigns:edit'],
    roles: ['super_admin', 'client_admin', 'client_staff'],
  },
  {
    key: '/database-design',
    path: '/database-design',
    label: 'DB Schema',
    description: 'Inspect live PostgreSQL tables, indexes, and tenant isolation schema.',
    group: 'platform',
    roles: ['super_admin'],
    hiddenFromMainNav: true,
  },
  {
    key: '/dev/components',
    path: '/dev/components',
    label: 'UI Components',
    description: 'Dev-only gallery of shared UI primitives and variants.',
    group: 'platform',
    roles: ['super_admin'],
    hiddenFromMainNav: true,
  },
  {
    key: '/dev/error-lab',
    path: '/dev/error-lab',
    label: 'Error Lab',
    description: 'Dev-only error boundary and API error simulation.',
    group: 'platform',
    roles: ['super_admin'],
    hiddenFromMainNav: true,
  },
];

export function getNavItemByPath(pathname) {
  const clean = pathname === '/' ? '/dashboard' : String(pathname || '');
  return (
    NAVIGATION_REGISTRY.find((item) => item.path === clean) ||
    NAVIGATION_REGISTRY.find((item) => clean.startsWith(`${item.path}/`)) ||
    null
  );
}

export function getPageTitle(pathname) {
  const item = getNavItemByPath(pathname);
  return item ? item.label : 'Social Hub';
}

export function getPageDocumentTitle(pathname) {
  const item = getNavItemByPath(pathname);
  return item ? `${item.label} | Social Hub` : 'AI Powered Social Hub';
}
