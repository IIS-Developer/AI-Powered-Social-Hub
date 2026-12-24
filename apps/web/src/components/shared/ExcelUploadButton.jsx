'use client';

import React from 'react';
import { FileExcelOutlined } from '@ant-design/icons';

/**
 * Shared Excel/CSV upload button used across Campaigns, Contacts, and Template Studio.
 *
 * @param {Object} props
 * @param {string} [props.label='Upload Excel / CSV'] - Button label text.
 * @param {string} [props.className='button button--compact'] - Base CSS class.
 * @param {string} [props.accept='.xlsx,.csv'] - File input accept filter.
 * @param {boolean} [props.disabled=false] - Disables file selection and dims button.
 * @param {(file: File) => void} props.onFileSelected - Callback invoked with chosen File.
 * @param {React.ReactNode} [props.icon] - Leading icon element.
 */
function ExcelUploadButton({
  label = 'Upload Excel / CSV',
  className = 'button button--compact',
  accept = '.xlsx,.csv',
  disabled = false,
  onFileSelected,
  icon = <FileExcelOutlined />,
}) {
  if (process.env.NODE_ENV !== 'production' && onFileSelected && typeof onFileSelected !== 'function') {
    console.warn('ExcelUploadButton: onFileSelected must be a function');
  }

  const handleChange = (e) => {
    const file = e.target.files?.[0];
    // Reset input value so re-uploading the same filename triggers onChange again.
    e.target.value = '';
    if (file && typeof onFileSelected === 'function') {
      onFileSelected(file);
    }
  };

  return (
    <label
      className={`${className}${disabled ? ' disabled' : ''}`}
      style={{ cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1 }}
    >
      {icon}
      <span>{label}</span>
      <input
        type="file"
        accept={accept}
        style={{ display: 'none' }}
        onChange={handleChange}
        disabled={disabled}
      />
    </label>
  );
}

export default React.memo(ExcelUploadButton);
