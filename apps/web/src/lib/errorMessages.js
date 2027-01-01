'use client';

const ERROR_CODE_MAP = {
  // Auth & Session
  UNAUTHENTICATED: {
    title: 'Sign in required',
    message: 'Please sign in to continue.',
    actionType: 'LOGIN',
    recoveryLabel: 'Sign In',
  },
  UNAUTHORIZED: {
    title: 'Access denied',
    message: 'You are not authorized to perform this action.',
  },
  INVALID_CREDENTIALS: {
    title: 'Invalid credentials',
    message: 'The email or password you entered is incorrect.',
  },
  SEND_VERIFY_TOKEN_REQUIRED: {
    title: 'Verification required',
    message: 'Please confirm your email and password before sending.',
  },
  SEND_VERIFY_TOKEN_INVALID: {
    title: 'Verification expired',
    message: 'Your send verification expired or is no longer valid. Please verify again.',
  },
  TOO_MANY_ATTEMPTS: {
    title: 'Too many attempts',
    message: 'Too many failed verification attempts. Please wait for the cooldown timer before trying again.',
  },
  WHATSAPP_ACCOUNT_MISMATCH: {
    title: 'Sender mismatch',
    message: 'The selected WhatsApp account does not match this campaign.',
  },
  INVALID_TOKEN: {
    title: 'Session invalid',
    message: 'Your session is no longer valid. Please sign in again.',
    actionType: 'LOGIN',
    recoveryLabel: 'Sign In',
  },
  INVALID_REFRESH_TOKEN: {
    title: 'Session expired',
    message: 'Your session has expired. Please sign in again.',
    actionType: 'LOGIN',
    recoveryLabel: 'Sign In',
  },
  TOKEN_EXPIRED: {
    title: 'Session expired',
    message: 'Your session expired. Please sign in again.',
    actionType: 'LOGIN',
    recoveryLabel: 'Sign In',
  },
  SESSION_EXPIRED: {
    title: 'Session expired',
    message: 'Your session expired. Please sign in again.',
    actionType: 'LOGIN',
    recoveryLabel: 'Sign In',
  },
  SESSION_REVOKED: {
    title: 'Signed out',
    message: 'This session was signed out from another tab or device.',
    actionType: 'LOGIN',
    recoveryLabel: 'Sign In',
  },
  SESSION_REPLACED: {
    title: 'Signed out',
    message: 'Signed out — this account was logged in on another device.',
    actionType: 'LOGIN',
    recoveryLabel: 'Sign In',
  },
  SESSION_NOT_FOUND: {
    title: 'Session not found',
    message: 'This device session could not be found.',
  },
  SESSION_SCOPE_MISMATCH: {
    title: 'Wrong workspace portal',
    message: 'Your current session belongs to a different workspace portal.',
  },
  ADMIN_PORTAL_ONLY: {
    title: 'Admin portal required',
    message: 'Super Admin accounts must sign in through the Admin Portal.',
  },
  SUPER_ADMIN_PORTAL_ONLY: {
    title: 'Admin portal required',
    message: 'Super Admin accounts must sign in through the Admin Portal.',
  },
  ACCOUNT_DEACTIVATED: {
    title: 'Account deactivated',
    message: 'Your account has been deactivated. Contact your workspace administrator.',
  },
  ACCOUNT_INACTIVE: {
    title: 'Account inactive',
    message: 'Your account is currently inactive. Contact your administrator.',
  },
  CLIENT_INACTIVE: {
    title: 'Workspace inactive',
    message: 'This workspace is currently inactive or suspended.',
  },
  CLIENT_SUSPENDED: {
    title: 'Workspace suspended',
    message: 'This workspace has been suspended. Contact support for assistance.',
  },
  LINK_USED: {
    title: 'Link already used',
    message: 'This link has already been used to change the password.',
  },
  LINK_SUPERSEDED: {
    title: 'Link replaced',
    message: 'A newer reset link was sent. Please use the latest link.',
  },
  LINK_LOCKED: {
    title: 'Link locked',
    message: 'Too many incorrect codes. This link is no longer valid. Request a new one.',
  },
  LINK_INVALID: {
    title: 'Invalid link',
    message: 'This link is not valid.',
  },
  OTP_INVALID: {
    title: 'Incorrect code',
    message: 'Incorrect verification code. Please check and try again.',
  },
  OTP_EXPIRED: {
    title: 'Code expired',
    message: 'This code has expired. Request a new code.',
  },
  OTP_LOCKED: {
    title: 'Code locked',
    message: 'Too many incorrect codes. Request a new code.',
  },
  OTP_COOLDOWN: {
    title: 'Please wait',
    message: 'Please wait before requesting a new verification code.',
  },
  OTP_LIMIT_REACHED: {
    title: 'Limit reached',
    message: 'Too many verification codes requested for this link. Please request a new link.',
  },
  OTP_REQUIRED: {
    title: 'Verification required',
    message: 'OTP verification is required to reset your password.',
  },
  WHATSAPP_UNAVAILABLE: {
    title: 'WhatsApp unavailable',
    message: 'WhatsApp is not connected for your workspace right now. Get the code by email instead.',
  },
  EMAIL_UNAVAILABLE: {
    title: 'Email unavailable',
    message: 'Email verification is not available right now.',
  },
  DEVICE_LIMIT_EXCEEDED: {
    title: 'Device limit reached',
    message: 'You have reached the maximum number of active devices for this account.',
  },

  // RBAC, Tenant & Permissions
  FORBIDDEN_PERMISSION: {
    title: 'Permission required',
    message: 'You do not have permission to perform this action.',
  },
  FORBIDDEN_ROLE: {
    title: 'Access restricted',
    message: 'Your role does not allow access to this resource.',
  },
  FORBIDDEN_ESCALATION: {
    title: 'Action not allowed',
    message: 'You cannot grant or modify permissions above your own access level.',
  },
  ADMIN_PERMISSIONS_IMMUTABLE: {
    title: 'Admin permissions fixed',
    message: 'Workspace Admin permissions cannot be restricted.',
  },
  SELF_LOCKOUT_PREVENTED: {
    title: 'Cannot deactivate yourself',
    message: 'You cannot deactivate or downgrade your own account.',
  },
  LAST_ADMIN_REQUIRED: {
    title: 'Admin required',
    message: 'At least one active Workspace Admin must remain in this workspace.',
  },
  CROSS_TENANT_USER_FORBIDDEN: {
    title: 'Invalid user selection',
    message: 'One or more selected users do not belong to this workspace.',
  },
  MODULE_DISABLED: {
    title: 'Feature disabled',
    message: 'This feature is not enabled for your workspace.',
  },
  TENANT_CONTEXT_MISSING: {
    title: 'Workspace required',
    message: 'Please select a client workspace first.',
  },
  TENANT_SELECTION_REQUIRED: {
    title: 'Workspace required',
    message: 'Please select a client workspace to continue.',
  },
  CLIENT_SELECTION_REQUIRED: {
    title: 'Workspace required',
    message: 'Please select a client workspace to continue.',
  },
  INVALID_CLIENT_ID: {
    title: 'Invalid workspace',
    message: 'The selected workspace is invalid.',
  },
  CORS_FORBIDDEN: {
    title: 'Origin blocked',
    message: 'Requests from this origin are not allowed.',
  },

  // Validation, Input & File Parsing
  VALIDATION_ERROR: {
    title: 'Check your input',
    message: 'Some fields need attention before we can save.',
  },
  BAD_REQUEST: {
    title: 'Invalid request',
    message: 'The request could not be processed. Please check your input.',
  },
  INVALID_JSON: {
    title: 'Invalid request',
    message: 'The request data was malformed. Please try again.',
  },
  INVALID_INPUT: {
    title: 'Invalid input',
    message: 'One or more values have an invalid format or range.',
  },
  MISSING_REQUIRED_FIELD: {
    title: 'Missing required field',
    message: 'Please fill in all required fields and try again.',
  },
  DATA_CONSTRAINT_ERROR: {
    title: 'Invalid data',
    message: 'One or more values violate workspace field rules.',
  },
  NOTHING_TO_UPDATE: {
    title: 'No changes',
    message: 'No changes were provided to update.',
  },
  PAYLOAD_TOO_LARGE: {
    title: 'File or request too large',
    message: 'The uploaded file or request exceeds the maximum allowed size (25 MB).',
  },
  INVALID_UPLOAD: {
    title: 'Upload failed',
    message: 'We could not process this file upload. Please try again.',
  },
  FILE_REQUIRED: {
    title: 'File required',
    message: 'Please choose a file to upload.',
  },
  INVALID_FILE_FORMAT: {
    title: 'Unreadable file',
    message: "We couldn't read this file. Make sure it's a valid, unencrypted .xlsx, .csv, or .pdf.",
  },
  EMPTY_EXCEL_FILE: {
    title: 'Empty spreadsheet',
    message: 'The uploaded spreadsheet has no data rows.',
  },
  INVALID_PDF_FILE: {
    title: 'Invalid PDF',
    message: 'This file is not a valid PDF document.',
  },
  CORRUPT_PDF_FILE: {
    title: 'Damaged or encrypted PDF',
    message: 'This PDF is damaged or password-protected.',
  },

  // Concurrency, Duplicates & Idempotency
  ALREADY_REGISTERED: {
    title: 'Already registered',
    message: 'This value is already registered. Please use a different one.',
  },
  USERNAME_TAKEN: {
    title: 'Username already taken',
    message: 'This username is already taken. Please choose a different username.',
  },
  INVALID_USERNAME: {
    title: 'Invalid username',
    message: 'Usernames must be 3 to 30 characters using lowercase letters, digits, dots, underscores, or hyphens.',
  },
  DUPLICATE_RECORD: {
    title: 'Already exists',
    message: 'A record with the same identifier already exists.',
  },
  RECORD_IN_USE: {
    title: 'Record in use',
    message: 'This item is referenced by other records and cannot be removed.',
  },
  STALE_RECORD: {
    title: 'Updated by someone else',
    message: 'This was changed by someone else. Reload the latest version before saving.',
    actionType: 'RELOAD',
    recoveryLabel: 'Reload latest',
  },
  REQUEST_IN_PROGRESS: {
    title: 'Already processing',
    message: 'This request is already in progress. Please wait a moment.',
  },
  CAMPAIGN_ALREADY_PROCESSING: {
    title: 'Campaign in progress',
    message: 'This campaign is already running in the background.',
  },

  // Not Found & Missing Files
  NOT_FOUND: {
    title: 'Not found',
    message: 'The requested item or endpoint could not be found.',
  },
  USER_NOT_FOUND: {
    title: 'User not found',
    message: 'This team member no longer exists.',
  },
  ROLE_NOT_FOUND: {
    title: 'Role not found',
    message: 'The selected role could not be found.',
  },
  CLIENT_NOT_FOUND: {
    title: 'Workspace not found',
    message: 'The selected workspace could not be found.',
  },
  WORKSPACE_NOT_FOUND: {
    title: 'Workspace not found',
    message: 'This workspace could not be found.',
  },
  CONTACT_NOT_FOUND: {
    title: 'Contact not found',
    message: 'This contact no longer exists.',
  },
  GROUP_NOT_FOUND: {
    title: 'Group not found',
    message: 'This contact group no longer exists.',
  },
  MEMBER_NOT_FOUND: {
    title: 'Member not found',
    message: 'This member is no longer in the group.',
  },
  FIELD_NOT_FOUND: {
    title: 'Field not found',
    message: 'This custom field no longer exists.',
  },
  TEMPLATE_NOT_FOUND: {
    title: 'Template not found',
    message: 'This template no longer exists.',
  },
  MAPPING_NOT_FOUND: {
    title: 'Mapping not found',
    message: 'This template field mapping no longer exists.',
  },
  CAMPAIGN_NOT_FOUND: {
    title: 'Campaign not found',
    message: 'This campaign no longer exists.',
  },
  JOB_NOT_FOUND: {
    title: 'Job not found',
    message: 'This background job could not be found.',
  },
  JOB_EMPTY: {
    title: 'No generated PDFs',
    message: 'No generated documents were found for this job.',
  },
  JOB_STALLED: {
    title: 'Job stalled',
    message: 'This background job stalled. You can retry failed items.',
  },
  DOCUMENT_NOT_FOUND: {
    title: 'Document not found',
    message: 'This generated PDF could not be found.',
  },
  FILE_NOT_FOUND: {
    title: 'File missing',
    message: 'The requested file is no longer available in storage.',
    actionType: 'REGENERATE',
    recoveryLabel: 'Regenerate',
  },
  FILE_NOT_AVAILABLE: {
    title: 'File unavailable',
    message: 'This file is missing from storage. Please regenerate it.',
    actionType: 'REGENERATE',
    recoveryLabel: 'Regenerate',
  },
  RELEASE_NOT_FOUND: {
    title: 'Release not found',
    message: 'This release note could not be found.',
  },
  INVALID_ROLE: {
    title: 'Invalid role',
    message: 'The selected role does not belong to this workspace.',
  },
  MESSAGE_REQUIRED: {
    title: 'Message required',
    message: 'Please enter a message before sending.',
  },
  NO_VALID_RECIPIENTS: {
    title: 'No eligible recipients',
    message: 'No valid, non-opted-out recipients were found.',
  },
  ALL_RECIPIENTS_OPTED_OUT: {
    title: 'Recipients opted out',
    message: 'All selected contacts have opted out (DND). Uncheck "Opted Out" in Contacts & Groups to send to them.',
  },
  EMPTY_GENERATION_SOURCE: {
    title: 'No rows to generate',
    message: 'Please select a contact group or upload rows before generating.',
  },

  // Quotas & Rate Limits
  CLIENT_LIMIT_EXCEEDED: {
    title: 'Workspace limit reached',
    message: 'You have reached your workspace quota. Contact your admin to increase your limit.',
  },
  RATE_LIMIT_EXCEEDED: {
    title: 'Too many requests',
    message: 'Please wait a moment before trying again.',
  },

  // WhatsApp
  WHATSAPP_NOT_CONNECTED: {
    title: 'WhatsApp not connected',
    message: 'Link your WhatsApp number before sending messages or PDFs.',
    actionType: 'CONNECT_WHATSAPP',
    recoveryLabel: 'Connect WhatsApp',
  },
  WHATSAPP_SENDER_UNAVAILABLE: {
    title: 'WhatsApp sender unavailable',
    message: 'No connected WhatsApp sender is available for your workspace right now.',
  },
  WHATSAPP_SESSION_LOGGED_OUT: {
    title: 'WhatsApp logged out',
    message: 'Your WhatsApp session was logged out from the phone. Please reconnect.',
    actionType: 'CONNECT_WHATSAPP',
    recoveryLabel: 'Connect WhatsApp',
  },
  WHATSAPP_NEEDS_RECONNECT: {
    title: 'Reconnect WhatsApp',
    message: 'Please reconnect this WhatsApp number to continue sending.',
    actionType: 'CONNECT_WHATSAPP',
    recoveryLabel: 'Connect WhatsApp',
  },
  WHATSAPP_NOT_FOUND: {
    title: 'WhatsApp account not found',
    message: 'The selected WhatsApp sender could not be found.',
  },
  WHATSAPP_NOT_ASSIGNED: {
    title: 'Sender not assigned',
    message: 'You do not have access to this WhatsApp sender.',
  },
  WHATSAPP_DAILY_CAP_REACHED: {
    title: 'Daily send cap reached',
    message: 'This WhatsApp number reached its daily send limit. Remaining items stay pending.',
  },
  WHATSAPP_SEND_FAILED: {
    title: 'WhatsApp send failed',
    message: 'Message delivery failed. Please check your WhatsApp connection and try again.',
  },
  NOT_ON_WHATSAPP: {
    title: 'Not on WhatsApp',
    message: 'This phone number is not registered on WhatsApp.',
  },
  ALREADY_CONNECTED: {
    title: 'Already connected',
    message: 'This WhatsApp number is already linked and active.',
  },
  TEST_MODE_DISABLED: {
    title: 'Disabled in production',
    message: 'Test mode actions are disabled in production.',
  },

  // Infrastructure, Timeouts & 5xx
  TRANSACTION_CONFLICT: {
    title: 'Temporary conflict',
    message: 'Another operation was updating the same data. Please try again.',
  },
  QUERY_TIMEOUT: {
    title: 'Request timed out',
    message: 'The server took too long to respond. Please try again.',
  },
  DATABASE_UNAVAILABLE: {
    title: 'Service temporarily unavailable',
    message: 'Our database is temporarily unavailable. Please try again shortly.',
  },
  QUEUE_UNAVAILABLE: {
    title: 'Background queue unavailable',
    message: "Background processing is unavailable right now. Your request wasn't started.",
  },
  INTERNAL_ERROR: {
    title: 'Something went wrong',
    message: 'Something went wrong on our side. Please try again.',
  },
};

