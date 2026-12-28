'use client';

import React from 'react';
import { Input } from 'antd';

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
  const { nationalNumber } = splitPhoneValue(value);

  const handleNumberChange = (e) => {
    const rawInput = e.target.value;
    const { nationalNumber: clean } = splitPhoneValue(rawInput);
    onChange?.(clean ? `${FIXED_COUNTRY_CODE}${clean}` : '');
  };

  return (
    <Input
      id={id}
      disabled={disabled}
      addonBefore="+91"
      value={nationalNumber}
      onChange={handleNumberChange}
      placeholder={placeholder}
      inputMode="numeric"
      maxLength={10}
      aria-label="10-digit mobile number with fixed +91 country code"
    />
  );
}
