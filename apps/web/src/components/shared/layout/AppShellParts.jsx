'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Menu, Tooltip, Typography } from 'antd';

const { Text } = Typography;

/**
 * Context allowing any page to project its primary actions into the TopBar
 * PageActionsSlot or render a compact single-line PageToolbar.
 */
const PageToolbarContext = createContext({
  actionsNode: null,
  setActionsNode: () => {},
});

export function PageToolbarProvider({ children }) {
  const [actionsNode, setActionsNode] = useState(null);
  const value = useMemo(() => ({ actionsNode, setActionsNode }), [actionsNode]);
  return <PageToolbarContext.Provider value={value}>{children}</PageToolbarContext.Provider>;
}

export function usePageToolbarActions(node) {
  const { setActionsNode } = useContext(PageToolbarContext);
  useEffect(() => {
    setActionsNode(node);
    return () => setActionsNode(null);
  }, [node, setActionsNode]);
}

/**
 * Slot rendered inside the TopBar to host page-level primary actions.
 */
export function PageActionsSlot({ children, className = '', style }) {
  const { actionsNode } = useContext(PageToolbarContext);
  const content = children ?? actionsNode;
  if (!content) return null;
  return (
    <div
      className={`sh-page-actions-slot${className ? ` ${className}` : ''}`}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', ...style }}
    >
      {content}
    </div>
  );
}

/**
 * Projects children into a DOM portal target if mounted, otherwise renders inline.
 */
export function PageActionsPortal({ targetId = 'sh-topbar-actions', children }) {
  const [target, setTarget] = useState(null);
  useEffect(() => {
    if (typeof document !== 'undefined') {
      queueMicrotask(() => setTarget(document.getElementById(targetId)));
    }
  }, [targetId]);
  if (!target) return null;
  return createPortal(children, target);
}

/**
 * Compact single-line toolbar for filters on the left and primary actions on the right.
 */
export function PageToolbar({ left, right, children, className = '', style }) {
  return (
    <div
      className={`sh-page-toolbar${className ? ` ${className}` : ''}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
        minHeight: 34,
        flexShrink: 0,
        ...style,
      }}
    >
      {children || (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: '1 1 auto', minWidth: 0 }}>
            {left}
          </div>
          {right && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
              {right}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Flex-column container inside the viewport-fit shell.
 * Set `scrollMode="table"` on table-centric pages so the page never scrolls
 * and the inner AppTable handles vertical scrolling with a sticky header.
 */
export function PageContainer({ children, scrollMode = 'auto', className = '', style }) {
  const isTableMode = scrollMode === 'table';
  return (
    <div
      className={`sh-page-container${isTableMode ? ' sh-page-container--table' : ''}${className ? ` ${className}` : ''}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        minHeight: 0,
        flex: isTableMode ? '1 1 auto' : undefined,
        height: isTableMode ? '100%' : undefined,
        overflow: isTableMode ? 'hidden' : undefined,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/**
 * Compact sidebar navigation item label wrapper with optional tooltip when collapsed.
 */
export function SidebarItem({ label, collapsed = false, locked = false }) {
  const node = (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      {locked && <span aria-hidden="true" style={{ fontSize: 11, opacity: 0.65 }}>•</span>}
    </span>
  );
  return collapsed ? <Tooltip title={label} placement="right">{node}</Tooltip> : node;
}

/**
 * Sidebar menu wrapper passing through all Ant Design Menu props.
 */
export function SidebarNav({ items, selectedKeys, onClick, style, ...rest }) {
  return (
    <Menu
      theme="light"
      mode="inline"
      selectedKeys={selectedKeys}
      onClick={onClick}
      items={items}
      style={{ marginTop: 6, paddingBottom: 12, ...style }}
      {...rest}
    />
  );
}

/**
 * Top bar layout wrapper with left title/controls and right utility/actions slots.
 */
export function TopBar({ left, right, title, description, className = '', style }) {
  return (
    <header
      className={`neu-header sh-topbar${className ? ` ${className}` : ''}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexShrink: 0,
        ...style,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 auto' }}>
        {left}
        {title && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <Text
              strong
              ellipsis
              style={{ fontSize: 15, color: 'var(--neu-heading)', lineHeight: 1.2, maxWidth: 260 }}
            >
              {title}
            </Text>
            {description && (
              <Tooltip title={description}>
                <span
                  tabIndex={0}
                  aria-label={`${title} info`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 16,
                    height: 16,
                    borderRadius: '50%',
                    fontSize: 11,
                    color: 'var(--neu-muted)',
                    border: '1px solid rgba(87, 87, 98, 0.35)',
                    cursor: 'help',
                    flexShrink: 0,
                  }}
                >
                  ?
                </span>
              </Tooltip>
            )}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        {right}
      </div>
    </header>
  );
}
