'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BarChartOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  FileExcelOutlined,
  LeftOutlined,
  LinkOutlined,
  MessageOutlined,
  MoreOutlined,
  PaperClipOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QrcodeOutlined,
  RedoOutlined,
  ReloadOutlined,
  RightOutlined,
  SearchOutlined,
  SendOutlined,
  StopOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Card,
  Checkbox,
  Col,
  DatePicker,
  InputNumber,
  Popconfirm,
  Radio,
  Row,
  Segmented,
  Space,
  Spin,
  Switch,
  Typography,
} from 'antd';
import AppShell from '../../../components/AppShell';
import ModuleDisabledState, { useIsModuleEnabled } from '../../../components/ModuleDisabledState';
import { useAuth } from '../../../context/AuthContext';
import { apiRequest, apiUpload, clearGetCache, getCachedResponse, newIdempotencyKey } from '../../../services/apiClient';
import { findPlaceholderIssues, uploadAndParseExcel } from '../../../lib/excel';
import { useBeforeUnload } from '../../../hooks/useBeforeUnload';
import { useRetryAfterCountdown } from '../../../hooks/useRetryAfterCountdown';
import { computeFileTargetScope, useSendVerification } from '../../../hooks/useSendVerification';
import SendVerifyModal from '../../../components/SendVerifyModal';
import { socketClient } from '../../../services/socketClient';
import { hasPermission } from '../../../lib/permissions';
import { formatDisplayPhone } from '../../../lib/format';
import { whatsappSenderOptions } from '../../../lib/whatsapp';
import { campaignStatusColor, deliveryStatusColor } from '../../../lib/statusColors';
import { notifyApiError, notifySuccess, notifyWarning } from '../../../lib/notify';
import { resolveErrorInfo } from '../../../lib/errorMessages';
import { PERMISSIONS } from '@social-hub/shared';

import {
  ActionButton,
  AppButton,
  AppDropdown,
  AppForm,
  AppInput,
  AppSelect,
  AppTable,
  ExcelHeaderNotice,
  ExcelUploadButton,
  ExportDataButton,
  FilterBar,
  FormModal,
  IconActionButton,
  PageContainer,
  PageToolbar,
  SearchInput,
  SectionErrorBoundary,
  SettingsTabs,
  StatusTag,
} from '../../../components/shared';
const { Text, Paragraph } = Typography;

const QUICK_EXCEL_TEMPLATES = [
  {
    key: 'birthday',
    label: '🎂 Birthday Wish',
    body: 'Happy Birthday {name}! 🎉🎂\nWishing you a year ahead filled with good health, happiness, and success! ✨🥳',
  },
  {
    key: 'event',
    label: '✨ Event Invite',
    body: 'Hello {name} 👋\nYou are warmly invited to join us for our special celebration! ✨🎊\nLet us know if you can make it — we would love to see you there! 🙏',
  },
  {
    key: 'festival',
    label: '🪔 Festival Greeting',
    body: 'Warm festive wishes to you and your family, {name}! 🪔✨\nMay this celebration bring peace, joy, and prosperity to your home. 🙏💐',
  },
  {
    key: 'reminder',
    label: '⏰ Friendly Reminder',
    body: 'Hi {name} 👋\nJust a quick reminder about your upcoming schedule! 📅✅\nFeel free to reply here anytime if you need assistance. 😊',
  },
  {
    key: 'civic',
    label: '🗳️ Voter / Civic Update',
    body: 'Namaste {name} 🙏\nPlease check your ward and polling booth details ahead of voting day. 🗳️📍\nEvery vote counts — thank you! 🇮🇳',
  },
];


