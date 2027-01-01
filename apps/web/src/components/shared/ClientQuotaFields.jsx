'use client';

import React from 'react';
import { Col, Row } from 'antd';
import { CLIENT_LIMIT_FIELDS, integerRangeSchema } from '@social-hub/shared';
import { AppForm, AppNumber } from './forms/FormParts';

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
            required
            requiredMessage={`${field.label} is required`}
            schema={integerRangeSchema(field.min, field.max, field.label)}
          >
            <AppNumber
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
