export const PERMISSIONS = Object.freeze({
  DASHBOARD_VIEW: 'dashboard:view',
  USERS_VIEW: 'users:view',
  USERS_ADD: 'users:add',
  USERS_EDIT: 'users:edit',
  USERS_DELETE: 'users:delete',
  DYNAMIC_FIELDS_VIEW: 'dynamic_fields:view',
  DYNAMIC_FIELDS_ADD: 'dynamic_fields:add',
  DYNAMIC_FIELDS_EDIT: 'dynamic_fields:edit',
  CONTACTS_VIEW: 'contacts:view',
  CONTACTS_ADD: 'contacts:add',
  CONTACTS_EDIT: 'contacts:edit',
  CONTACTS_DELETE: 'contacts:delete',
  CONTACTS_IMPORT: 'contacts:import',
  CONTACTS_EXPORT: 'contacts:export',
  WHATSAPP_VIEW: 'whatsapp:view',
  WHATSAPP_ADD: 'whatsapp:add',
  WHATSAPP_EDIT: 'whatsapp:edit',
  CAMPAIGNS_VIEW: 'campaigns:view',
  CAMPAIGNS_ADD: 'campaigns:add',
  CAMPAIGNS_EDIT: 'campaigns:edit',
  CAMPAIGNS_SEND: 'campaigns:send',
  PDF_TEMPLATES_VIEW: 'pdf_templates:view',
  PDF_TEMPLATES_ADD: 'pdf_templates:add',
  PDF_TEMPLATES_EDIT: 'pdf_templates:edit',
  PDF_TEMPLATES_DELETE: 'pdf_templates:delete',
  PDF_GENERATION_VIEW: 'pdf_generation:view',
  PDF_GENERATION_ADD: 'pdf_generation:add',
  PDF_GENERATION_EXPORT: 'pdf_generation:export',
  PDF_DELIVERY_VIEW: 'pdf_delivery:view',
  PDF_DELIVERY_SEND: 'pdf_delivery:send',
  REPORTS_VIEW: 'reports:view',
});

/**
 * Canonical 4-column CRUD matrix (View | Add | Edit | Delete) matching sidebar order.
 * Each column maps cleanly to one or more underlying DB permission codes so
 * legacy schemas and RBAC checks stay 100% backward compatible.
 */
export const STAFF_PERMISSION_MATRIX = Object.freeze([
  {
    key: 'dashboard',
    label: 'Overview',
    desc: 'View workspace stats & activity',
    modules: ['dashboard'],
    bundles: {
      view: [PERMISSIONS.DASHBOARD_VIEW],
    },
  },
  {
    key: 'contacts',
    label: 'Contacts & Groups',
    desc: 'View/export lists; add & import Excel/CSV',
    modules: ['contacts'],
    bundles: {
      view: [PERMISSIONS.CONTACTS_VIEW, PERMISSIONS.CONTACTS_EXPORT],
      add: [PERMISSIONS.CONTACTS_ADD, PERMISSIONS.CONTACTS_IMPORT],
      edit: [PERMISSIONS.CONTACTS_EDIT],
      delete: [PERMISSIONS.CONTACTS_DELETE],
    },
  },
  {
    key: 'dynamic_fields',
    label: 'Custom Fields',
    desc: 'Use active fields; add/edit fields (Admin-recommended)',
    modules: ['dynamic_fields'],
    bundles: {
      view: [PERMISSIONS.DYNAMIC_FIELDS_VIEW],
      add: [PERMISSIONS.DYNAMIC_FIELDS_ADD],
      edit: [PERMISSIONS.DYNAMIC_FIELDS_EDIT],
    },
  },
  {
    key: 'whatsapp',
    label: 'WhatsApp',
    desc: 'View assigned numbers, connect & scan QR (staff assignment is Admin-only)',
    modules: ['whatsapp'],
    bundles: {
      view: [PERMISSIONS.WHATSAPP_VIEW],
      add: [PERMISSIONS.WHATSAPP_ADD],
      edit: [PERMISSIONS.WHATSAPP_EDIT],
    },
  },
  {
    key: 'campaigns',
    label: 'Message Campaigns',
    desc: 'View logs; create & send bulk broadcasts (also covers Settings templates)',
    modules: ['campaigns'],
    bundles: {
      view: [PERMISSIONS.CAMPAIGNS_VIEW],
      add: [PERMISSIONS.CAMPAIGNS_ADD, PERMISSIONS.CAMPAIGNS_SEND],
      edit: [PERMISSIONS.CAMPAIGNS_EDIT],
    },
  },
  {
    key: 'template_studio',
    label: 'Template Studio',
    desc: 'View/download PDFs; upload, generate & send',
    modules: ['pdf_templates', 'pdf_generation', 'pdf_delivery'],
    bundles: {
      view: [
        PERMISSIONS.PDF_TEMPLATES_VIEW,
        PERMISSIONS.PDF_GENERATION_VIEW,
        PERMISSIONS.PDF_GENERATION_EXPORT,
        PERMISSIONS.PDF_DELIVERY_VIEW,
      ],
      add: [
        PERMISSIONS.PDF_TEMPLATES_ADD,
        PERMISSIONS.PDF_GENERATION_ADD,
        PERMISSIONS.PDF_DELIVERY_SEND,
      ],
      edit: [PERMISSIONS.PDF_TEMPLATES_EDIT],
      delete: [PERMISSIONS.PDF_TEMPLATES_DELETE],
    },
  },
  {
    key: 'reports',
    label: 'Reports',
    desc: 'View & export delivery logs',
    modules: ['reports'],
    bundles: {
      view: [PERMISSIONS.REPORTS_VIEW],
    },
  },
]);

/**
 * Given a set of effective permission codes (and optional enabledModules),
 * normalize parent-child & bundled permissions so legacy split states
 * (e.g., contacts:add without contacts:import, or add without view) never occur.
 */
export function normalizeBundledPermissions(codes = [], enabledModules = null) {
  const input = new Set(codes);
  const enabledSet =
    Array.isArray(enabledModules) && !enabledModules.includes('*')
      ? new Set(enabledModules)
      : null;

  const filterByEnabled = (code) => {
    if (!enabledSet) return true;
    const mod = String(code).split(':')[0];
    return enabledSet.has(mod);
  };

  const out = new Set();

  for (const row of STAFF_PERMISSION_MATRIX) {
    const viewCodes = (row.bundles.view || []).filter(filterByEnabled);
    const addCodes = (row.bundles.add || []).filter(filterByEnabled);
    const editCodes = (row.bundles.edit || []).filter(filterByEnabled);
    const deleteCodes = (row.bundles.delete || []).filter(filterByEnabled);

    const hasAdd = addCodes.some((c) => input.has(c));
    const hasEdit = editCodes.some((c) => input.has(c));
    const hasDelete = deleteCodes.some((c) => input.has(c));
    const hasView = hasAdd || hasEdit || hasDelete || viewCodes.some((c) => input.has(c));

    if (hasView) viewCodes.forEach((c) => out.add(c));
    if (hasAdd) addCodes.forEach((c) => out.add(c));
    if (hasEdit) editCodes.forEach((c) => out.add(c));
    if (hasDelete) deleteCodes.forEach((c) => out.add(c));
  }

  // Preserve non-staff/admin-only codes (users:*, whatsapp:add/edit) if already present
  for (const c of input) {
    if (
      c.startsWith('users:') ||
      c === PERMISSIONS.WHATSAPP_ADD ||
      c === PERMISSIONS.WHATSAPP_EDIT
    ) {
      if (filterByEnabled(c)) out.add(c);
    }
  }

  return Array.from(out);
}
