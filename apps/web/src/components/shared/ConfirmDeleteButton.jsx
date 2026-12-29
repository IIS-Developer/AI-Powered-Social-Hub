'use client';

import React from 'react';
import { DeleteOutlined } from '@ant-design/icons';
import { Button, Popconfirm } from 'antd';
import IconActionButton from './IconActionButton';

/**
 * Shared destructive Popconfirm + Button pair.
 */
export default function ConfirmDeleteButton({
  title = 'Delete this item?',
  description,
  okText = 'Delete',
  cancelText = 'Cancel',
  onConfirm,
  disabled = false,
  size = 'small',
  icon,
  children,
  ariaLabel,
  tooltipTitle,
  tooltipDescription,
  buttonProps = {},
  popconfirmProps = {},
}) {
  const triggerNode =
    !children && tooltipTitle ? (
      <IconActionButton
        size={size}
        danger
        icon={icon ?? <DeleteOutlined />}
        disabled={disabled}
        title={tooltipTitle}
        description={tooltipDescription}
        aria-label={ariaLabel || tooltipTitle}
        {...buttonProps}
      />
    ) : (
      <Button
        size={size}
        danger
        icon={icon ?? <DeleteOutlined />}
        disabled={disabled}
        aria-label={ariaLabel}
        {...buttonProps}
      >
        {children}
      </Button>
    );

  return (
    <Popconfirm
      title={title}
      description={description}
      okText={okText}
      cancelText={cancelText}
      onConfirm={onConfirm}
      disabled={disabled}
      {...popconfirmProps}
    >
      {triggerNode}
    </Popconfirm>
  );
}
