export const MODULE_KEYS = Object.freeze({
  DASHBOARD: 'dashboard',
  USERS: 'users',
  DYNAMIC_FIELDS: 'dynamic_fields',
  CONTACTS: 'contacts',
  WHATSAPP: 'whatsapp',
  CAMPAIGNS: 'campaigns',
  PDF_TEMPLATES: 'pdf_templates',
  PDF_GENERATION: 'pdf_generation',
  PDF_DELIVERY: 'pdf_delivery',
  REPORTS: 'reports',
  WHATS_NEW: 'whats_new',
});

export const PLATFORM_MODULES = Object.freeze([
  { key: MODULE_KEYS.DASHBOARD, label: 'Dashboard', phase: 2, tag: 'MVP' },
  { key: MODULE_KEYS.USERS, label: 'Users & Permissions', phase: 4, tag: 'MVP' },
  { key: MODULE_KEYS.DYNAMIC_FIELDS, label: 'Dynamic Field Builder', phase: 3, tag: 'MVP' },
  { key: MODULE_KEYS.CONTACTS, label: 'Contacts & Excel Import', phase: 4, tag: 'MVP' },
  { key: MODULE_KEYS.WHATSAPP, label: 'WhatsApp Accounts', phase: 5, tag: 'MVP' },
  { key: MODULE_KEYS.CAMPAIGNS, label: 'Templates & Campaigns', phase: 5, tag: 'MVP' },
  { key: MODULE_KEYS.PDF_TEMPLATES, label: 'PDF Template Studio', phase: 6, tag: 'MVP' },
  { key: MODULE_KEYS.PDF_GENERATION, label: 'Personalized PDF Generation', phase: 7, tag: 'MVP' },
  { key: MODULE_KEYS.PDF_DELIVERY, label: 'WhatsApp PDF Delivery', phase: 7, tag: 'MVP' },
  { key: MODULE_KEYS.REPORTS, label: 'Reports & Analytics', phase: 8, tag: 'MVP' },
  { key: MODULE_KEYS.WHATS_NEW, label: 'Versions & What\'s New', phase: 3, tag: 'MVP' },
]);
