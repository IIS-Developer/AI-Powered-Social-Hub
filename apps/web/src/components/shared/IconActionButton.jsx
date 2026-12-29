'use client';

import React, { forwardRef, useState } from 'react';
import { DownOutlined } from '@ant-design/icons';
import { Button, Dropdown, Tooltip } from 'antd';

/**
 * Compact 38x38 soft-neumorphic icon-only action button with a rich
 * neumorphic hover/focus tooltip (title + 1-line description), disabled
 * tooltip wrapper, and optional Dropdown integration without tooltip overlap.
 */
const IconActionButton = forwardRef(function IconActionButton(
  {
    icon,
    title,
    description,
    variant = 'default',
    type,
    disabled = false,
    disabledReason,
    loading = false,
    danger = false,
    onClick,
    menu,
    dropdownProps,
    placement = 'bottom',
    className = '',
    style,
    'aria-label': ariaLabel,
    ...rest
  },
  ref,
) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [tooltipOpen, setTooltipOpen] = useState(false);

  const btnType = type ?? (variant === 'primary' ? 'primary' : 'default');
  const label = ariaLabel || title || 'Action';

  const tooltipContent = (
    <div style={{ maxWidth: 250, lineHeight: 1.4 }}>
      <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--neu-heading)' }}>{title}</div>
      {description && (
        <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--neu-text)', marginTop: 2 }}>
          {description}
        </div>
      )}
      {disabled && disabledReason && (
        <div style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--neu-warning)', marginTop: 3 }}>
          {disabledReason}
        </div>
      )}
    </div>
  );

  const buttonNode = (
    <Button
      ref={ref}
      type={btnType}
      danger={danger}
      loading={loading}
      disabled={disabled}
      onClick={(e) => {
        setTooltipOpen(false);
        onClick?.(e);
      }}
      aria-label={label}
      className={`sh-icon-action-btn${className ? ` ${className}` : ''}`}
      style={{
        width: menu ? 44 : 38,
        minWidth: menu ? 44 : 38,
        height: 38,
        minHeight: 38,
        padding: menu ? '0 6px' : 0,
        borderRadius: 'var(--neu-radius-sm)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        ...style,
      }}
      {...rest}
    >
      {icon}
      {menu && (
        <DownOutlined
          aria-hidden="true"
          style={{
            fontSize: 9,
            opacity: 0.78,
          }}
        />
      )}
    </Button>
  );

  const wrappedButton = (
    <Tooltip
      title={tooltipContent}
      trigger={['hover']}
      mouseEnterDelay={0.2}
      placement={placement}
      open={menuOpen ? false : tooltipOpen}
      onOpenChange={(open) => setTooltipOpen(open)}
    >
      <span style={{ display: 'inline-flex' }}>{buttonNode}</span>
    </Tooltip>
  );

  if (menu) {
    return (
      <Dropdown
        menu={menu}
        disabled={disabled}
        trigger={['click']}
        onOpenChange={(open) => {
          setMenuOpen(open);
          dropdownProps?.onOpenChange?.(open);
        }}
        {...dropdownProps}
      >
        {wrappedButton}
      </Dropdown>
    );
  }

  return wrappedButton;
});

export default IconActionButton;
