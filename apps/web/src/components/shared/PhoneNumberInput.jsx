'use client';

import React, { useMemo, useState } from 'react';
import { Input, Select, Space } from 'antd';

export const COUNTRY_DIAL_CODES = [
  { code: '91', iso: 'IN', name: 'India' },
  { code: '1', iso: 'US', name: 'United States / Canada' },
  { code: '44', iso: 'GB', name: 'United Kingdom' },
  { code: '971', iso: 'AE', name: 'UAE' },
  { code: '966', iso: 'SA', name: 'Saudi Arabia' },
  { code: '65', iso: 'SG', name: 'Singapore' },
  { code: '61', iso: 'AU', name: 'Australia' },
  { code: '49', iso: 'DE', name: 'Germany' },
  { code: '33', iso: 'FR', name: 'France' },
  { code: '39', iso: 'IT', name: 'Italy' },
  { code: '34', iso: 'ES', name: 'Spain' },
  { code: '31', iso: 'NL', name: 'Netherlands' },
  { code: '81', iso: 'JP', name: 'Japan' },
  { code: '82', iso: 'KR', name: 'South Korea' },
  { code: '86', iso: 'CN', name: 'China' },
  { code: '60', iso: 'MY', name: 'Malaysia' },
  { code: '62', iso: 'ID', name: 'Indonesia' },
  { code: '66', iso: 'TH', name: 'Thailand' },
  { code: '63', iso: 'PH', name: 'Philippines' },
  { code: '84', iso: 'VN', name: 'Vietnam' },
  { code: '92', iso: 'PK', name: 'Pakistan' },
  { code: '880', iso: 'BD', name: 'Bangladesh' },
  { code: '977', iso: 'NP', name: 'Nepal' },
  { code: '94', iso: 'LK', name: 'Sri Lanka' },
  { code: '974', iso: 'QA', name: 'Qatar' },
  { code: '965', iso: 'KW', name: 'Kuwait' },
  { code: '968', iso: 'OM', name: 'Oman' },
  { code: '973', iso: 'BH', name: 'Bahrain' },
  { code: '27', iso: 'ZA', name: 'South Africa' },
  { code: '234', iso: 'NG', name: 'Nigeria' },
  { code: '254', iso: 'KE', name: 'Kenya' },
  { code: '20', iso: 'EG', name: 'Egypt' },
  { code: '55', iso: 'BR', name: 'Brazil' },
  { code: '52', iso: 'MX', name: 'Mexico' },
  { code: '7', iso: 'RU', name: 'Russia' },
];

const SORTED_CODES = [...COUNTRY_DIAL_CODES].sort((a, b) => b.code.length - a.code.length);

export function splitPhoneValue(raw, fallbackCode = '91') {
  const str = String(raw || '').trim();
  if (!str) return { countryCode: fallbackCode, nationalNumber: '' };
  const hasPlus = str.startsWith('+');
  const digits = str.replace(/\D/g, '');
  if (!digits) return { countryCode: fallbackCode, nationalNumber: '' };

  if (hasPlus || digits.length > 10) {
    for (const entry of SORTED_CODES) {
      if (digits.startsWith(entry.code)) {
        const rest = digits.slice(entry.code.length);
        if (rest.length >= 6 && rest.length <= 12) {
          return { countryCode: entry.code, nationalNumber: rest };
        }
      }
    }
  }
  return { countryCode: fallbackCode, nationalNumber: digits };
}

export function validatePhoneValue(raw, { required = false } = {}) {
  const str = String(raw || '').trim();
  const digits = str.replace(/\D/g, '');
  if (!digits) {
    return required ? Promise.reject(new Error('Mobile number is required')) : Promise.resolve();
  }
  const { countryCode, nationalNumber } = splitPhoneValue(digits, '91');
  if (countryCode === '91' && nationalNumber.length !== 10) {
    return Promise.reject(new Error('Enter a valid 10-digit mobile number for +91'));
  }
  if (digits.length < 10 || digits.length > 15 || nationalNumber.length < 7) {
    return Promise.reject(new Error('Mobile number must be 10–15 digits including country code'));
  }
  return Promise.resolve();
}

export default function PhoneNumberInput({
  value,
  onChange,
  defaultCountryCode = '91',
  placeholder = '10-digit mobile number',
  disabled = false,
  id,
}) {
  const [selectedCode, setSelectedCode] = useState(defaultCountryCode);

  const parsed = useMemo(
    () => splitPhoneValue(value, selectedCode),
    [value, selectedCode],
  );

  const activeCode = value ? parsed.countryCode : selectedCode;
  const nationalNumber = parsed.nationalNumber;

  const options = useMemo(
    () =>
      COUNTRY_DIAL_CODES.map((c) => ({
        value: c.code,
        label: `+${c.code} ${c.iso}`,
        searchText: `+${c.code} ${c.code} ${c.iso} ${c.name}`,
        fullLabel: `+${c.code} ${c.name} (${c.iso})`,
      })),
    [],
  );

  const handleCodeChange = (nextCode) => {
    setSelectedCode(nextCode);
    if (nationalNumber) {
      onChange?.(`${nextCode}${nationalNumber}`);
    }
  };

  const handleNumberChange = (e) => {
    const rawInput = e.target.value;
    if (rawInput.trim().startsWith('+')) {
      const split = splitPhoneValue(rawInput, activeCode);
      setSelectedCode(split.countryCode);
      onChange?.(split.nationalNumber ? `${split.countryCode}${split.nationalNumber}` : '');
      return;
    }
    const clean = rawInput.replace(/\D/g, '').slice(0, 12);
    onChange?.(clean ? `${activeCode}${clean}` : '');
  };

  return (
    <Space.Compact style={{ width: '100%' }}>
      <Select
        showSearch
        disabled={disabled}
        value={activeCode}
        onChange={handleCodeChange}
        options={options}
        optionRender={(opt) => opt.data.fullLabel}
        filterOption={(input, option) =>
          (option?.searchText || '').toLowerCase().includes(input.trim().toLowerCase())
        }
        popupMatchSelectWidth={230}
        style={{ width: 108, flexShrink: 0 }}
        aria-label="Country dial code"
      />
      <Input
        id={id}
        disabled={disabled}
        value={nationalNumber}
        onChange={handleNumberChange}
        placeholder={activeCode === '91' ? '9876543210' : placeholder}
        inputMode="numeric"
        maxLength={12}
      />
    </Space.Compact>
  );
}
