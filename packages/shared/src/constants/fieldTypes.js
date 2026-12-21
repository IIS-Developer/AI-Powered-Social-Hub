export const FIELD_TYPES = Object.freeze([
  { key: 'text', label: 'Text', mvp: true },
  { key: 'number', label: 'Number', mvp: true },
  { key: 'mobile', label: 'Mobile Number', mvp: true },
  { key: 'email', label: 'Email', mvp: true },
  { key: 'date', label: 'Date', mvp: true },
  { key: 'dropdown', label: 'Dropdown', mvp: true },
  { key: 'textarea', label: 'Textarea', mvp: true },
  { key: 'checkbox', label: 'Checkbox', mvp: true },
  { key: 'radio', label: 'Radio Button', mvp: true },
  { key: 'file_upload', label: 'File Upload', mvp: false },
  { key: 'image_upload', label: 'Image Upload', mvp: false },
  { key: 'qr_code', label: 'QR Code', mvp: false },
]);

export const PDF_MAPPING_SOURCE_MODES = Object.freeze({
  DYNAMIC_FIELD: 'dynamic_field',
  MANUAL_ENTRY: 'manual_entry',
  HYBRID: 'hybrid',
});
