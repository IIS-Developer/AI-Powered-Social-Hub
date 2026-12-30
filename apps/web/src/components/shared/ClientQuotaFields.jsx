'use client';

import React from 'react';
import { Col, InputNumber, Row } from 'antd';
import { CLIENT_LIMIT_FIELDS } from '@social-hub/shared';
import { AppForm } from './forms/FormParts';

/**
 * Shared 6-field client quota grid used in both Create Shop and Edit Quotas modals.
 * Backed by CLIENT_LIMIT_FIELDS in @social-hub/shared so UI & API bounds stay identical.
 */
export default function ClientQuotaFields({ disabled = false }) {
  return (
    <Row gutter={12}>
      {CLIENT_LIMIT_FIELDS.map((field) => (
        <Col xs={24} sm={12} key={field.name}>
          <AppForm.Item
            label={field.label}
            name={field.name}
            rules={[
              { required: true, message: `${field.label} is required` },
              {
                validator: (_, value) => {
                  if (value === null || value === undefined || value === '') {
                    return Promise.resolve();
                  }
                  const num = Number(value);
                  if (!Number.isInteger(num)) {
                    return Promise.reject(new Error(`${field.label} must be a whole number`));
                  }
                  if (num < field.min || num > field.max) {
                    return Promise.reject(
                      new Error(`Must be between ${field.min.toLocaleString()} and ${field.max.toLocaleString()}`)
                    );
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <InputNumber
              min={field.min}
              max={field.max}
              precision={0}
              step={1}
              disabled={disabled}
              style={{ width: '100%' }}
            />
          </AppForm.Item>
        </Col>
      ))}
    </Row>
  );
}
