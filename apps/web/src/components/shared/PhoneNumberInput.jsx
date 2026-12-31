'use client';

import React, { useState } from 'react';
import { Input, Space } from 'antd';

const FIXED_COUNTRY_CODE = '91';

export function splitPhoneValue(raw) {
  const str = String(raw || '').trim();
  if (!str) return { countryCode: FIXED_COUNTRY_CODE, nationalNumber: '' };
  let digits = str.replace(/\D/g, '');
  if (!digits) return { countryCode: FIXED_COUNTRY_CODE, nationalNumber: '' };
  if (digits.startsWith('0091') && digits.length > 10) {
    digits = digits.slice(4);
  } else if (digits.startsWith('91') && digits.length > 10) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }
  return { countryCode: FIXED_COUNTRY_CODE, nationalNumber: digits.slice(0, 10) };
}

export function validatePhoneValue(raw, { required = false } = {}) {
  const str = String(raw || '').trim();
  const digits = str.replace(/\D/g, '');
  if (!digits) {
    return required ? Promise.reject(new Error('Mobile number is required')) : Promise.resolve();
  }
  const { nationalNumber } = splitPhoneValue(digits);
  if (nationalNumber.length !== 10) {
    return Promise.reject(new Error('Enter a valid 10-digit mobile number for +91'));
  }
  return Promise.resolve();
}

export default function PhoneNumberInput({
  value,
  onChange,
  placeholder = '10-digit mobile number',
  disabled = false,
  id,
}) {
  const [lastInternal, setLastInternal] = useState({ emitted: undefined, national: '' });
  const nationalNumber =
    value === lastInternal.emitted
      ? lastInternal.national
      : splitPhoneValue(value).nationalNumber;

  const handleNumberChange = (e) => {
    const clean = String(e.target.value || '').replace(/\D/g, '').slice(0, 10);
    const emitted = clean ? `${FIXED_COUNTRY_CODE}${clean}` : '';
    setLastInternal({ emitted, national: clean });
    onChange?.(emitted);
  };

  return (
    <Space.Compact style={{ width: '100%' }}>
      <Input
        value="+91"
        readOnly
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        style={{
          width: 58,
          textAlign: 'center',
          pointerEvents: 'none',
          fontWeight: 600,
          color: 'var(--neu-muted)',
        }}
      />
      <Input
        id={id}
        disabled={disabled}
        value={nationalNumber}
        onChange={handleNumberChange}
        placeholder={placeholder}
        inputMode="numeric"
        maxLength={10}
        aria-label="10-digit mobile number with fixed +91 country code"
      />
    </Space.Compact>
  );
}
