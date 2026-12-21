'use client';

import React from 'react';
import { Typography } from 'antd';

const { Title } = Typography;

/**
 * Shared page header: icon chip + title + subtitle on the left,
 * arbitrary action content (Space/Button/etc.) on the right.
 */
export default function PageHeader({ icon, chipClassName = '', title, subtitle, children }) {
  return (
    <div className="page-header">
      <div className="page-header-left">
        {icon != null && (
          <span className={`chip${chipClassName ? ` ${chipClassName}` : ''}`} aria-hidden="true">
            {icon}
          </span>
        )}
        <div>
          <Title level={2} className="page-title">{title}</Title>
          {subtitle != null && <p className="page-subtitle">{subtitle}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}