export default function MessageCampaignsPage() {
  const { modal } = AntdApp.useApp();
  const { user, activeClientId, authReady } = useAuth();
  const campaignsEnabled = useIsModuleEnabled('campaigns');
  const canWaAdd = hasPermission(user, PERMISSIONS.WHATSAPP_ADD);
  const canWaEdit = hasPermission(user, PERMISSIONS.WHATSAPP_EDIT);
  const canCampaignAdd = hasPermission(user, PERMISSIONS.CAMPAIGNS_ADD);
  const canCampaignEdit = hasPermission(user, PERMISSIONS.CAMPAIGNS_EDIT);
  const canCampaignSend = hasPermission(user, PERMISSIONS.CAMPAIGNS_SEND);
  const canSendExcel = canCampaignAdd && canCampaignSend;
  const [accounts, setAccounts] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [groups, setGroups] = useState([]);
  const [sampleContacts, setSampleContacts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('campaigns');

  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campaignInspector, setCampaignInspector] = useState(null);
  const [inspectorIdx, setInspectorIdx] = useState(0);
  const [campaignSearch, setCampaignSearch] = useState('');
  const [campaignStatusFilter, setCampaignStatusFilter] = useState('all');
  const [reportSearch, setReportSearch] = useState('');
  const [reportStatusFilter, setReportStatusFilter] = useState('all');
  const [excelSheet, setExcelSheet] = useState(null);
  const [excelMobileCol, setExcelMobileCol] = useState(null);
  const [allowUnresolvedPlaceholders, setAllowUnresolvedPlaceholders] = useState(false);
  const excelFileRef = useRef(null);
  const [excelSearch, setExcelSearch] = useState('');
  const [selectedExcelRowNums, setSelectedExcelRowNums] = useState([]);
  const [previewRowIdx, setPreviewRowIdx] = useState(0);
  const [excelCampaignName, setExcelCampaignName] = useState('');
  const [excelSenderId, setExcelSenderId] = useState(null);
  const [excelMessage, setExcelMessage] = useState('');
  const [excelMessageMode, setExcelMessageMode] = useState('template');
  const [excelMessageColumn, setExcelMessageColumn] = useState(null);
  const [scheduleMode, setScheduleMode] = useState('now');
  const [scheduledAtValue, setScheduledAtValue] = useState(null);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [rescheduleAtValue, setRescheduleAtValue] = useState(null);
  const [mediaAttachment, setMediaAttachment] = useState(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const mediaInputRef = useRef(null);
  const [sendingExcel, setSendingExcel] = useState(false);
  const [uploadingExcel, setUploadingExcel] = useState(false);
  const draftLoadedKeyRef = useRef(null);
  const actionLockRef = useRef(false);
  const sendIdemKeyRef = useRef(null);
  const { isCoolingDown, triggerFromError } = useRetryAfterCountdown();
  const { withSendVerification, modalProps: sendVerifyModalProps } = useSendVerification();
  useBeforeUnload(uploadingExcel);
  const excelMsgRef = useRef(null);
  const excelCursorRef = useRef({ start: null, end: null });

  const insertExcelTagAtCursor = (tag) => {
    const ta = excelMsgRef.current?.resizableTextArea?.textArea;
    const len = String(excelMessage || '').length;
    const start =
      typeof excelCursorRef.current?.start === 'number'
        ? Math.min(excelCursorRef.current.start, len)
        : typeof ta?.selectionStart === 'number'
          ? ta.selectionStart
          : len;
    const end =
      typeof excelCursorRef.current?.end === 'number'
        ? Math.min(excelCursorRef.current.end, len)
        : typeof ta?.selectionEnd === 'number'
          ? ta.selectionEnd
          : start;
    const next = `${String(excelMessage || '').slice(0, start)}${tag}${String(excelMessage || '').slice(end)}`;
    const nextPos = start + tag.length;
    excelCursorRef.current = { start: nextPos, end: nextPos };
    setExcelMessage(next);
    requestAnimationFrame(() => {
      const el = excelMsgRef.current?.resizableTextArea?.textArea || excelMsgRef.current;
      if (el && typeof el.focus === 'function') {
        el.focus();
      }
      if (el && typeof el.setSelectionRange === 'function') {
        el.setSelectionRange(nextPos, nextPos);
      }
    });
  };
  const [campaignForm] = AppForm.useForm();

  const loadData = useCallback(async () => {
    if (!user) return;
    if (user.role === 'super_admin' && !activeClientId) return;
    const waClientOpt = user.role === 'super_admin' ? { clientId: false } : {};
    const cachedAcc = getCachedResponse('/whatsapp/accounts', { auth: true, allowStale: true, ...waClientOpt });
    const cachedTpl = getCachedResponse('/message-templates', { auth: true, allowStale: true });
    const cachedCmp = getCachedResponse('/campaigns', { auth: true, allowStale: true });
    const cachedGrp = getCachedResponse('/contact-groups', { auth: true, allowStale: true });
    const cachedCt = getCachedResponse('/contacts', { auth: true, allowStale: true });
    const hasWarmCache = Boolean(cachedCmp || cachedTpl || cachedAcc);
    if (hasWarmCache) {
      if (cachedAcc?.data?.data) setAccounts(cachedAcc.data.data);
      if (cachedTpl?.data?.data) setTemplates(cachedTpl.data.data);
      if (cachedCmp?.data?.data) setCampaigns(cachedCmp.data.data);
      if (cachedGrp?.data?.data) setGroups(cachedGrp.data.data);
      if (cachedCt?.data?.data) setSampleContacts((cachedCt.data.data || []).slice(0, 20));
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const [aRes, tRes, cRes, gRes, ctRes] = await Promise.all([
        apiRequest('/whatsapp/accounts', { auth: true, fresh: true, ...waClientOpt }).catch(() => ({ data: [] })),
        apiRequest('/message-templates', { auth: true }).catch(() => ({ data: [] })),
        apiRequest('/campaigns', { auth: true, fresh: true }).catch(() => ({ data: [] })),
        apiRequest('/contact-groups', { auth: true }).catch(() => ({ data: [] })),
        apiRequest('/contacts', { auth: true }).catch(() => ({ data: [] })),
      ]);
      const waAccs = aRes.data || [];
      setAccounts(waAccs);
      if (waAccs.length > 0) {
        const activeAcc =
          waAccs.find((a) => a.live_status === 'active' || String(a.status || '').toLowerCase() === 'connected') ||
          waAccs[0];
        setExcelSenderId((prev) => prev || Number(activeAcc.id));
      }
      setTemplates(tRes.data || []);
      setCampaigns(cRes.data || []);
      setGroups(gRes.data || []);
      const cList = ctRes.data || [];
      setSampleContacts(cList.slice(0, 20));
    } catch (err) {
      notifyApiError(err);
    } finally {
      setLoading(false);
    }
  }, [user, activeClientId]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  // Restore Message Campaigns draft from sessionStorage across page refreshes
  const draftStorageKey = user ? `campaigns_draft_${user.id}_${activeClientId || 'platform'}` : null;
  useEffect(() => {
    if (!draftStorageKey || typeof window === 'undefined') return;
    if (draftLoadedKeyRef.current === draftStorageKey) return;
    draftLoadedKeyRef.current = draftStorageKey;
    try {
      const raw = window.sessionStorage.getItem(draftStorageKey);
      if (!raw) return;
      const d = JSON.parse(raw);
      queueMicrotask(() => {
        if (d.activeTab) setActiveTab(d.activeTab);
        if (d.excelSheet) setExcelSheet(d.excelSheet);
        if (d.excelMobileCol !== undefined) setExcelMobileCol(d.excelMobileCol);
        if (typeof d.allowUnresolvedPlaceholders === 'boolean') {
          setAllowUnresolvedPlaceholders(d.allowUnresolvedPlaceholders);
        }
        if (Array.isArray(d.selectedExcelRowNums)) setSelectedExcelRowNums(d.selectedExcelRowNums);
        if (typeof d.excelCampaignName === 'string') setExcelCampaignName(d.excelCampaignName);
        if (d.excelSenderId) setExcelSenderId(d.excelSenderId);
        if (typeof d.excelMessage === 'string') setExcelMessage(d.excelMessage);
        if (d.excelMessageMode) setExcelMessageMode(d.excelMessageMode);
        if (d.excelMessageColumn !== undefined) setExcelMessageColumn(d.excelMessageColumn);
        if (d.scheduleMode) setScheduleMode(d.scheduleMode);
        if (d.mediaAttachment !== undefined) setMediaAttachment(d.mediaAttachment);
      });
    } catch {
      // ignore storage error
    }
  }, [draftStorageKey]);

  useEffect(() => {
    if (!draftStorageKey || typeof window === 'undefined') return;
    if (draftLoadedKeyRef.current !== draftStorageKey) return;
    try {
      window.sessionStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          activeTab,
          excelSheet,
          excelMobileCol,
          allowUnresolvedPlaceholders,
          selectedExcelRowNums,
          excelCampaignName,
          excelSenderId,
          excelMessage,
          excelMessageMode,
          excelMessageColumn,
          scheduleMode,
          mediaAttachment,
        })
      );
    } catch {
      // ignore quota exceeded for oversized spreadsheets
    }
  }, [
    draftStorageKey,
    activeTab,
    excelSheet,
    excelMobileCol,
    allowUnresolvedPlaceholders,
    selectedExcelRowNums,
    excelCampaignName,
    excelSenderId,
    excelMessage,
    excelMessageMode,
    excelMessageColumn,
    scheduleMode,
    mediaAttachment,
  ]);

  // Refresh campaign data when WhatsApp link status or campaign progress changes.
  useEffect(() => {
    if (!user) return;
    const unsubWa = socketClient.subscribe('whatsapp:status', () => {
      clearGetCache('/whatsapp/accounts');
      loadData();
    });
    const unsubCamp = socketClient.subscribe('campaign:progress', () => {
      clearGetCache('/campaigns');
      loadData();
    });
    const unsubDone = socketClient.subscribe('campaign:completed', () => {
      clearGetCache('/campaigns');
      loadData();
    });
    return () => {
      unsubWa();
      unsubCamp();
      unsubDone();
    };
  }, [user, loadData]);

  // Auto-refresh while any campaign is still processing so status flips to COMPLETED automatically.
  useEffect(() => {
    const hasProcessing = campaigns.some((c) => c.status === 'processing');
    if (!hasProcessing) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      loadData();
    }, 5000);
    return () => clearInterval(timer);
  }, [campaigns, loadData]);

  // Wake up right when the earliest scheduled campaign becomes due so the backend catchup runs and updates status.
  useEffect(() => {
    const scheduledTimes = campaigns
      .filter((c) => c.status === 'scheduled' && c.scheduled_at)
      .map((c) => new Date(c.scheduled_at).getTime())
      .filter((ms) => Number.isFinite(ms));
    if (scheduledTimes.length === 0) return;
    const soonestMs = Math.min(...scheduledTimes);
    const delayMs = Math.max(500, Math.min(2_147_483_647, soonestMs - Date.now() + 1000));
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        await apiRequest('/campaigns/process-scheduled', {
          method: 'POST',
          auth: true,
          silentSlow: true,
          timeoutMs: 65_000,
        });
      } catch {
        // ignore transient errors; refresh table either way
      }
      if (!cancelled) {
        clearGetCache('/campaigns');
        loadData();
      }
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [campaigns, loadData]);

  const handlePreviewCampaign = async (rec) => {
    try {
      const res = await apiRequest(`/campaigns/${rec.id}/preview`, { method: 'POST', auth: true });
      const unresolved = res.meta?.unresolvedPlaceholders || [];
      if (unresolved.length > 0) {
        const first = unresolved[0];
        notifyWarning(
          'Missing placeholder data',
          `${first.affectedCount} contacts are missing a value for {${first.placeholder}}.`
        );
      }
      setInspectorIdx(0);
      setCampaignInspector({
        mode: 'preview',
        title: `Message Preview — ${rec.name}`,
        rows: res.data || [],
        campaign: rec,
        unresolvedPlaceholders: unresolved,
      });
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleReportCampaign = async (rec) => {
    try {
      const res = await apiRequest(`/campaigns/${rec.id}/report`, { auth: true });
      setReportSearch('');
      setReportStatusFilter('all');
      setCampaignInspector({
        mode: 'report',
        title: `Delivery Report — ${rec.name}`,
        rows: res.data?.recipients || [],
        campaign: res.data?.campaign || rec,
      });
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleUploadExcelCampaign = async (file, { headerRow = null } = {}) => {
    if (!file) return;
    excelFileRef.current = file;
    setUploadingExcel(true);
    try {
      const parsed = await uploadAndParseExcel(file, { headerRow });
      setExcelSheet(parsed);
      setExcelMobileCol(parsed.mobileColumn || null);
      setAllowUnresolvedPlaceholders(false);
      setSelectedExcelRowNums([]);
      setExcelCampaignName(file.name.replace(/\.(xlsx|csv)$/i, ''));
      notifySuccess('Excel loaded', `Loaded ${parsed.rowCount} recipients from "${parsed.filename}".`);
    } catch (err) {
      triggerFromError(err);
      notifyApiError(err);
    } finally {
      setUploadingExcel(false);
    }
  };

  const renderExcelMessagePreview = (row) => {
    if (!row) return excelMessage;
    const lowerMap = {};
    Object.entries(row).forEach(([k, v]) => {
      lowerMap[String(k).trim().toLowerCase()] = v;
    });
    return excelMessage.replace(/\{([a-zA-Z0-9_ ]+)\}/g, (match, key) => {
      if (row[key] !== undefined && row[key] !== '') return String(row[key]);
      const lower = String(key).trim().toLowerCase();
      if (lowerMap[lower] !== undefined && lowerMap[lower] !== '') return String(lowerMap[lower]);
      return match;
    });
  };

  // Same resolution as renderExcelMessagePreview, but returns React nodes so
  // unresolved {tags} render with a red outline inside the WhatsApp bubble.
  const linkifyPreviewText = (text, keyPrefix = 'lnk') => {
    const str = String(text ?? '');
    if (!str) return null;
    const urlRe = /(https?:\/\/[^\s<]+|www\.[^\s<]+)/gi;
    const parts = [];
    let lastIdx = 0;
    let match;
    while ((match = urlRe.exec(str)) !== null) {
      if (match.index > lastIdx) {
        parts.push(<span key={`${keyPrefix}-t-${lastIdx}`}>{str.slice(lastIdx, match.index)}</span>);
      }
      const rawUrl = match[0];
      const href = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
      parts.push(
        <a
          key={`${keyPrefix}-u-${match.index}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: '#027EB5', textDecoration: 'underline', wordBreak: 'break-all' }}
        >
          {rawUrl}
        </a>
      );
      lastIdx = match.index + rawUrl.length;
    }
    if (lastIdx < str.length) {
      parts.push(<span key={`${keyPrefix}-t-${lastIdx}`}>{str.slice(lastIdx)}</span>);
    }
    return parts.length > 0 ? parts : str;
  };

  const renderExcelPreviewNodes = (row) => {
    if (!row) return linkifyPreviewText(excelMessage, 'raw');
    const lowerMap = {};
    Object.entries(row).forEach(([k, v]) => {
      lowerMap[String(k).trim().toLowerCase()] = v;
    });
    const nodes = [];
    const re = /\{([a-zA-Z0-9_ ]+)\}/g;
    let last = 0;
    let m;
    while ((m = re.exec(excelMessage)) !== null) {
      if (m.index > last) {
        nodes.push(
          <span key={`x${m.index}`}>{linkifyPreviewText(excelMessage.slice(last, m.index), `x${m.index}`)}</span>
        );
      }
      const key = m[1];
      let resolved = '';
      if (row[key] !== undefined && row[key] !== '') resolved = String(row[key]);
      else {
        const lv = lowerMap[String(key).trim().toLowerCase()];
        if (lv !== undefined && lv !== '') resolved = String(lv);
      }
      if (resolved) {
        nodes.push(<span key={`v${m.index}`}>{linkifyPreviewText(resolved, `v${m.index}`)}</span>);
      } else {
        nodes.push(
          <span
            key={`t${m.index}`}
            title="This tag has no matching column in the uploaded Excel file"
            style={{
              color: '#B91C1C',
              borderBottom: '2px solid #EA0038',
              background: 'rgba(234, 0, 56, 0.08)',
              borderRadius: 3,
              padding: '0 2px',
            }}
          >
            {m[0]}
          </span>
        );
      }
      last = m.index + m[0].length;
    }
    if (last < excelMessage.length) {
      nodes.push(<span key={`x${last}`}>{linkifyPreviewText(excelMessage.slice(last), `x${last}`)}</span>);
    }
    return nodes;
  };

  const { malformedTokens, missingTags: missingExcelTags } = findPlaceholderIssues(
    excelMessage,
    excelSheet?.columns || []
  );
  const hasBlockingPlaceholderError =
    malformedTokens.length > 0 || (missingExcelTags.length > 0 && !allowUnresolvedPlaceholders);

  const pollCampaignOutcome = useCallback(
    (campId) => {
      if (!campId) return;
      const checkOnce = async (attempt) => {
        try {
          const rep = await apiRequest(`/campaigns/${campId}/report`, { auth: true, fresh: true });
          const c = rep?.data?.campaign;
          if (!c) return;
          const st = String(c.status || '').toLowerCase();
          if (st === 'processing' && attempt < 4) {
            setTimeout(() => checkOnce(attempt + 1), 2500);
            return;
          }
          clearGetCache('/campaigns');
          await loadData();
          if (st === 'paused') {
            notifyWarning('Campaign paused', c.failure_reason || 'WhatsApp sender disconnected or daily cap reached.');
          } else if (st === 'failed') {
            notifyWarning('Campaign failed', c.failure_reason || 'Message delivery failed. Check Delivery Report.');
          } else if (st === 'completed') {
            notifySuccess('Campaign completed', `${c.sent_count ?? 0}/${c.total_recipients ?? 0} message(s) sent.`);
          }
        } catch {
          // ignore background poll error
        }
      };
      setTimeout(() => checkOnce(1), 2500);
    },
    [loadData]
  );

  const handleSendExcelCampaign = async () => {
    if (!excelSheet?.rows?.length) {
      notifyWarning('Check input', 'Please upload an Excel (.xlsx) or CSV file first.');
      return;
    }
    if (!excelSenderId) {
      notifyWarning('Check input', 'Please select a linked WhatsApp sender first.');
      return;
    }
    const excelSenderAcc = accounts.find((a) => Number(a.id) === Number(excelSenderId));
    const excelSenderLive = String(excelSenderAcc?.live_status || excelSenderAcc?.status || '').toLowerCase();
    if (!excelSenderAcc || !['connected', 'active'].includes(excelSenderLive)) {
      modal.warning({
        title: 'WhatsApp not linked yet',
        content: `"${excelSenderAcc?.label || 'This sender'}" is not connected. Link your WhatsApp number on the WhatsApp page first, then try sending again.`,
        okText: 'OK',
      });
      return;
    }
    if (excelMessageMode === 'column') {
      if (!excelMessageColumn) {
        notifyWarning('Check input', 'Please choose the Excel column containing the full messages.');
        return;
      }
    } else {
      if (!excelMessage.trim()) {
        notifyWarning('Check input', 'Please write the message to send.');
        return;
      }
      if (malformedTokens.length > 0) {
        modal.warning({
          title: 'Malformed placeholder in your message',
          content: `Fix unclosed or invalid placeholders: ${malformedTokens.join(', ')}.`,
          okText: 'Got it',
        });
        return;
      }
      if (missingExcelTags.length > 0 && !allowUnresolvedPlaceholders) {
        modal.warning({
          title: 'Message tags not found in your Excel file',
          content: `Your message uses {${missingExcelTags.join('}, {')}} but the uploaded file has no matching column. Fix the tags or check "Send anyway with blanks".`,
          okText: 'Got it',
        });
        return;
      }
    }

    let scheduledIso = null;
    if (scheduleMode === 'later') {
      const minScheduleMs = new Date().getTime() + 5_000;
      if (!scheduledAtValue || scheduledAtValue.valueOf() < minScheduleMs) {
        notifyWarning('Invalid schedule time', 'Please pick a future date and time.');
        return;
      }
      scheduledIso = scheduledAtValue.toISOString();
    }

    const baseTargetRows =
      selectedExcelRowNums.length > 0
        ? excelSheet.rows.filter((r) => selectedExcelRowNums.includes(r._rowNumber))
        : excelSheet.rows;

    if (excelMessageMode === 'column') {
      const emptyRow = baseTargetRows.find((r) => !String(r[excelMessageColumn] ?? '').trim());
      if (emptyRow) {
        notifyWarning('Empty message cell', `Row ${emptyRow._rowNumber} is missing a message in column "${excelMessageColumn}".`);
        return;
      }
      const tooLongRow = baseTargetRows.find((r) => String(r[excelMessageColumn] ?? '').length > 4096);
      if (tooLongRow) {
        notifyWarning('Message too long', `Row ${tooLongRow._rowNumber} exceeds WhatsApp's 4,096 character limit.`);
        return;
      }
    }

    const targetRows = excelMobileCol
      ? baseTargetRows.map((r) => ({
          ...r,
          mobile_number: r[excelMobileCol] ?? '',
        }))
      : baseTargetRows;

    const excelAccount = accounts.find((a) => Number(a.id) === Number(excelSenderId));
    const isExcelConnected =
      excelAccount &&
      (excelAccount.live_status === 'active' || String(excelAccount.status || '').toLowerCase() === 'connected');
    if (!isExcelConnected) {
      modal.warning({
        title: 'WhatsApp not linked yet',
        content: 'Your WhatsApp sender is currently offline. Reconnect it on the WhatsApp page before sending campaigns.',
        okText: 'OK',
      });
      return;
    }

    setSendingExcel(true);
    try {
      const targetScope = await computeFileTargetScope(
        excelSheet?.filename || excelSheet?.fileName || excelCampaignName.trim() || 'excel',
        excelSheet?.rowCount || targetRows.length
      );
      const { cancelled, result: res } = await withSendVerification(
        {
          purpose: 'campaign_from_excel',
          targetId: null,
          whatsappAccountId: Number(excelSenderId),
          targetScope,
          actionLabel: `${scheduleMode === 'later' ? 'Schedule' : 'Send'} Excel campaign "${excelCampaignName.trim() || 'Excel Broadcast'}" to ${targetRows.length} recipient(s)`,
        },
        (sendVerifyToken) =>
          apiRequest('/campaigns/from-excel', {
            method: 'POST',
            auth: true,
            sendVerifyToken,
            body: {
              name: excelCampaignName.trim() || 'Excel Broadcast',
              whatsappAccountId: Number(excelSenderId),
              ...(targetScope ? { targetScope } : {}),
              ...(excelMessageMode === 'column'
                ? { messageColumn: excelMessageColumn }
                : { messageText: excelMessage }),
              rows: targetRows,
              sendNow: scheduleMode === 'now',
              ...(scheduledIso ? { scheduledAt: scheduledIso } : {}),
              ...(mediaAttachment
                ? {
                    mediaType: mediaAttachment.mediaType,
                    mediaUrl: mediaAttachment.mediaUrl,
                    mediaMime: mediaAttachment.mediaMime,
                    mediaFilename: mediaAttachment.mediaFilename,
                    mediaDurationSec: mediaAttachment.mediaDurationSec,
                  }
                : { mediaType: 'none' }),
            },
          })
      );
      if (cancelled || !res) return;
      const skippedOpted = Number(res.data?.skippedOptedOut || 0);
      const skippedPhone = Number(res.data?.skippedNoPhone || 0);
      if (skippedOpted > 0 || skippedPhone > 0) {
        const parts = [];
        if (skippedOpted > 0) parts.push(`${skippedOpted} opted-out (DND)`);
        if (skippedPhone > 0) parts.push(`${skippedPhone} missing phone`);
        notifyWarning(
          'Queued with skipped rows',
          `Queued ${res.data?.total_recipients ?? targetRows.length} recipient(s). Skipped: ${parts.join(', ')}.`
        );
      } else {
        notifySuccess('Queued', res.message || `Sending to ${targetRows.length} number(s)...`);
      }
      setSelectedExcelRowNums([]);
      await loadData();
      if (res.data?.id) pollCampaignOutcome(res.data.id);
    } catch (err) {
      if (err?.code === 'WHATSAPP_NOT_CONNECTED') {
        modal.warning({
          title: 'WhatsApp not linked yet',
          content: resolveErrorInfo(err).message,
          okText: 'OK',
        });
      } else {
        notifyApiError(err);
      }
    } finally {
      setSendingExcel(false);
    }
  };

  const handleCreateCampaign = async (values) => {
    try {
      const res = await apiRequest('/campaigns', {
        method: 'POST',
        auth: true,
        body: values,
      });
      setCampaignModalOpen(false);
      campaignForm.resetFields();
      notifySuccess('Campaign created', `Campaign created (${res.data.total_recipients} recipients, ${res.data.excludedOptedOut} opted-out excluded).`);
      await loadData();
    } catch (err) {
      notifyApiError(err);
    }
  };

  const handleCampaignAction = async (id, action) => {
    if (actionLockRef.current || isCoolingDown) return;
    actionLockRef.current = true;
    const isSend = action === 'send' || action === 'resume';
    const requiresVerify = action === 'send' || action === 'retry' || action === 'resume';
    if (isSend && !sendIdemKeyRef.current) {
      sendIdemKeyRef.current = newIdempotencyKey();
    }
    try {
      const camp = campaigns.find((c) => Number(c.id) === Number(id));
      let res;
      if (requiresVerify) {
        const purpose =
          action === 'send' ? 'campaign_send' : action === 'retry' ? 'campaign_retry' : 'campaign_resume';
        const actionVerb = action === 'send' ? 'Send' : action === 'retry' ? 'Retry failed recipients for' : 'Resume';
        const out = await withSendVerification(
          {
            purpose,
            targetId: Number(id),
            whatsappAccountId: Number(camp?.whatsapp_account_id),
            actionLabel: `${actionVerb} campaign "${camp?.name || `#${id}`}"`,
          },
          (sendVerifyToken) =>
            apiRequest(`/campaigns/${id}/${action}`, {
              method: 'POST',
              auth: true,
              sendVerifyToken,
              ...(isSend ? { idempotencyKey: sendIdemKeyRef.current } : {}),
            })
        );
        if (out.cancelled) {
          if (isSend) sendIdemKeyRef.current = null;
          return;
        }
        res = out.result;
      } else {
        res = await apiRequest(`/campaigns/${id}/${action}`, {
          method: 'POST',
          auth: true,
        });
      }
      if (isSend) sendIdemKeyRef.current = null;
      notifySuccess('Queued', res.message);
      await loadData();
      if (isSend) pollCampaignOutcome(id);
    } catch (err) {
      if (isSend && err?.status >= 400 && err?.status < 500) {
        sendIdemKeyRef.current = null;
      }
      triggerFromError(err);
      if (err?.code === 'WHATSAPP_NOT_CONNECTED') {
        modal.warning({
          title: 'WhatsApp not linked yet',
          content: resolveErrorInfo(err).message,
          okText: 'OK',
        });
      } else {
        notifyApiError(err);
      }
    } finally {
      actionLockRef.current = false;
    }
  };

  return (
    <AppShell>
      {!campaignsEnabled ? (
        <ModuleDisabledState featureName="Message Campaigns" />
      ) : (
      <PageContainer scrollMode={activeTab === 'campaigns' ? 'table' : 'auto'}>
        {authReady && !user && (
          <Alert
            type="info"
            showIcon
            message="Sign in to manage WhatsApp accounts and campaigns"
            action={
              <Link href="/login">
                <ActionButton size="small">Sign In</ActionButton>
              </Link>
            }
          />
        )}

        <SectionErrorBoundary title="Campaigns" onRetry={loadData}>
          <SettingsTabs
            activeKey={activeTab === 'excel_send' && (!campaignsEnabled || !canSendExcel) ? 'campaigns' : activeTab}
            onChange={(k) => {
              setActiveTab(k);
              if (k === 'campaigns') loadData();
            }}
            tabBarExtraContent={{
              right: (
                <Space size={8} align="center">
                  <ExportDataButton
                    iconOnly
                    tooltipTitle="Export Campaigns"
                    tooltipDescription="Download campaign summaries and delivery counts as Excel or PDF."
                    filename="campaigns"
                    title="Message Campaigns"
                    columns={[
                      { key: 'name', header: 'Campaign Name' },
                      { key: 'status', header: 'Status' },
                      { key: 'total_recipients', header: 'Total' },
                      { key: 'sent_count', header: 'Sent' },
                      { key: 'failed_count', header: 'Failed' },
                    ]}
                    rows={campaigns.map((c) => ({
                      name: c.name,
                      status: c.status,
                      total_recipients: c.total_recipients ?? 0,
                      sent_count: c.sent_count ?? 0,
                      failed_count: c.failed_count ?? 0,
                    }))}
                  />
                  {user && canCampaignAdd && (
                    <IconActionButton
                      variant="primary"
                      icon={<SendOutlined />}
                      title="Send to Contacts"
                      description="Create and launch a new bulk WhatsApp campaign to saved contacts or groups."
                      onClick={() => setCampaignModalOpen(true)}
                    />
                  )}
                </Space>
              ),
            }}
            items={[
              {
                key: 'campaigns',
                label: `Bulk Campaigns (${campaigns.length})`,
                children: (() => {
                  const campStatuses = Array.from(new Set(campaigns.map((c) => String(c.status || '').toLowerCase()).filter(Boolean)));
                  const filteredCampaigns = campaigns.filter((c) => {
                    const q = campaignSearch.trim().toLowerCase();
                    if (q) {
                      const hay = `${c.name || ''} ${c.message_body || ''} ${c.template_name || ''} ${c.account_label || ''}`.toLowerCase();
                      if (!hay.includes(q)) return false;
                    }
                    if (campaignStatusFilter !== 'all' && String(c.status || '').toLowerCase() !== campaignStatusFilter) {
                      return false;
                    }
                    return true;
                  });
                  return (
                    <Space direction="vertical" size={10} style={{ width: '100%' }}>
                      <FilterBar style={{ justifyContent: 'space-between' }}>
                        <Space wrap size={8}>
                          <SearchInput
                            placeholder="Search campaigns..."
                            value={campaignSearch}
                            onChange={(e) => setCampaignSearch(e.target.value)}
                          />
                          <AppSelect
                            value={campaignStatusFilter}
                            onChange={setCampaignStatusFilter}
                            style={{ width: 160 }}
                            options={[
                              { label: 'All Statuses', value: 'all' },
                              ...campStatuses.map((s) => ({ label: s.toUpperCase(), value: s })),
                            ]}
                          />
                        </Space>
                        {user && canCampaignAdd && (
                          <ActionButton size="small" icon={<SendOutlined />} onClick={() => setCampaignModalOpen(true)}>
                            + New Bulk Campaign
                          </ActionButton>
                        )}
                      </FilterBar>
                        <AppTable
                          tableId="campaigns-list"
                          autoHeight
                        size="small"
                        rowKey="id"
                        dataSource={filteredCampaigns}
                      columns={[
                        { title: 'Campaign Name', dataIndex: 'name', render: (n) => <Text strong>{n}</Text> },
                        { title: 'Sent From (Sender)', dataIndex: 'account_label' },
                        { title: 'Message Sent', dataIndex: 'template_name', render: (v) => v || 'Excel Message Column' },
                        {
                          title: 'Receivers',
                          render: (_, rec) => (
                            <span>
                              {rec.sent_count}/{rec.total_recipients} sent
                              {Number(rec.failed_count) > 0 ? ` · ${rec.failed_count} failed` : ''}
                            </span>
                          ),
                        },
                        {
                          title: 'Status',
                          dataIndex: 'status',
                          render: (s) => <StatusTag value={s} color={campaignStatusColor(s)} />,
                        },
                        {
                          title: 'Controls',
                          render: (_, rec) => {
                            const status = rec.status;
                            const isActiveFlow = status === 'pending' || status === 'draft' || status === 'scheduled' || status === 'processing' || status === 'paused';
                            const isDoneStatus = status === 'completed' || status === 'cancelled';
                            const moreItems = [
                              {
                                key: 'preview',
                                icon: <EyeOutlined />,
                                label: 'Preview WhatsApp DM',
                                onClick: () => handlePreviewCampaign(rec),
                              },
                              ...(!isDoneStatus
                                ? [
                                    {
                                      key: 'report',
                                      icon: <BarChartOutlined />,
                                      label: 'Delivery Report',
                                      onClick: () => handleReportCampaign(rec),
                                    },
                                  ]
                                : []),
                              ...(canCampaignSend && Number(rec.failed_count) > 0 && status !== 'cancelled'
                                ? [
                                    {
                                      key: 'retry',
                                      icon: <RedoOutlined />,
                                      label: 'Retry Failed',
                                      onClick: () => handleCampaignAction(rec.id, 'retry'),
                                    },
                                  ]
                                : []),
                              ...(isActiveFlow && canCampaignEdit
                                ? [
                                    { type: 'divider' },
                                    ...(status === 'processing'
                                      ? [
                                          {
                                            key: 'pause',
                                            icon: <PauseCircleOutlined />,
                                            label: 'Pause',
                                            onClick: () => handleCampaignAction(rec.id, 'pause'),
                                          },
                                        ]
                                      : []),
                                    ...(status === 'paused' && canCampaignSend
                                      ? [
                                          {
                                            key: 'resume',
                                            icon: <PlayCircleOutlined />,
                                            label: 'Resume',
                                            onClick: () => handleCampaignAction(rec.id, 'resume'),
                                          },
                                        ]
                                      : []),
                                    ...(status === 'scheduled' && canCampaignSend
                                      ? [
                                          {
                                            key: 'reschedule',
                                            icon: <ClockCircleOutlined />,
                                            label: 'Reschedule',
                                            onClick: () => {
                                              setRescheduleTarget(rec);
                                              setRescheduleAtValue(null);
                                            },
                                          },
                                        ]
                                      : []),
                                    {
                                      key: 'cancel',
                                      danger: true,
                                      icon: <StopOutlined />,
                                      label: 'Cancel Campaign',
                                      onClick: () => handleCampaignAction(rec.id, 'cancel'),
                                    },
                                  ]
                                : []),
                            ];

                            return (
                              <Space size={6}>
                                {(status === 'pending' || status === 'draft' || status === 'scheduled') && (
                                  <IconActionButton
                                    size="small"
                                    variant="primary"
                                    disabled={!canCampaignSend}
                                    disabledReason="Requires campaign send permission."
                                    title="Send Now"
                                    description="Send this campaign immediately via WhatsApp."
                                    aria-label={`Send campaign ${rec.name}`}
                                    icon={<SendOutlined />}
                                    onClick={() => handleCampaignAction(rec.id, 'send')}
                                  />
                                )}
                                {status === 'processing' && (
                                  <IconActionButton
                                    size="small"
                                    disabled={!canCampaignEdit}
                                    disabledReason="Requires campaign edit permission."
                                    title="Pause Campaign"
                                    description="Pause sending remaining messages in this campaign."
                                    icon={<PauseCircleOutlined />}
                                    onClick={() => handleCampaignAction(rec.id, 'pause')}
                                  />
                                )}
                                {status === 'paused' && (
                                  <IconActionButton
                                    size="small"
                                    variant="primary"
                                    disabled={!canCampaignSend}
                                    disabledReason="Requires campaign send permission."
                                    title="Resume Campaign"
                                    description="Resume sending pending messages in this campaign."
                                    icon={<PlayCircleOutlined />}
                                    onClick={() => handleCampaignAction(rec.id, 'resume')}
                                  />
                                )}
                                {(status === 'completed' || status === 'failed' || status === 'paused' || status === 'cancelled') && (
                                  <IconActionButton
                                    size="small"
                                    title="Delivery Report"
                                    description="View sent, failed, and pending recipient details."
                                    icon={<BarChartOutlined />}
                                    onClick={() => handleReportCampaign(rec)}
                                  />
                                )}
                                <IconActionButton
                                  size="small"
                                  icon={<MoreOutlined />}
                                  title="More Actions"
                                  description="Preview, retry failed, reschedule, or cancel this campaign."
                                  aria-label={`More actions for ${rec.name}`}
                                  menu={{ items: moreItems }}
                                />
                              </Space>
                            );
                          },
                        },
                      ]}
                    />
                  </Space>
                  );
                })(),
              },
              campaignsEnabled && canSendExcel
                ? {
                    key: 'excel_send',
                label: (
                  <span>
                    <FileExcelOutlined /> Send from Excel / CSV{excelSheet ? ` (${excelSheet.rowCount})` : ''}
                  </span>
                ),
                children: (() => {
                  const previewRow = excelSheet?.rows?.[previewRowIdx] || excelSheet?.rows?.[0] || null;
                  const previewName = previewRow
                    ? String(previewRow.full_name || previewRow.name || previewRow.Name || previewRow.guest_name || `Row ${previewRow._rowNumber}`)
                    : 'Recipient Name';
                  const previewPhone = previewRow
                    ? String(
                        (excelMobileCol && previewRow[excelMobileCol]) ||
                          previewRow.mobile_number ||
                          previewRow.mobile ||
                          previewRow.phone ||
                          previewRow.phone_number ||
                          previewRow.Phone ||
                          previewRow.Mobile ||
                          'Phone from Excel'
                      )
                    : '+91 98765 43210';
                  const senderAcc = accounts.find((a) => Number(a.id) === Number(excelSenderId));
                  const filteredRows = (excelSheet?.rows || []).filter((r) => {
                    const q = excelSearch.trim().toLowerCase();
                    if (!q) return true;
                    return Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q));
                  });

                  return (
                    <Row gutter={[24, 24]} align="top">
                      <Col xs={24} lg={11} style={{ minWidth: 0 }}>
                        <Space direction="vertical" size={16} style={{ width: '100%' }}>
                          <div className="inset">
                            <Text strong style={{ display: 'block', marginBottom: 10 }}>
                              1. Upload Excel (.xlsx) or CSV
                            </Text>
                            <Space wrap size={10}>
                              <ExcelUploadButton
                                className="button button--primary"
                                label={excelSheet ? `${excelSheet.filename} (${excelSheet.rowCount})` : 'Upload Excel / CSV'}
                                onFileSelected={handleUploadExcelCampaign}
                                disabled={!user || !canCampaignSend}
                              />
                              {excelSheet && (
                                <AppButton
                                  danger
                                  size="large"
                                  icon={<DeleteOutlined />}
                                  onClick={() => {
                                    excelFileRef.current = null;
                                    setExcelSheet(null);
                                    setExcelMobileCol(null);
                                    setAllowUnresolvedPlaceholders(false);
                                    setSelectedExcelRowNums([]);
                                    setPreviewRowIdx(0);
                                    setExcelSearch('');
                                  }}
                                >
                                  Remove File
                                </AppButton>
                              )}
                            </Space>
                            {excelSheet && (
                              <ExcelHeaderNotice
                                headerRow={excelSheet.headerRow || 1}
                                skippedRows={excelSheet.skippedRows || []}
                                headers={excelSheet.columns || []}
                                mobileColumn={excelMobileCol}
                                loading={uploadingExcel}
                                onChangeHeaderRow={(nextRow) => {
                                  if (excelFileRef.current) {
                                    handleUploadExcelCampaign(excelFileRef.current, { headerRow: nextRow });
                                  }
                                }}
                                onChangeMobileColumn={setExcelMobileCol}
                              />
                            )}
                            <Text style={{ fontSize: 12.5, color: 'var(--neu-muted)', display: 'block', marginTop: 8 }}>
                              Include a phone column (<code>phone</code> / <code>mobile_number</code>) and any personalization columns (e.g. <code>name</code>).
                            </Text>
                          </div>

                          <Row gutter={12}>
                            <Col xs={24} sm={12}>
                              <Text strong style={{ display: 'block', marginBottom: 6 }}>2. Send From</Text>
                              <AppSelect
                                style={{ width: '100%' }}
                                placeholder="Pick active sender..."
                                value={excelSenderId}
                                onChange={(v) => setExcelSenderId(v)}
                                options={whatsappSenderOptions(accounts)}
                              />
                            </Col>
                            <Col xs={24} sm={12}>
                              <Text strong style={{ display: 'block', marginBottom: 6 }}>3. Campaign Name</Text>
                              <AppInput
                                value={excelCampaignName}
                                onChange={(e) => setExcelCampaignName(e.target.value)}
                                placeholder="e.g. Birthday Wishes"
                              />
                            </Col>
                          </Row>

                          <div>
                            <Text strong style={{ display: 'block', marginBottom: 8 }}>
                              4. Quick Text Templates
                            </Text>
                            <Space wrap size={[8, 8]}>
                              {QUICK_EXCEL_TEMPLATES.map((tpl) => (
                                <AppButton
                                  key={tpl.key}
                                  size="middle"
                                  type={excelMessage === tpl.body ? 'primary' : 'default'}
                                  onClick={() => {
                                    setExcelMessage(tpl.body);
                                    if (!excelCampaignName.trim()) setExcelCampaignName(tpl.label);
                                  }}
                                >
                                  {tpl.label}
                                </AppButton>
                              ))}
                              {templates
                                .filter((tpl) => !String(tpl.name || '').endsWith('(Excel)'))
                                .map((tpl) => (
                                <AppButton
                                  key={`saved-${tpl.id}`}
                                  size="middle"
                                  type={excelMessage === tpl.body ? 'primary' : 'default'}
                                  onClick={() => setExcelMessage(tpl.body)}
                                >
                                  {tpl.name}
                                </AppButton>
                              ))}
                            </Space>
                          </div>

                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                              <Text strong>
                                5. Customize Message
                              </Text>
                              <Radio.Group
                                size="small"
                                value={excelMessageMode}
                                onChange={(e) => setExcelMessageMode(e.target.value)}
                              >
                                <Radio.Button value="template">Template + Tags</Radio.Button>
                                <Radio.Button value="column">Message Column (Full Text)</Radio.Button>
                              </Radio.Group>
                            </div>
                            {excelMessageMode === 'column' ? (
                              <Space direction="vertical" size={8} style={{ width: '100%', marginBottom: 8 }}>
                                <AppSelect
                                  style={{ width: '100%' }}
                                  placeholder="Select Excel column containing full messages..."
                                  value={excelMessageColumn}
                                  onChange={setExcelMessageColumn}
                                  options={(excelSheet?.columns || []).map((c) => ({ label: c, value: c }))}
                                />
                                {excelMessageColumn && excelSheet?.rows?.length > 0 && (
                                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10 }}>
                                    <Text type="secondary" style={{ fontSize: 11.5, display: 'block', marginBottom: 4 }}>
                                      First 3 rows preview ({excelMessageColumn}):
                                    </Text>
                                    {excelSheet.rows.slice(0, 3).map((r) => (
                                      <div key={r._rowNumber} style={{ fontSize: 12, marginBottom: 4 }}>
                                        <Text strong>Row {r._rowNumber}:</Text>{' '}
                                        {String(r[excelMessageColumn] ?? '').trim() || <StatusTag value="Empty" label="Empty" color="red" />}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </Space>
                            ) : (
                              <>
                            {excelSheet?.columns?.length > 0 && (
                              <div
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  gap: 8,
                                  marginBottom: 10,
                                  maxHeight: 96,
                                  overflowY: 'auto',
                                  padding: '2px 0',
                                }}
                              >
                                {excelSheet.columns.map((col) => (
                                  <AppButton
                                    key={col}
                                    type="default"
                                    htmlType="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => insertExcelTagAtCursor(`{${col}}`)}
                                    style={{
                                      border: '1px solid rgba(123, 104, 238, 0.35)',
                                      background: 'rgba(123, 104, 238, 0.08)',
                                      color: '#5B4BC4',
                                      borderRadius: 999,
                                      padding: '4px 12px',
                                      fontSize: 12.5,
                                      fontWeight: 600,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    +{`{${col}}`}
                                  </AppButton>
                                ))}
                              </div>
                            )}
                            <AppInput.TextArea
                              ref={excelMsgRef}
                              rows={4}
                              status={hasBlockingPlaceholderError ? 'error' : undefined}
                              value={excelMessage}
                              onChange={(e) => {
                                excelCursorRef.current = { start: e.target.selectionStart, end: e.target.selectionEnd };
                                setExcelMessage(e.target.value);
                                setAllowUnresolvedPlaceholders(false);
                              }}
                              onSelect={(e) => {
                                excelCursorRef.current = { start: e.target.selectionStart, end: e.target.selectionEnd };
                              }}
                              onClick={(e) => {
                                excelCursorRef.current = { start: e.target.selectionStart, end: e.target.selectionEnd };
                              }}
                              onKeyUp={(e) => {
                                excelCursorRef.current = { start: e.target.selectionStart, end: e.target.selectionEnd };
                              }}
                              placeholder="Pick a quick template above or write your message using {column} tags..."
                              style={{ borderRadius: 8, resize: 'none' }}
                            />
                            <div
                              style={{
                                marginTop: 8,
                                minHeight: 54,
                                padding: '8px 12px',
                                borderRadius: 8,
                                background: (malformedTokens.length > 0 || missingExcelTags.length > 0) ? '#FEF2F2' : 'transparent',
                                border: (malformedTokens.length > 0 || missingExcelTags.length > 0) ? '1px solid #FECACA' : '1px solid transparent',
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: 8,
                                transition: 'background-color 150ms ease, border-color 150ms ease',
                              }}
                            >
                              {(malformedTokens.length > 0 || missingExcelTags.length > 0) ? (
                                <>
                                  <ExclamationCircleOutlined style={{ color: '#DC2626', marginTop: 3, flexShrink: 0 }} />
                                  <div style={{ fontSize: 12.5, lineHeight: 1.5, color: '#991B1B', minWidth: 0 }}>
                                    {malformedTokens.length > 0 && (
                                      <div>
                                        Malformed / unclosed placeholder{malformedTokens.length > 1 ? 's' : ''}:{' '}
                                        {malformedTokens.map((t) => (
                                          <StatusTag key={t} value={t} label={t} color="error" style={{ marginInline: 2, fontFamily: 'monospace' }} />
                                        ))}
                                        — close or remove braces to send.
                                      </div>
                                    )}
                                    {missingExcelTags.length > 0 && (
                                      <div style={{ marginTop: malformedTokens.length > 0 ? 4 : 0 }}>
                                        Missing Excel column{missingExcelTags.length > 1 ? 's' : ''} for{' '}
                                        {missingExcelTags.map((t) => (
                                          <StatusTag key={t} value={`{${t}}`} label={`{${t}}`} color="error" style={{ marginInline: 2, fontFamily: 'monospace' }} />
                                        ))}
                                        — fix or allow sending with blanks.
                                        {malformedTokens.length === 0 && (
                                          <div style={{ marginTop: 4 }}>
                                            <Checkbox
                                              checked={allowUnresolvedPlaceholders}
                                              onChange={(e) => setAllowUnresolvedPlaceholders(e.target.checked)}
                                            >
                                              <span style={{ fontSize: 12, color: '#7F1D1D' }}>
                                                Send anyway with blanks
                                              </span>
                                            </Checkbox>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {excelSheet?.columns?.length > 0 && (
                                      <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                                        <span style={{ color: '#7F1D1D', fontSize: 11.5 }}>Valid tags:</span>
                                        {excelSheet.columns.slice(0, 6).map((col) => (
                                          <StatusTag
                                            key={col}
                                            value={`+${col}`}
                                            label={`+${col}`}
                                            color="default"
                                            style={{ cursor: 'pointer', margin: 0, fontSize: 11 }}
                                            onClick={() => insertExcelTagAtCursor(`{${col}}`)}
                                          />
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </>
                              ) : (
                                <Text type="secondary" style={{ fontSize: 12 }}>
                                  Use {'{column}'} tags matching your uploaded sheet headers.
                                </Text>
                              )}
                            </div>
                              </>
                            )}
                          </div>

                          {/* Media Attachment (Item 5) */}
                          <div>
                            <Text strong style={{ display: 'block', marginBottom: 6 }}>
                              6. Attach Media (Optional — Image, Video &le;30s, Audio &le;30s)
                            </Text>
                            <input
                              ref={mediaInputRef}
                              type="file"
                              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/x-m4a"
                              style={{ display: 'none' }}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                const isImg = file.type.startsWith('image/');
                                const isVid = file.type.startsWith('video/');
                                const isAud = file.type.startsWith('audio/');
                                if (!isImg && !isVid && !isAud) {
                                  notifyWarning('Unsupported file', 'Choose a JPEG/PNG/WebP image, MP4/WebM/MOV video, or MP3/M4A/OGG/WAV audio.');
                                  return;
                                }
                                if (isImg && file.size > 5 * 1024 * 1024) {
                                  notifyWarning('Image too large', 'Max image size is 5 MB.');
                                  return;
                                }
                                if ((isVid || isAud) && file.size > 16 * 1024 * 1024) {
                                  notifyWarning('Media too large', 'Max video/audio size is 16 MB.');
                                  return;
                                }
                                let durationSec = null;
                                if (isVid || isAud) {
                                  const objUrl = URL.createObjectURL(file);
                                  try {
                                    durationSec = await new Promise((resolve, reject) => {
                                      const el = document.createElement(isVid ? 'video' : 'audio');
                                      el.preload = 'metadata';
                                      el.onloadedmetadata = () => resolve(el.duration);
                                      el.onerror = () => reject(new Error('Could not read media duration'));
                                      el.src = objUrl;
                                    });
                                  } catch {
                                    URL.revokeObjectURL(objUrl);
                                    notifyWarning('Invalid media', 'Could not read video/audio metadata.');
                                    return;
                                  }
                                  URL.revokeObjectURL(objUrl);
                                  if (Number(durationSec) > 30) {
                                    notifyWarning('Too long', `Duration is ${Math.ceil(durationSec)}s. Audio and video must be 30 seconds or shorter.`);
                                    return;
                                  }
                                }
                                setUploadingMedia(true);
                                try {
                                  let uploadedData = null;
                                  if (file.size > 4 * 1024 * 1024) {
                                    // Bypass Vercel 4.5 MB serverless body limit via signed direct Cloudinary upload
                                    const sigRes = await apiRequest('/campaigns/media/signature', {
                                      method: 'POST',
                                      auth: true,
                                      body: { mime: file.type, size: file.size },
                                    });
                                    const sig = sigRes?.data || {};
                                    const cloudFd = new FormData();
                                    cloudFd.append('file', file);
                                    cloudFd.append('api_key', sig.apiKey);
                                    cloudFd.append('timestamp', String(sig.timestamp));
                                    cloudFd.append('signature', sig.signature);
                                    cloudFd.append('folder', sig.folder);
                                    cloudFd.append('public_id', sig.publicId);
                                    const cloudResp = await fetch(
                                      `https://api.cloudinary.com/v1_1/${encodeURIComponent(sig.cloudName)}/${encodeURIComponent(sig.resourceType)}/upload`,
                                      { method: 'POST', body: cloudFd }
                                    );
                                    const cloudJson = await cloudResp.json();
                                    if (!cloudResp.ok || !cloudJson?.secure_url) {
                                      throw new Error(cloudJson?.error?.message || 'Direct media upload failed.');
                                    }
                                    uploadedData = {
                                      mediaType: sig.mediaType,
                                      mediaUrl: cloudJson.secure_url,
                                      mediaMime: file.type,
                                      mediaFilename: file.name,
                                      mediaDurationSec: cloudJson.duration ?? (durationSec !== null ? Number(durationSec.toFixed(1)) : null),
                                    };
                                  } else {
                                    const fd = new FormData();
                                    fd.append('media', file);
                                    const upRes = await apiUpload('/campaigns/media', fd);
                                    uploadedData = {
                                      ...(upRes.data || {}),
                                      mediaDurationSec: upRes.data?.mediaDurationSec ?? (durationSec !== null ? Number(durationSec.toFixed(1)) : null),
                                    };
                                  }
                                  setMediaAttachment(uploadedData);
                                  notifySuccess('Media attached', file.name);
                                } catch (err) {
                                  notifyApiError(err);
                                } finally {
                                  setUploadingMedia(false);
                                }
                              }}
                            />
                            <Space wrap size={8}>
                              <AppButton
                                icon={<PaperClipOutlined />}
                                loading={uploadingMedia}
                                onClick={() => mediaInputRef.current?.click()}
                              >
                                {mediaAttachment ? 'Replace Media' : 'Attach Image / Video / Audio'}
                              </AppButton>
                              {mediaAttachment && (
                                <>
                                  <StatusTag
                                    color="purple"
                                    value={`${mediaAttachment.mediaType.toUpperCase()}: ${mediaAttachment.mediaFilename}${mediaAttachment.mediaDurationSec ? ` (${Math.round(mediaAttachment.mediaDurationSec)}s / 30s max)` : ''}`}
                                    label={`${mediaAttachment.mediaType.toUpperCase()}: ${mediaAttachment.mediaFilename}${mediaAttachment.mediaDurationSec ? ` (${Math.round(mediaAttachment.mediaDurationSec)}s / 30s max)` : ''}`}
                                  />
                                  <AppButton size="small" danger onClick={() => setMediaAttachment(null)}>
                                    Remove
                                  </AppButton>
                                </>
                              )}
                            </Space>
                          </div>

                          {/* Schedule Toggle (Item 4) */}
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
                              <Text strong>7. Delivery Timing</Text>
                              <Radio.Group size="small" value={scheduleMode} onChange={(e) => setScheduleMode(e.target.value)}>
                                <Radio.Button value="now">Send Now</Radio.Button>
                                <Radio.Button value="later">Schedule for Later</Radio.Button>
                              </Radio.Group>
                            </div>
                            {scheduleMode === 'later' && (
                              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                                <DatePicker
                                  showTime
                                  needConfirm={false}
                                  style={{ width: '100%' }}
                                  value={scheduledAtValue}
                                  onChange={setScheduledAtValue}
                                  disabledDate={(cur) => cur && cur.valueOf() < Date.now() - 86_400_000}
                                  placeholder="Pick future date & time..."
                                />
                                <Text type="secondary" style={{ fontSize: 11.5 }}>
                                  Timezone: {typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'Local'}
                                </Text>
                              </Space>
                            )}
                          </div>

                          <AppButton
                            type="primary"
                            size="large"
                            icon={scheduleMode === 'later' ? <ClockCircleOutlined /> : <SendOutlined />}
                            loading={sendingExcel}
                            disabled={
                              !canCampaignSend ||
                              !excelSheet?.rows?.length ||
                              !excelSenderId ||
                              (excelMessageMode === 'column' ? !excelMessageColumn : !excelMessage.trim() || hasBlockingPlaceholderError)
                            }
                            onClick={handleSendExcelCampaign}
                            block
                            style={{ height: 48, fontSize: 15, fontWeight: 600 }}
                          >
                            {scheduleMode === 'later'
                              ? `Schedule for ${selectedExcelRowNums.length > 0 ? selectedExcelRowNums.length : excelSheet?.rowCount || 0} Numbers`
                              : selectedExcelRowNums.length > 0
                                ? `Send to Selected (${selectedExcelRowNums.length})`
                                : `Send to All ${excelSheet?.rowCount || 0} Numbers`}
                          </AppButton>
                        </Space>
                      </Col>

                      <Col xs={24} lg={13} style={{ minWidth: 0, position: 'sticky', top: 16, alignSelf: 'flex-start' }}>
                        <Space direction="vertical" size={16} style={{ width: '100%' }}>
                          <Text strong style={{ fontSize: 15 }}>
                            Live Preview — exactly what each recipient will receive
                          </Text>
                          {/* Replicated Single-User WhatsApp DM Preview */}
                          <div
                            style={{
                              borderRadius: 16,
                              overflow: 'hidden',
                              border: '1px solid rgba(0,0,0,0.08)',
                              boxShadow: '0 8px 24px rgba(0,0,0,0.08)',
                            }}
                          >
                            <div
                              style={{
                                background: '#075E54',
                                color: '#FFFFFF',
                                padding: '12px 16px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 12,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                                <div
                                  style={{
                                    width: 36,
                                    height: 36,
                                    borderRadius: '50%',
                                    background: 'rgba(255,255,255,0.2)',
                                    display: 'grid',
                                    placeItems: 'center',
                                    fontWeight: 700,
                                    flexShrink: 0,
                                  }}
                                >
                                  {previewName.charAt(0).toUpperCase()}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 700, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {previewName}
                                  </div>
                                  <div style={{ fontSize: 12, opacity: 0.85 }}>
                                    {previewPhone} {senderAcc ? `· via ${senderAcc.label}` : ''}
                                  </div>
                                </div>
                              </div>
                              {excelSheet?.rows?.length > 1 && (
                                <Space size={6}>
                                  <AppButton
                                    size="small"
                                    icon={<LeftOutlined />}
                                    disabled={previewRowIdx <= 0}
                                    onClick={() => setPreviewRowIdx((i) => Math.max(0, i - 1))}
                                  />
                                  <Text style={{ color: '#FFFFFF', fontSize: 12 }}>
                                    {previewRowIdx + 1} / {excelSheet.rows.length}
                                  </Text>
                                  <AppButton
                                    size="small"
                                    icon={<RightOutlined />}
                                    disabled={previewRowIdx >= excelSheet.rows.length - 1}
                                    onClick={() => setPreviewRowIdx((i) => Math.min(excelSheet.rows.length - 1, i + 1))}
                                  />
                                </Space>
                              )}
                            </div>

                            <div
                              style={{
                                background: '#EFEAE2',
                                padding: '22px 20px',
                                minHeight: 140,
                                display: 'flex',
                                justifyContent: 'flex-end',
                                alignItems: 'flex-end',
                              }}
                            >
                              <div
                                style={{
                                  width: mediaAttachment ? '100%' : undefined,
                                  maxWidth: mediaAttachment ? 340 : '82%',
                                  background: '#D9FDD3',
                                  color: '#111B21',
                                  padding: mediaAttachment ? '8px 8px 8px' : '10px 14px 8px',
                                  borderRadius: '12px 2px 12px 12px',
                                  boxShadow: '0 1px 2px rgba(0,0,0,0.14)',
                                  fontSize: 14.5,
                                  lineHeight: 1.45,
                                  whiteSpace: 'pre-wrap',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {mediaAttachment && (
                                  <div style={{ marginBottom: 8 }}>
                                    {mediaAttachment.mediaType === 'image' && (
                                      // eslint-disable-next-line @next/next/no-img-element
                                      <img
                                        src={mediaAttachment.mediaUrl}
                                        alt={mediaAttachment.mediaFilename || 'Attachment'}
                                        style={{ width: '100%', maxHeight: 210, objectFit: 'cover', borderRadius: 8, display: 'block' }}
                                      />
                                    )}
                                    {mediaAttachment.mediaType === 'video' && (
                                      <video
                                        src={mediaAttachment.mediaUrl}
                                        controls
                                        style={{ width: '100%', maxHeight: 210, borderRadius: 8, display: 'block', background: '#000' }}
                                      />
                                    )}
                                    {mediaAttachment.mediaType === 'audio' && (
                                      <audio src={mediaAttachment.mediaUrl} controls style={{ width: '100%' }} />
                                    )}
                                  </div>
                                )}
                                <div style={{ padding: mediaAttachment ? '0 4px' : 0 }}>
                                {excelMessageMode === 'column'
                                  ? (excelMessageColumn && previewRow?.[excelMessageColumn]
                                      ? linkifyPreviewText(String(previewRow[excelMessageColumn]), 'col')
                                      : <span style={{ color: '#667781', fontStyle: 'italic' }}>Choose a message column to preview...</span>)
                                  : excelMessage.trim()
                                    ? renderExcelPreviewNodes(previewRow)
                                    : <span style={{ color: '#667781', fontStyle: 'italic' }}>Select a template or type a message to preview how it looks in WhatsApp DM...</span>}
                                <div
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'flex-end',
                                    alignItems: 'center',
                                    gap: 4,
                                    marginTop: 4,
                                    fontSize: 11,
                                    color: '#667781',
                                  }}
                                >
                                  <span>Now</span>
                                  <span style={{ color: '#53BDEB', fontWeight: 700 }}>✓✓</span>
                                </div>
                                </div>
                              </div>
                            </div>
                          </div>

                          <AppInput
                            allowClear
                            prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
                            placeholder="Search recipients & click any row to preview their DM..."
                            value={excelSearch}
                            onChange={(e) => setExcelSearch(e.target.value)}
                          />
                            <AppTable
                              tableId="campaigns-excel-rows"
                              size="small"
                              rowKey="_rowNumber"
                              scroll={{ x: 'max-content' }}
                              pagination={{ pageSize: 8, showSizeChanger: true, pageSizeOptions: ['8', '20', '50', '100'] }}
                              rowSelection={{
                                selectedRowKeys: selectedExcelRowNums,
                                onChange: (keys) => setSelectedExcelRowNums(keys),
                              }}
                              onRow={(rec) => {
                                const globalIdx = (excelSheet?.rows || []).findIndex((r) => r._rowNumber === rec._rowNumber);
                                return {
                                  onClick: () => {
                                    if (globalIdx >= 0) setPreviewRowIdx(globalIdx);
                                  },
                                  style: {
                                    cursor: 'pointer',
                                    background: globalIdx === previewRowIdx ? 'rgba(123, 104, 238, 0.1)' : undefined,
                                  },
                                };
                              }}
                              dataSource={filteredRows}
                              columns={[
                                { title: 'Row', dataIndex: '_rowNumber', width: 64, fixed: 'left' },
                                ...(excelSheet?.columns || []).map((c) => ({
                                  title: c,
                                  dataIndex: c,
                                  width: 140,
                                  ellipsis: true,
                                })),
                              ]}
                            />
                        </Space>
                      </Col>
                    </Row>
                    );
                  })(),
                }
                : null,
            ].filter(Boolean)}
          />
        </SectionErrorBoundary>
      </PageContainer>
      )}
      <FormModal forceRender open={campaignModalOpen} onCancel={() => setCampaignModalOpen(false)} onOk={() => campaignForm.submit()} title="Send a WhatsApp Campaign" okText="Create Campaign">
        <AppForm form={campaignForm} layout="vertical" onFinish={handleCreateCampaign}>
          <AppForm.Item label="Campaign Name" name="name" rules={[{ required: true, message: 'Enter a campaign name' }]}>
            <AppInput placeholder="e.g. Voter Reminder" />
          </AppForm.Item>
          <AppForm.Item label="Send From (Your Linked WhatsApp)" name="whatsappAccountId" rules={[{ required: true, message: 'Select a sender WhatsApp account' }]}>
            <AppSelect
              placeholder="Choose sender..."
              options={whatsappSenderOptions(accounts)}
            />
          </AppForm.Item>
          <AppForm.Item
            label="Message to Send"
            name="messageTemplateId"
            rules={[{ required: true, message: 'Select a message template' }]}
            extra={
              <span>
                Manage or create templates in{' '}
                <Link href="/settings">Settings → Message Templates</Link>.
              </span>
            }
          >
            <AppSelect placeholder="Choose message template..." options={templates.map((t) => ({ value: Number(t.id), label: t.name }))} />
          </AppForm.Item>
          <AppForm.Item
            label="Target Contact Group (optional)"
            name="contactGroupId"
            extra={
              <span>
                Select a group created in{' '}
                <Link href="/contacts">Contacts &amp; Groups → Contact Groups</Link>, or pick specific receivers below.
              </span>
            }
          >
            <AppSelect
              allowClear
              placeholder="All allowed contacts (or pick a Contact Group)"
              options={groups.map((g) => ({ value: Number(g.id), label: `${g.name} (${g.member_count})` }))}
            />
          </AppForm.Item>
          <AppForm.Item label="Or Pick Specific Receivers" name="contactIds">
            <AppSelect
              mode="multiple"
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Optional: select specific people to receive this..."
              options={sampleContacts
                .filter((c) => !c.is_opted_out)
                .map((c) => ({
                  value: Number(c.id),
                  label: `${c.full_name} (${formatDisplayPhone(c.mobile_number) || c.mobile_number})`,
                }))}
            />
          </AppForm.Item>
        </AppForm>
      </FormModal>
      <FormModal
        open={Boolean(campaignInspector)}
        width={880}
        onCancel={() => setCampaignInspector(null)}
        footer={[
          <AppButton key="close" type="primary" onClick={() => setCampaignInspector(null)}>
            Close
          </AppButton>,
        ]}
        title={campaignInspector?.title || 'Campaign Details'}
      >
        {campaignInspector && campaignInspector.mode === 'preview' ? (
          (() => {
            const rows = campaignInspector.rows || [];
            const activeRow = rows[inspectorIdx] || rows[0] || null;
            return (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {rows.length === 0 ? (
                  <Alert type="info" showIcon message="No recipients found for this campaign." />
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text type="secondary">
                        Recipient {inspectorIdx + 1} of {rows.length}: <strong>{activeRow.full_name}</strong> ({activeRow.mobile_number})
                      </Text>
                      <Space>
                        <AppButton size="small" disabled={inspectorIdx <= 0} onClick={() => setInspectorIdx((i) => Math.max(0, i - 1))}>
                          Previous
                        </AppButton>
                        <AppButton size="small" disabled={inspectorIdx >= rows.length - 1} onClick={() => setInspectorIdx((i) => Math.min(rows.length - 1, i + 1))}>
                          Next
                        </AppButton>
                      </Space>
                    </div>
                    <div
                      style={{
                        borderRadius: 14,
                        overflow: 'hidden',
                        border: '1px solid rgba(15, 23, 42, 0.08)',
                        background: '#EFEAE2',
                      }}
                    >
                      <div
                        style={{
                          background: '#075E54',
                          color: '#fff',
                          padding: '10px 14px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>{activeRow.full_name || 'Recipient'}</div>
                          <div style={{ fontSize: 11.5, opacity: 0.85 }}>{activeRow.mobile_number}</div>
                        </div>
                        <StatusTag color="green" value="WhatsApp Preview" label="WhatsApp Preview" style={{ margin: 0 }} />
                      </div>
                      <div style={{ padding: '18px 16px', minHeight: 120, display: 'flex', justifyContent: 'flex-end' }}>
                        <div
                          style={{
                            maxWidth: '82%',
                            background: '#DCF8C6',
                            color: '#111B21',
                            padding: '10px 14px',
                            borderRadius: '12px 12px 2px 12px',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
                            whiteSpace: 'pre-wrap',
                            fontSize: 14,
                            lineHeight: 1.5,
                          }}
                        >
                          {activeRow.rendered_message}
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </Space>
            );
          })()
        ) : campaignInspector && (() => {
          const reportRows = campaignInspector.rows || [];
          const reportStatuses = Array.from(new Set(reportRows.map((r) => String(r.status || 'pending').toLowerCase()).filter(Boolean)));
          const filteredReportRows = reportRows.filter((r) => {
            const q = reportSearch.trim().toLowerCase();
            if (q) {
              const hay = `${r.full_name || ''} ${r.mobile_number || ''} ${r.error_message || ''}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            if (reportStatusFilter !== 'all' && String(r.status || 'pending').toLowerCase() !== reportStatusFilter) {
              return false;
            }
            return true;
          });
          return (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {campaignInspector.campaign?.failure_reason && (
              <Alert
                type={campaignInspector.campaign?.status === 'failed' ? 'error' : 'warning'}
                showIcon
                message={campaignInspector.campaign.failure_reason}
              />
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <Text>
                Total recipients: <strong>{campaignInspector.campaign?.total_recipients ?? reportRows.length}</strong> · Sent:{' '}
                <strong>{campaignInspector.campaign?.sent_count ?? 0}</strong> · Failed:{' '}
                <strong>{campaignInspector.campaign?.failed_count ?? 0}</strong>
              </Text>
              <Space wrap size={8}>
                <AppInput
                  allowClear
                  size="small"
                  prefix={<SearchOutlined />}
                  placeholder="Search recipient or mobile..."
                  value={reportSearch}
                  onChange={(e) => setReportSearch(e.target.value)}
                  style={{ width: 220 }}
                />
                <AppSelect
                  size="small"
                  value={reportStatusFilter}
                  onChange={setReportStatusFilter}
                  style={{ width: 145 }}
                  options={[
                    { label: 'All Statuses', value: 'all' },
                    ...reportStatuses.map((s) => ({ label: s.toUpperCase(), value: s })),
                  ]}
                />
              </Space>
            </div>
              <AppTable
                tableId="campaigns-delivery-report"
                size="small"
                rowKey={(r) => r.id || `${r.contact_id ?? 'x'}-${r.mobile_number ?? ''}`}
                pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                dataSource={filteredReportRows}
                columns={[
                  { title: 'Recipient', dataIndex: 'full_name' },
                  { title: 'Mobile', dataIndex: 'mobile_number', render: (m) => <Text code>{m}</Text> },
                  {
                    title: 'Status',
                    dataIndex: 'status',
                    render: (s) => (
                      <StatusTag value={s || 'pending'} color={deliveryStatusColor(s)} />
                    ),
                  },
                  {
                    title: 'Failure Reason',
                    dataIndex: 'failure_reason',
                    render: (reason, rec) => {
                      const msg = reason || rec.error_message;
                      if (!msg) return <Text type="secondary">—</Text>;
                      return <Text type="danger" style={{ fontSize: 12.5 }}>{msg}</Text>;
                    },
                  },
                  {
                    title: 'Rendered Message',
                    dataIndex: 'rendered_message',
                    render: (msg) => <Text style={{ whiteSpace: 'pre-wrap' }}>{msg}</Text>,
                  },
                ]}
              />
          </Space>
          );
        })()}
      </FormModal>

      <FormModal
        open={Boolean(rescheduleTarget)}
        title={rescheduleTarget ? `Reschedule: ${rescheduleTarget.name}` : 'Reschedule Campaign'}
        onCancel={() => setRescheduleTarget(null)}
        okText="Save Schedule"
        onOk={async () => {
          if (!rescheduleAtValue || rescheduleAtValue.valueOf() < Date.now() + 5_000) {
            notifyWarning('Invalid schedule time', 'Please pick a future date and time.');
            return;
          }
          try {
            const { cancelled } = await withSendVerification(
              {
                purpose: 'campaign_reschedule',
                targetId: Number(rescheduleTarget.id),
                whatsappAccountId: Number(rescheduleTarget.whatsapp_account_id),
                actionLabel: `Reschedule campaign "${rescheduleTarget.name}"`,
              },
              (sendVerifyToken) =>
                apiRequest(`/campaigns/${rescheduleTarget.id}/schedule`, {
                  method: 'PATCH',
                  auth: true,
                  sendVerifyToken,
                  body: { scheduledAt: rescheduleAtValue.toISOString() },
                })
            );
            if (cancelled) return;
            notifySuccess('Rescheduled', 'Campaign schedule updated.');
            setRescheduleTarget(null);
            await loadData();
          } catch (err) {
            notifyApiError(err);
          }
        }}
      >
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Text type="secondary">
            Pick a new future date &amp; time ({typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'Local'}).
          </Text>
          <DatePicker
            showTime
            needConfirm={false}
            style={{ width: '100%' }}
            value={rescheduleAtValue}
            onChange={setRescheduleAtValue}
            disabledDate={(cur) => cur && cur.valueOf() < Date.now() - 86_400_000}
          />
        </Space>
      </FormModal>
      <SendVerifyModal {...sendVerifyModalProps} />
    </AppShell>
  );
}
