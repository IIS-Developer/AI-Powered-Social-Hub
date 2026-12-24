'use client';

import React from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Button, Space, Typography } from 'antd';
import { clearGetCache } from '../../services/apiClient';
import { reportDedupedClientError } from '../../lib/errorReporter';

const { Text } = Typography;

function makeLocalRefId() {
  return Math.random().toString(36).slice(2, 10);
}

export default class SectionErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, refId: null };
  }

  static getDerivedStateFromError() {
    return { hasError: true, refId: makeLocalRefId() };
  }

  componentDidCatch(error, info) {
    const refId = this.state.refId || makeLocalRefId();
    const safeMsg = String(error?.message || 'Section render error').slice(0, 500);
    console.error('[SectionErrorBoundary]', {
      section: this.props.title || 'Section',
      refId,
      name: error?.name || 'Error',
      message: safeMsg,
    });
    reportDedupedClientError({
      name: error?.name || 'SectionError',
      message: safeMsg,
      requestId: refId,
      componentStack: info?.componentStack || null,
    });
  }

  handleRetry = () => {
    clearGetCache();
    this.setState({ hasError: false, refId: null });
    this.props.onRetry?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { title = 'This section', fallbackMessage = "We couldn't display this section right now.", compact = false } =
      this.props;

    return (
      <div
        className="neu-card"
        style={{
          padding: compact ? '14px 16px' : '22px 24px',
          borderRadius: compact ? '1rem' : '1.35rem',
        }}
      >
        <Space direction="vertical" size={compact ? 6 : 10} style={{ width: '100%' }}>
          <Text strong style={{ fontSize: compact ? 14 : 16 }}>
            {title}
          </Text>
          <Text type="secondary" style={{ fontSize: compact ? 12.5 : 13.5 }}>
            {fallbackMessage} (Ref: {this.state.refId})
          </Text>
          <div>
            <Button size={compact ? 'small' : 'middle'} icon={<ReloadOutlined />} onClick={this.handleRetry}>
              Try again
            </Button>
          </div>
        </Space>
      </div>
    );
  }
}
