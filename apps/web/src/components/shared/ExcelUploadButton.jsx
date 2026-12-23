'use client';

import React from 'react';
import { FileExcelOutlined } from '@ant-design/icons';

/**
 * Shared Excel/CSV upload button used across Campaigns and Template Studio.
 */
function ExcelUploadButton({
  label = 'Upload Excel / CSV',
  className = 'button button--compact',
  accept = '.xlsx,.csv',
  disabled = false,
  onFileSelected,
  icon = <FileExcelOutlined />,
}) {
  const handleChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file && onFileSelected) {
      onFileSelected(file);
    }
  };

  return (
    <label className={className} style={{ cursor: disabled ? 'not-allowed' : 'pointer' }}>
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
