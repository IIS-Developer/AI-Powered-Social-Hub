'use client';

import React, { forwardRef, useState } from 'react';
import {
  Alert,
  Button,
  DatePicker,
  Drawer,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Tooltip,
  Typography,
  Upload,
} from 'antd';
import { CheckOutlined, CopyOutlined, InboxOutlined, SearchOutlined } from '@ant-design/icons';
import { rulesFor, toAntdRules } from '@social-hub/shared';

const { Text } = Typography;
const { RangePicker } = DatePicker;

/** Standard form wrapper defaulting validateTrigger to ['onBlur', 'onChange'], scrollToFirstError, and polite error summary. */
export const AppForm = forwardRef(function AppForm(
  {
    validateTrigger = ['onBlur', 'onChange'],
    scrollToFirstError = { behavior: 'smooth', block: 'center', focus: true },
    onFinishFailed,
    onFinish,
    children,
    ...props
  },
  ref,
) {
  const [errorSummary, setErrorSummary] = useState(null);

  return (
    <Form
      ref={ref}
      validateTrigger={validateTrigger}
      scrollToFirstError={scrollToFirstError}
      onFinish={(vals) => {
        setErrorSummary(null);
        onFinish?.(vals);
      }}
      onFinishFailed={(info) => {
        const count = info?.errorFields?.length || 0;
        if (count > 1) {
          setErrorSummary(`${count} fields need attention`);
        } else {
          setErrorSummary(null);
        }
        onFinishFailed?.(info);
      }}
      {...props}
    >
      {errorSummary && (
        <div role="status" aria-live="polite" style={{ marginBottom: 12 }}>
          <Alert type="error" showIcon message={errorSummary} />
        </div>
      )}
      {children}
    </Form>
  );
});

/** Form.Item wrapper supporting shared rule keys (`rule="email"`), `schema`, and explicit `noValidation` markers. */
function AppFormItem({
  rule = null,
  schema = null,
  required = false,
  requiredMessage = undefined,
  noValidation: _noValidation = false,
  validateFirst = true,
  rules,
  ...props
}) {
  let resolvedRules = rules;
  if (!resolvedRules && rule) {
    resolvedRules = rulesFor(rule, { required, ...(requiredMessage ? { requiredMessage } : {}) });
  } else if (!resolvedRules && schema) {
    resolvedRules = toAntdRules(schema, { required, ...(requiredMessage ? { requiredMessage } : {}) });
  }
  return <Form.Item validateFirst={validateFirst} required={required || undefined} rules={resolvedRules} {...props} />;
}

AppForm.Item = AppFormItem;
AppForm.List = Form.List;
AppForm.useForm = Form.useForm;
AppForm.useWatch = Form.useWatch;
AppForm.Provider = Form.Provider;
AppForm.ErrorList = Form.ErrorList;

/** Standard button wrapper forwarding refs and all Ant Design Button props. */
export const AppButton = forwardRef(function AppButton(props, ref) {
  return <Button ref={ref} {...props} />;
});

/** Primary action button with sensible default type="primary". */
export const ActionButton = forwardRef(function ActionButton({ type = 'primary', ...props }, ref) {
  return <Button ref={ref} type={type} {...props} />;
});

/** Icon-only button requiring an accessible aria-label and optional tooltip. */
export const IconButton = forwardRef(function IconButton(
  { title, 'aria-label': ariaLabel, type = 'text', size = 'small', ...props },
  ref,
) {
  const label = ariaLabel || (typeof title === 'string' ? title : 'Action');
  const btn = <Button ref={ref} type={type} size={size} aria-label={label} {...props} />;
  return title ? <Tooltip title={title}>{btn}</Tooltip> : btn;
});

/** Standard text input wrapper forwarding refs and all Ant Design Input props. */
export const AppInput = forwardRef(function AppInput(props, ref) {
  return <Input ref={ref} {...props} />;
});
AppInput.TextArea = Input.TextArea;
AppInput.Password = Input.Password;

/** Standard select wrapper forwarding refs and all Ant Design Select props. */
export const AppSelect = forwardRef(function AppSelect(props, ref) {
  return <Select ref={ref} {...props} />;
});

/** Standard number stepper wrapper forwarding refs and Ant Design InputNumber props. */
export const AppNumber = forwardRef(function AppNumber(props, ref) {
  return <InputNumber ref={ref} {...props} />;
});

/** Standard date picker wrapper forwarding refs and Ant Design DatePicker props. */
export const AppDate = forwardRef(function AppDate(props, ref) {
  return <DatePicker ref={ref} {...props} />;
});