const HTTP_STATUS_FALLBACK = {
  400: { title: 'Invalid request', message: 'Please check your input and try again.' },
  401: { title: 'Sign in required', message: 'Please sign in to continue.', actionType: 'LOGIN', recoveryLabel: 'Sign In' },
  403: { title: 'Access denied', message: 'You do not have permission to perform this action.' },
  404: { title: 'Not found', message: 'The requested resource could not be found.' },
  409: { title: 'Conflict', message: 'This item conflicts with existing data or a concurrent change.' },
  413: { title: 'File too large', message: 'The uploaded file or payload exceeds the maximum allowed size.' },
  422: { title: 'Missing required fields', message: 'Please fill in all required fields and try again.' },
  429: { title: 'Too many requests', message: 'You are sending requests too quickly. Please wait a moment.' },
  500: { title: 'Something went wrong', message: 'Something went wrong on our side. Please try again.' },
  502: { title: 'Server unreachable', message: 'Our servers are temporarily unreachable. Please try again shortly.' },
  503: { title: 'Service unavailable', message: 'The service is temporarily unavailable. Please try again shortly.' },
  504: { title: 'Request timed out', message: 'The server took too long to respond. Please try again.' },
  OFFLINE: { title: "You're offline", message: 'Check your internet connection and try again.' },
  SERVER_WAKING: { title: 'Server waking up', message: 'Server is waking up, please wait a moment and try again.' },
  TIMEOUT: { title: 'Request timed out', message: 'Server is waking up or took too long to respond. Please try again.' },
};