/** Standard upload wrapper forwarding Ant Design Upload props. */
export function AppUpload(props) {
  return <Upload {...props} />;
}

/** Standard dropdown wrapper forwarding all Ant Design Dropdown props. */
export function AppDropdown(props) {
  return <Dropdown {...props} />;
}

/** Compact search input with clear button, 100-char cap, and search icon. */
export const SearchInput = forwardRef(function SearchInput(
  { placeholder = 'Search...', allowClear = true, maxLength = 100, style, ...props },
  ref,
) {
  return (
    <Input
      ref={ref}
      allowClear={allowClear}
      maxLength={maxLength}
      prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
      placeholder={placeholder}
      style={{ width: 220, maxWidth: '100%', ...style }}
      {...props}
    />
  );
});

/** Single-row compact filter bar for search inputs, status selects, and reset actions. */
export function FilterBar({ children, className = '', style }) {
  return (
    <div
      className={`sh-filter-bar${className ? ` ${className}` : ''}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Date range picker wrapper forwarding all Ant Design RangePicker props. */
export const DateRangeField = forwardRef(function DateRangeField(props, ref) {
  return <RangePicker ref={ref} {...props} />;
});

/** Drag-and-drop upload zone using Ant Design Upload.Dragger. */
export function UploadDropzone({ title = 'Click or drag file to upload', hint, children, ...props }) {
  return (
    <Upload.Dragger {...props}>
      {children || (
        <div style={{ padding: '6px 0' }}>
          <p className="ant-upload-drag-icon" style={{ marginBottom: 6 }}>
            <InboxOutlined style={{ color: 'var(--neu-accent)' }} />
          </p>
          <p className="ant-upload-text" style={{ fontSize: 14.5, marginBottom: 4, color: 'var(--neu-heading)' }}>{title}</p>
          {hint && <p className="ant-upload-hint" style={{ fontSize: 13.5, color: 'var(--neu-muted)' }}>{hint}</p>}
        </div>
      )}
    </Upload.Dragger>
  );
}

/** Soft neumorphic Ant Design v5 modal (calm light mask, raised clay surface). */
export function FormModal({ children, styles, ...props }) {
  return (
    <Modal
      styles={{
        body: { paddingTop: 10 },
        ...styles,
      }}
      {...props}
    >
      {children}
    </Modal>
  );
}

/** Soft neumorphic Ant Design v5 drawer. */
export function FormDrawer({ children, width = 480, styles, ...props }) {
  return (
    <Drawer
      width={width}
      styles={{
        body: { padding: 20 },
        ...styles,
      }}
      {...props}
    >
      {children}
    </Drawer>
  );
}

/** Logical grouping inside multi-column forms without nested cards. */
export function FormSection({ title, description, children, style }) {
  return (
    <div style={{ marginBottom: 16, ...style }}>
      {title && (
        <div style={{ marginBottom: 10, paddingBottom: 6, borderBottom: '1px solid rgba(0, 0, 0, 0.06)' }}>
          <Text strong style={{ fontSize: 15, color: 'var(--neu-heading)', display: 'block' }}>{title}</Text>
          {description && (
            <Text style={{ fontSize: 13.5, color: 'var(--neu-muted)' }}>{description}</Text>
          )}
        </div>
      )}
      {children}
    </div>
  );
}

/** Responsive 2- or 3-column field row for dense forms. */
export function FieldRow({ columns = 2, gap = 12, children, style }) {
  return (
    <div
      className="sh-field-row"
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(auto-fit, minmax(${columns >= 3 ? 180 : 220}px, 1fr))`,
        gap,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Accessible Popconfirm action wrapper. */
export function ConfirmAction({ title = 'Confirm action?', okText = 'Confirm', cancelText = 'Cancel', children, ...props }) {
  return (
    <Popconfirm title={title} okText={okText} cancelText={cancelText} {...props}>
      {children}
    </Popconfirm>
  );
}

/** Copyable inline code/token display with one-click copy feedback. */
export function CopyableCode({ value, label, style }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!value || typeof navigator === 'undefined') return;
    navigator.clipboard?.writeText(String(value)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%', ...style }}>
      <Text code ellipsis style={{ maxWidth: '100%' }}>{label || value}</Text>
      <Tooltip title={copied ? 'Copied!' : 'Copy'}>
        <Button
          type="text"
          size="small"
          aria-label="Copy value"
          icon={copied ? <CheckOutlined style={{ color: 'var(--neu-success)' }} /> : <CopyOutlined />}
          onClick={handleCopy}
        />
      </Tooltip>
    </span>
  );
}