/**
 * Resolves any API/network error into a safe, user-facing { title, message, actionType, recoveryLabel }.
 * Never exposes raw error.message, SQL, constraint names, or stack traces.
 */
export function resolveErrorInfo(err) {
  const code = err?.code;
  const status = err?.status;
  const requestId = err?.requestId || null;
  const retryAfterSeconds = err?.retryAfterSeconds || null;

  let base =
    (code && ERROR_CODE_MAP[code]) ||
    (status && HTTP_STATUS_FALLBACK[status]) ||
    (code && HTTP_STATUS_FALLBACK[code]) ||
    HTTP_STATUS_FALLBACK[500];

  let message = base.message;

  if (code === 'VALIDATION_ERROR') {
    if (Array.isArray(err?.details) && err.details[0]?.message) {
      message = err.details[0].message;
    } else if (err?.message && err.message !== 'Request validation failed.') {
      message = err.message;
    }
  }

  if (code === 'CLIENT_LIMIT_EXCEEDED' && err?.details && typeof err.details === 'object' && !Array.isArray(err.details)) {
    const { limit, used } = err.details;
    if (limit !== undefined && used !== undefined) {
      message = `You've used ${used} of ${limit} this month. Contact your admin to increase your limit.`;
    }
  }

  if (code === 'WHATSAPP_SENDER_UNAVAILABLE' && err?.message) {
    message = err.message;
  }

  if ((status === 429 || status === 503) && retryAfterSeconds) {
    message = `${message} Try again in ${retryAfterSeconds}s.`;
  }

  if ((code === 'NO_VALID_RECIPIENTS' || code === 'ALL_RECIPIENTS_OPTED_OUT') && err?.details && typeof err.details === 'object') {
    const skippedOptedOut = Number(err.details.skippedOptedOut || err.details.excludedOptedOut || 0);
    const skippedNoPhone = Number(err.details.skippedNoPhone || 0);
    if (skippedOptedOut > 0 && skippedNoPhone > 0) {
      message = `${skippedOptedOut} selected contact(s) opted out (DND) and ${skippedNoPhone} row(s) are missing a valid phone number.`;
    } else if (skippedOptedOut > 0) {
      message = `${skippedOptedOut} selected contact(s) opted out (DND). Uncheck "Opted Out" in Contacts & Groups to send to them.`;
    } else if (skippedNoPhone > 0) {
      message = `${skippedNoPhone} selected row(s) are missing a valid phone number.`;
    }
  }

  if (status >= 500 && requestId) {
    message = `${message} (Ref: ${requestId})`;
  }

  return {
    title: base.title,
    message,
    actionType: base.actionType || null,
    recoveryLabel: base.recoveryLabel || null,
    code: code || null,
    status: status || null,
    requestId,
    retryAfterSeconds,
  };
}
