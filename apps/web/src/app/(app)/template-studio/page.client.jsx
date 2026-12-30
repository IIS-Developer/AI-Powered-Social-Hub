'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlignCenterOutlined,
  AlignLeftOutlined,
  AlignRightOutlined,
  AppstoreOutlined,
  CalendarOutlined,
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  DragOutlined,
  EditOutlined,
  EyeOutlined,
  FilePdfOutlined,
  HeartOutlined,
  LeftOutlined,
  PlusOutlined,
  RightOutlined,
  SaveOutlined,
  SearchOutlined,
  SendOutlined,
  SlidersOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  UploadOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Card,
  Col,
  DatePicker,
  Divider,
  InputNumber,
  Popconfirm,
  Radio,
  Row,
  Segmented,
  Space,
  Switch,
  Typography,
} from 'antd';
import AppShell from '../../../components/AppShell';
import ModuleDisabledState, { useIsModuleEnabled } from '../../../components/ModuleDisabledState';
import WhatsappQrConnectModal from '../../../components/WhatsappQrConnectModal';
import { useAuth } from '../../../context/AuthContext';
import { apiDownloadBlob, apiRequest, apiUpload, newIdempotencyKey } from '../../../services/apiClient';
import { downloadSpreadsheetSample, uploadAndParseExcel } from '../../../lib/excel';
import { useBeforeUnload } from '../../../hooks/useBeforeUnload';
import { useRetryAfterCountdown } from '../../../hooks/useRetryAfterCountdown';
import { useSendVerification } from '../../../hooks/useSendVerification';
import SendVerifyModal from '../../../components/SendVerifyModal';
import { socketClient } from '../../../services/socketClient';
import { hasPermission } from '../../../lib/permissions';
import { normalizeKey } from '../../../lib/format';
import { notifySuccess, notifyApiError, notifyWarning, notifyInfo } from '../../../lib/notify';
import { whatsappSenderOptions } from '../../../lib/whatsapp';
import { PERMISSIONS } from '@social-hub/shared';

import {
  ActionButton,
  AppButton,
  AppForm,
  AppInput,
  AppSelect,
  AppTable,
  ExcelHeaderNotice,
  ExcelUploadButton,
  FormModal,
  IconActionButton,
  PageContainer,
  PageToolbar,
  SectionErrorBoundary,
  StatusTag,
} from '../../../components/shared';
const { Title, Text, Paragraph } = Typography;


// Studio uses only user-uploaded PDF templates (per assignment Module 9).

const QUICK_SECTIONS = [
  { key: 'welcome', label: 'Guest & Couple', fieldKeys: ['guest_name', 'invitation_note', 'couple_names'] },
  { key: 'wedding', label: 'Date & Venue', fieldKeys: ['wedding_date', 'venue_name'] },
  { key: 'events', label: 'Events', fieldKeys: ['events_schedule'] },
  { key: 'family', label: 'Family', fieldKeys: ['family_names'] },
];

const FIELD_TO_QUICK_SECTION = {
  guest_name: 'welcome',
  invitation_note: 'welcome',
  couple_names: 'welcome',
  wedding_date: 'wedding',
  venue_name: 'wedding',
  events_schedule: 'events',
  family_names: 'family',
};

const QUICK_FIELD_DEFAULTS = {
  guest_name: {
    displayLabel: 'Guest Name',
    sourceMode: 'dynamic_field',
    defaultManualValue: 'Dear Guest & Family',
    xRatio: 0.14,
    yRatio: 0.22,
    widthRatio: 0.72,
    heightRatio: 0.07,
    fontFamily: 'TimesRoman',
    fontSize: 18,
    fontColor: '#7A1F2B',
    alignment: 'center',
  },
  invitation_note: {
    displayLabel: 'Invitation Message',
    sourceMode: 'manual_entry',
    defaultManualValue: 'Cordially invite you to grace the auspicious wedding ceremony of',
    xRatio: 0.12,
    yRatio: 0.32,
    widthRatio: 0.76,
    heightRatio: 0.09,
    fontFamily: 'TimesRoman',
    fontSize: 13,
    fontColor: '#3F3F46',
    alignment: 'center',
  },
  couple_names: {
    displayLabel: 'Bride & Groom Names',
    sourceMode: 'manual_entry',
    defaultManualValue: 'Bride & Groom Names',
    xRatio: 0.12,
    yRatio: 0.45,
    widthRatio: 0.76,
    heightRatio: 0.11,
    fontFamily: 'TimesRoman',
    fontSize: 28,
    fontColor: '#7A1F2B',
    alignment: 'center',
  },
  wedding_date: {
    displayLabel: 'Wedding Date & Time',
    sourceMode: 'manual_entry',
    defaultManualValue: 'DD Mon YYYY · Time',
    xRatio: 0.14,
    yRatio: 0.23,
    widthRatio: 0.72,
    heightRatio: 0.07,
    fontFamily: 'TimesRoman',
    fontSize: 16,
    fontColor: '#7A1F2B',
    alignment: 'center',
  },
  events_schedule: {
    displayLabel: 'Ceremony Events',
    sourceMode: 'manual_entry',
    defaultManualValue: 'Ceremony 1 · DD Mon · Time\nCeremony 2 · DD Mon · Time\nMain Event · DD Mon · Time',
    xRatio: 0.12,
    yRatio: 0.35,
    widthRatio: 0.76,
    heightRatio: 0.22,
    fontFamily: 'TimesRoman',
    fontSize: 13,
    fontColor: '#3F3F46',
    alignment: 'center',
  },
  venue_name: {
    displayLabel: 'Venue & Address',
    sourceMode: 'manual_entry',
    defaultManualValue: 'Venue Name & Address',
    xRatio: 0.12,
    yRatio: 0.27,
    widthRatio: 0.76,
    heightRatio: 0.09,
    fontFamily: 'TimesRoman',
    fontSize: 15,
    fontColor: '#7A1F2B',
    alignment: 'center',
  },
  family_names: {
    displayLabel: 'Host Families',
    sourceMode: 'manual_entry',
    defaultManualValue: 'Host Family / Organization Name',
    xRatio: 0.12,
    yRatio: 0.44,
    widthRatio: 0.76,
    heightRatio: 0.08,
    fontFamily: 'TimesRoman',
    fontSize: 14,
    fontColor: '#3F3F46',
    alignment: 'center',
  },
};

function createDefaultQuickMappings(pageCount = 1) {
  const safePages = Math.max(1, Number(pageCount) || 1);
  const ts = Date.now();
  const buildBox = (key, idx, overrides = {}) => {
    const spec = QUICK_FIELD_DEFAULTS[key];
    return {
      id: `quick-${ts}-${idx}`,
      customFieldId: null,
      fieldKey: key,
      displayLabel: spec.displayLabel,
      sourceMode: spec.sourceMode,
      defaultManualValue: spec.defaultManualValue,
      pageNumber: 1,
      xRatio: spec.xRatio,
      yRatio: spec.yRatio,
      widthRatio: spec.widthRatio,
      heightRatio: spec.heightRatio,
      fontFamily: spec.fontFamily,
      fontSize: spec.fontSize,
      fontColor: spec.fontColor,
      alignment: spec.alignment,
      wordWrap: true,
      fitToBox: true,
      ...overrides,
    };
  };

  if (safePages === 1) {
    return [
      buildBox('guest_name', 1, { yRatio: 0.14, heightRatio: 0.06, fontSize: 16 }),
      buildBox('invitation_note', 2, { yRatio: 0.22, heightRatio: 0.07, fontSize: 12 }),
      buildBox('couple_names', 3, { yRatio: 0.31, heightRatio: 0.09, fontSize: 24 }),
      buildBox('wedding_date', 4, { yRatio: 0.43, heightRatio: 0.06, fontSize: 14 }),
      buildBox('events_schedule', 5, { yRatio: 0.51, heightRatio: 0.16, fontSize: 12 }),
      buildBox('venue_name', 6, { yRatio: 0.70, heightRatio: 0.08, fontSize: 13 }),
      buildBox('family_names', 7, { yRatio: 0.81, heightRatio: 0.07, fontSize: 13 }),
    ];
  }

  if (safePages === 2) {
    return [
      buildBox('guest_name', 1, { pageNumber: 1, yRatio: 0.22 }),
      buildBox('invitation_note', 2, { pageNumber: 1, yRatio: 0.32 }),
      buildBox('couple_names', 3, { pageNumber: 1, yRatio: 0.46 }),
      buildBox('wedding_date', 4, { pageNumber: 2, yRatio: 0.20 }),
      buildBox('events_schedule', 5, { pageNumber: 2, yRatio: 0.30, heightRatio: 0.20 }),
      buildBox('venue_name', 6, { pageNumber: 2, yRatio: 0.54 }),
      buildBox('family_names', 7, { pageNumber: 2, yRatio: 0.67 }),
    ];
  }

  return [
    buildBox('guest_name', 1, { pageNumber: 1 }),
    buildBox('invitation_note', 2, { pageNumber: 1 }),
    buildBox('couple_names', 3, { pageNumber: 1 }),
    buildBox('wedding_date', 4, { pageNumber: 2 }),
    buildBox('events_schedule', 5, { pageNumber: 2 }),
    buildBox('venue_name', 6, { pageNumber: 3 }),
    buildBox('family_names', 7, { pageNumber: 3 }),
  ];
}

export default function TemplateStudioPage() {
  const { user, activeClientId, authReady } = useAuth();
  const isSuperAdmin = user?.role === 'super_admin';
  const pdfGenEnabled = useIsModuleEnabled('pdf_generation');
  const canTplAdd = hasPermission(user, PERMISSIONS.PDF_TEMPLATES_ADD);
  const canTplEdit = hasPermission(user, PERMISSIONS.PDF_TEMPLATES_EDIT);
  const canTplDelete = hasPermission(user, PERMISSIONS.PDF_TEMPLATES_DELETE);
  const canPdfAdd = hasPermission(user, PERMISSIONS.PDF_GENERATION_ADD);
  const canPdfExport = hasPermission(user, PERMISSIONS.PDF_GENERATION_EXPORT);
  const canPdfSend = hasPermission(user, PERMISSIONS.PDF_DELIVERY_SEND);

  const [templates, setTemplates] = useState([]);
  const [dynamicFields, setDynamicFields] = useState([]);
  const [contactGroups, setContactGroups] = useState([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState(null);
  const [mappings, setMappings] = useState([]);
  const [selectedMappingId, setSelectedMappingId] = useState(null);

  const [pdfDocProxy, setPdfDocProxy] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [canvasSize, setCanvasSize] = useState({ width: 640, height: 904 });
  const [studioView, setStudioView] = useState('quick'); // 'quick' | 'manual'
  const [quickSection, setQuickSection] = useState('welcome'); // 'welcome' | 'wedding' | 'events' | 'family' | 'extra'
  const [mode, setMode] = useState('edit'); // 'edit' | 'preview'
  const [clickToPlace, setClickToPlace] = useState(false);
  const [drawRect, setDrawRect] = useState(null);
  const [pendingBoxRect, setPendingBoxRect] = useState(null);
  const [assignForm] = AppForm.useForm();

  // Uploaded Excel or Contact Group data source (no fake AI presets)
  const [dataSourceMode, setDataSourceMode] = useState('excel'); // 'excel' | 'contact_group'
  const [selectedGroupId, setSelectedGroupId] = useState(null);
  const [groupContacts, setGroupContacts] = useState([]);
  const [excelData, setExcelData] = useState(null); // { filename, columns, rows }
  const [excelSearch, setExcelSearch] = useState('');
  const [activeRowIndex, setActiveRowIndex] = useState(0);
  const [columnMapping, setColumnMapping] = useState({});
  const [whatsappAccounts, setWhatsappAccounts] = useState([]);
  const [selectedSenderId, setSelectedSenderId] = useState(null);
  const [sendingJob, setSendingJob] = useState(false);
  const [pdfScheduleMode, setPdfScheduleMode] = useState('now');
  const [pdfScheduledAt, setPdfScheduledAt] = useState(null);
  const [qrConnectOpen, setQrConnectOpen] = useState(false);

  const [editTplOpen, setEditTplOpen] = useState(false);
  const [tplForm] = AppForm.useForm();
  const [bulkResult, setBulkResult] = useState(null);
  const [selectedDocIds, setSelectedDocIds] = useState([]);
  const [docSearch, setDocSearch] = useState('');
  const [filenamePattern, setFilenamePattern] = useState('');
  const [renamingDocId, setRenamingDocId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renamingSaving, setRenamingSaving] = useState(false);
  const [pdfViewer, setPdfViewer] = useState(null);
  const [busyMsg, setBusyMsg] = useState(null);
  const studioLockRef = useRef(false);
  const generateIdemKeyRef = useRef(null);
  const deliverIdemKeyRef = useRef(null);
  const { triggerFromError } = useRetryAfterCountdown();
  const { withSendVerification, modalProps: sendVerifyModalProps } = useSendVerification();
  useBeforeUnload(Boolean(busyMsg));


  const pdfCanvasRef = useRef(null);
  const overlayRef = useRef(null);
  const dragState = useRef(null);
  const selectedTemplateIdRef = useRef(null);
  useEffect(() => {
    selectedTemplateIdRef.current = selectedTemplateId;
  }, [selectedTemplateId]);
  const draftLoadedClientRef = useRef(null);

  const activeTemplate = useMemo(
    () => templates.find((t) => Number(t.id) === Number(selectedTemplateId)) || null,
    [templates, selectedTemplateId]
  );

  const mapDbMappings = useCallback(
    (list = []) =>
      list.map((m) => ({
        id: m.id,
        customFieldId: m.custom_field_id ? Number(m.custom_field_id) : null,
        fieldKey: m.field_key,
        displayLabel: m.display_label || m.field_key,
        sourceMode: m.source_mode || 'dynamic_field',
        defaultManualValue: m.default_manual_value || '',
        pageNumber: Number(m.page_number || 1),
        xRatio: Number(m.x_ratio),
        yRatio: Number(m.y_ratio),
        widthRatio: Number(m.width_ratio),
        heightRatio: Number(m.height_ratio),
        fontFamily: m.font_family || 'NotoSans',
        fontSize: Number(m.font_size || 14),
        fontColor: m.font_color || '#111827',
        alignment: m.alignment || 'left',
        wordWrap: m.word_wrap !== false,
        fitToBox: m.fit_to_box !== false,
      })),
    []
  );

  const loadWorkspaceData = useCallback(
    async (preferTemplateId = null) => {
      if (!user) return;
      if (user.role === 'super_admin' && !activeClientId) return;
      try {
        const [tplRes, fldRes, grpRes, waRes] = await Promise.all([
          apiRequest('/pdf/templates', { auth: true }),
          apiRequest('/config/fields', { auth: true }).catch(() => ({ data: [] })),
          apiRequest('/contact-groups', { auth: true }).catch(() => ({ data: [] })),
          apiRequest('/whatsapp/accounts', { auth: true, ...(isSuperAdmin ? { clientId: false } : {}) }).catch(() => ({ data: [] })),
        ]);
        const tplList = tplRes.data || [];
        setTemplates(tplList);
        setDynamicFields((fldRes.data || []).filter((f) => f.is_active && f.allow_pdf_mapping));
        const grpList = grpRes.data || [];
        setContactGroups(grpList);
        const waList = (waRes.data || []).filter((a) => a.is_active !== false);
        setWhatsappAccounts(waList);
        if (waList.length > 0) {
          const isWaActive = (a) => a.live_status === 'active' || String(a.status || '').toLowerCase() === 'connected';
          const preferred = waList.find(isWaActive) || waList[0];
          setSelectedSenderId((prev) => {
            const prevAcc = waList.find((a) => Number(a.id) === Number(prev));
            if (prevAcc && isWaActive(prevAcc)) return Number(prev);
            return Number(preferred.id);
          });
        }
        if (grpList.length > 0) {
          setSelectedGroupId((prev) => prev || Number(grpList[0].id));
        } else {
          setSelectedGroupId(null);
        }

        let draft = null;
        if (typeof window !== 'undefined' && draftLoadedClientRef.current !== activeClientId) {
          const navEntry = window.performance?.getEntriesByType?.('navigation')?.[0];
          const isPageReload = navEntry?.type === 'reload';
          try {
            if (isPageReload) {
              sessionStorage.removeItem(`template_studio_draft_${activeClientId}`);
            } else {
              const raw = sessionStorage.getItem(`template_studio_draft_${activeClientId}`);
              if (raw) draft = JSON.parse(raw);
            }
          } catch {
      // ignore storage/draft error
    }
          draftLoadedClientRef.current = activeClientId;
          if (draft) {
            if (draft.studioView === 'quick' || draft.studioView === 'manual') {
              setStudioView(draft.studioView);
            }
            if (draft.excelData) setExcelData(draft.excelData);
            if (typeof draft.activeRowIndex === 'number') setActiveRowIndex(draft.activeRowIndex);
            if (draft.columnMapping) setColumnMapping(draft.columnMapping);
            if (draft.bulkResult) setBulkResult(draft.bulkResult);
            if (draft.dataSourceMode === 'excel' || draft.dataSourceMode === 'contact_group') {
              setDataSourceMode(draft.dataSourceMode);
            }
          }
        }

        if (tplList.length > 0) {
          const targetId = preferTemplateId ?? selectedTemplateIdRef.current ?? draft?.selectedTemplateId;
          const chosen =
            tplList.find((t) => Number(t.id) === Number(targetId)) ||
            tplList[0];
          setSelectedTemplateId(Number(chosen.id));
          if (draft?.currentPage && Number(draft.selectedTemplateId) === Number(chosen.id)) {
            setCurrentPage(Math.max(1, Math.min(Number(chosen.page_count || 1), Number(draft.currentPage))));
          }
          const loadedMappings =
            draft?.mappings && Number(draft.selectedTemplateId) === Number(chosen.id) && Array.isArray(draft.mappings)
              ? draft.mappings
              : mapDbMappings(chosen.mappings || []);
          setMappings(loadedMappings);
          setSelectedMappingId(loadedMappings[0]?.id || null);
        } else {
          setSelectedTemplateId(null);
          setMappings([]);
          setPdfDocProxy(null);
        }
      } catch (err) {
        notifyApiError(err);
        // Permission revoked mid-session: drop any cached template/sender
        // state so stale PDFs never linger on screen — the API already 403s.
        if (err?.status === 403 || err?.code === 'FORBIDDEN_PERMISSION' || err?.code === 'MODULE_DISABLED') {
          setTemplates([]);
          setMappings([]);
          setSelectedTemplateId(null);
          setPdfDocProxy(null);
          setWhatsappAccounts([]);
          setSelectedSenderId(null);
        }
      }
    },
    [user, activeClientId, isSuperAdmin, mapDbMappings]
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) loadWorkspaceData();
    });
    return () => {
      active = false;
    };
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (!user) return undefined;
    const unsubProg = socketClient.subscribe('pdf:delivery:progress', (evt) => {
      if (!evt || !bulkResult?.jobId || Number(evt.jobId) !== Number(bulkResult.jobId)) return;
      if (evt.status === 'completed' || evt.status === 'paused') {
        const sentCount = Number(evt.sent || 0);
        const failedCount = Number(evt.failed || 0);
        if (evt.status === 'paused') {
          notifyWarning('PDF delivery paused', evt.failureReason || 'WhatsApp sender disconnected or daily cap reached.', {
            key: `pdf-delivery-${evt.jobId}`,
          });
        } else if (failedCount > 0 && sentCount === 0) {
          notifyWarning('PDF delivery failed', evt.failureReason || `${failedCount} PDF(s) failed to deliver.`, {
            key: `pdf-delivery-${evt.jobId}`,
          });
        } else if (failedCount > 0) {
          notifyWarning('PDF delivery finished with errors', `Sent ${sentCount}, failed ${failedCount}. Check Reports → Delivery Logs.`, {
            key: `pdf-delivery-${evt.jobId}`,
          });
        } else {
          notifySuccess('PDF delivery completed', `Sent ${sentCount} PDF(s) via WhatsApp!`, {
            key: `pdf-delivery-${evt.jobId}`,
          });
        }
        setBulkResult((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            documents: (prev.documents || []).map((d) =>
              d.status === 'scheduled' || d.status === 'processing'
                ? { ...d, status: failedCount > 0 && sentCount === 0 ? 'failed' : 'sent' }
                : d
            ),
          };
        });
        return;
      }
      setBulkResult((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          documents: (prev.documents || []).map((d) =>
            d.status === 'scheduled' ? { ...d, status: 'processing' } : d
          ),
        };
      });
    });
    const unsubDone = socketClient.subscribe('pdf:delivery:completed', (evt) => {
      if (!evt || !bulkResult?.jobId || Number(evt.jobId) !== Number(bulkResult.jobId)) return;
      const sentCount = Number(evt.sent || 0);
      const failedCount = Number(evt.failed || 0);
      if (failedCount > 0 && sentCount === 0) {
        notifyWarning('PDF delivery failed', evt.stoppedReason || `${failedCount} PDF(s) failed to deliver.`, {
          key: `pdf-delivery-${evt.jobId}`,
        });
      } else if (failedCount > 0) {
        notifyWarning('PDF delivery finished with errors', `Sent ${sentCount}, failed ${failedCount}. Check Reports → Delivery Logs.`, {
          key: `pdf-delivery-${evt.jobId}`,
        });
      } else {
        notifySuccess('PDF delivery completed', `Sent ${sentCount} PDF(s) via WhatsApp!`, {
          key: `pdf-delivery-${evt.jobId}`,
        });
      }
      setBulkResult((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          documents: (prev.documents || []).map((d) =>
            d.status === 'scheduled' || d.status === 'processing'
              ? { ...d, status: failedCount > 0 && sentCount === 0 ? 'failed' : 'sent' }
              : d
          ),
        };
      });
    });
    return () => {
      unsubProg();
      unsubDone();
    };
  }, [user, bulkResult?.jobId]);

  // Wake up right when the earliest scheduled PDF becomes due so the backend catchup runs and updates status.
  useEffect(() => {
    const docs = bulkResult?.documents || [];
    const scheduledTimes = docs
      .filter((d) => d.status === 'scheduled' && d.scheduledAt)
      .map((d) => new Date(d.scheduledAt).getTime())
      .filter((ms) => Number.isFinite(ms));
    if (scheduledTimes.length === 0) return undefined;
    const soonestMs = Math.min(...scheduledTimes);
    const delayMs = Math.max(500, Math.min(2_147_483_647, soonestMs - Date.now() + 1000));
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest('/pdf/delivery/process-scheduled', {
          method: 'POST',
          auth: true,
          silentSlow: true,
          timeoutMs: 65_000,
        });
        if (!cancelled && Number(res?.data?.pdfBatches || 0) > 0) {
          const nowMs = Date.now();
          setBulkResult((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              documents: (prev.documents || []).map((d) =>
                d.status === 'scheduled' && d.scheduledAt && new Date(d.scheduledAt).getTime() <= nowMs
                  ? { ...d, status: 'sent' }
                  : d
              ),
            };
          });
        }
      } catch {
        // ignore transient errors
      }
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bulkResult?.documents]);

  useEffect(() => {
    if (typeof window === 'undefined' || !activeClientId) return;
    if (draftLoadedClientRef.current !== activeClientId) return;
    try {
      sessionStorage.setItem(
        `template_studio_draft_${activeClientId}`,
        JSON.stringify({
          selectedTemplateId,
          studioView,
          currentPage,
          dataSourceMode,
          excelData,
          activeRowIndex,
          columnMapping,
          bulkResult,
          mappings,
        })
      );
    } catch {
      // ignore storage/draft error
    }
  }, [
    activeClientId,
    selectedTemplateId,
    studioView,
    currentPage,
    dataSourceMode,
    excelData,
    activeRowIndex,
    columnMapping,
    bulkResult,
    mappings,
  ]);

  useEffect(() => {
    let cancelled = false;
    async function loadGroupContacts() {
      if (!user || !selectedGroupId || dataSourceMode !== 'contact_group') return;
      try {
        const res = await apiRequest(`/contacts?groupId=${selectedGroupId}`, { auth: true });
        if (!cancelled) {
          const normalized = (res.data || [])
            .filter((c) => !c.is_opted_out)
            .map((c) => ({
              _rowNumber: c.id,
              contactId: c.id,
              full_name: c.full_name,
              mobile_number: c.mobile_number,
              email: c.email || '',
              ...(c.custom_data || {}),
            }));
          setGroupContacts(normalized);
          setActiveRowIndex(0);
        }
      } catch {
        if (!cancelled) setGroupContacts([]);
      }
    }
    loadGroupContacts();
    return () => {
      cancelled = true;
    };
  }, [user, selectedGroupId, dataSourceMode]);

  // Load selected template PDF into PDF.js
  useEffect(() => {
    let cancelled = false;
    async function loadPdf() {
      if (!selectedTemplateId || !user) {
        setPdfDocProxy(null);
        return;
      }
      try {
        const blob = await apiDownloadBlob(`/pdf/templates/${selectedTemplateId}/file`, { auth: true });
        const arrayBuf = await blob.arrayBuffer();
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        const loadingTask = pdfjs.getDocument({ data: arrayBuf });
        const doc = await loadingTask.promise;
        if (!cancelled) {
          setPdfDocProxy(doc);
          setCurrentPage(1);
        }
      } catch (err) {
        if (!cancelled) notifyApiError(err);
      }
    }
    loadPdf();
    return () => {
      cancelled = true;
    };
  }, [selectedTemplateId, user]);

  // Render active page onto <canvas> at HiDPI resolution for crisp vector-like clarity
  useEffect(() => {
    let cancelled = false;
    let renderTask = null;
    async function renderPage() {
      if (!pdfDocProxy || !pdfCanvasRef.current) return;
      const safePage = Math.max(1, Math.min(pdfDocProxy.numPages, currentPage));
      const page = await pdfDocProxy.getPage(safePage);
      if (cancelled || !pdfCanvasRef.current) return;

      const baseViewport = page.getViewport({ scale: 1 });
      const targetWidth = 640 * (zoom / 100);
      const scale = targetWidth / baseViewport.width;
      const viewport = page.getViewport({ scale });

      // Render at >=2x (capped at 3x) so text stays crisp on standard and HiDPI screens
      const outputScale = Math.min(Math.max(window.devicePixelRatio || 1, 2), 3);
      const cssWidth = Math.floor(viewport.width);
      const cssHeight = Math.floor(viewport.height);

      const canvas = pdfCanvasRef.current;
      const ctx = canvas.getContext('2d');
      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (!cancelled) {
        setCanvasSize({ width: cssWidth, height: cssHeight });
      }
      const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
      renderTask = page.render({ canvasContext: ctx, viewport, transform });
      await renderTask.promise.catch(() => {});
    }
    renderPage();
    return () => {
      cancelled = true;
      if (renderTask?.cancel) renderTask.cancel();
    };
  }, [pdfDocProxy, currentPage, zoom]);

  useEffect(() => {
    if (!excelData?.columns?.length) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setColumnMapping((prev) => {
        const next = { ...prev };
        mappings.forEach((m) => {
          if (next[m.fieldKey] && excelData.columns.includes(next[m.fieldKey])) return;
          const targetNorm = normalizeKey(m.fieldKey);
          const labelNorm = normalizeKey(m.displayLabel);
          const match =
            excelData.columns.find((col) => {
              const cn = normalizeKey(col);
              return cn === targetNorm || (labelNorm && cn === labelNorm);
            }) ||
            (targetNorm === 'guest_name' || targetNorm === 'voter_name'
              ? excelData.columns.find((col) =>
                  ['full_name', 'name', 'recipient_name'].includes(normalizeKey(col))
                )
              : undefined);
          if (match) next[m.fieldKey] = match;
        });
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [excelData, mappings]);

  const handleSelectTemplate = (tplId) => {
    const chosen = templates.find((t) => Number(t.id) === Number(tplId));
    setSelectedTemplateId(Number(tplId));
    setBulkResult(null);
    setCurrentPage(1);
    if (chosen) {
      const loaded = mapDbMappings(chosen.mappings || []);
      setMappings(loaded);
      setSelectedMappingId(loaded[0]?.id || null);
      if (loaded.length > 0) {
        const hasWeddingFields = loaded.some((m) => ['couple_names', 'events_schedule'].includes(m.fieldKey));
        const hasNonWeddingExtras = loaded.some((m) => !FIELD_TO_QUICK_SECTION[m.fieldKey]);
        if (!hasWeddingFields && hasNonWeddingExtras) {
          setQuickSection('extra');
        } else {
          setQuickSection(FIELD_TO_QUICK_SECTION[loaded[0].fieldKey] || 'extra');
        }
      }
    }
  };

  const handleUploadPdfTemplate = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyMsg('Uploading your PDF template...');
    const fd = new FormData();
    fd.append('file', file);
    fd.append('name', file.name.replace(/\.pdf$/i, ''));
    try {
      const res = await apiUpload('/pdf/templates/upload', fd, { auth: true });
      const createdId = Number(res.data.id);
      const pgCount = Number(res.data.page_count || 1);
      setSelectedTemplateId(createdId);
      setCurrentPage(1);
      setStudioView('manual');
      setMode('edit');
      setClickToPlace(true);
      notifySuccess('Uploaded', 
        `Uploaded "${res.data.name}" (${pgCount} page(s)) cleanly. Go to any page and drag a rectangle on the PDF to map an Excel/CSV or custom field.`
      );
      await loadWorkspaceData(createdId);
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    } finally {
      setBusyMsg(null);
      e.target.value = '';
    }
  };

  const excelFileRef = useRef(null);
  const handleUploadExcel = async (file, { headerRow = null } = {}) => {
    if (!file) return;
    excelFileRef.current = file;
    setBusyMsg('Reading Excel rows...');
    try {
      const parsed = await uploadAndParseExcel(file, { headerRow });
      setExcelData(parsed);
      setActiveRowIndex(0);
      setBulkResult(null);
      notifySuccess('Excel loaded', `Loaded ${parsed.rowCount} rows from "${parsed.filename}". Rows now appear in the template!`);
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    } finally {
      setBusyMsg(null);
    }
  };

  const handleDownloadSampleExcel = async () => {
    try {
      const fieldKeys = Array.from(
        new Set([
          ...mappings.map((m) => m.fieldKey),
          ...dynamicFields.map((f) => f.field_key),
        ])
      );
      await downloadSpreadsheetSample('/pdf/excel/sample', {
        method: 'POST',
        body: { fieldKeys },
        filename: 'template-recipients-sample.xlsx',
      });
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    }
  };

  const openAssignBoxModal = (rectBox) => {
    const defaultSource =
      excelData?.columns?.length || dynamicFields.length ? 'dynamic_field' : 'manual_entry';
    // Do NOT pre-fill fieldKey/excelColumn with the first Excel column — that
    // silently bound extra boxes (e.g. a second phone box) to the Name column.
    // The field must be picked explicitly so every box binds the right value.
    assignForm.setFieldsValue({
      sourceMode: defaultSource,
      excelColumn: undefined,
      fieldKey: undefined,
      displayLabel: '',
      defaultManualValue: '',
      alignment: 'center',
      fontSize: 16,
    });
    setPendingBoxRect({ ...rectBox, pageNumber: currentPage });
  };

  const handleConfirmDrawnBox = (values) => {
    if (!pendingBoxRect) return;
    const isManual = values.sourceMode === 'manual_entry';
    const chosenCol = values.excelColumn || '';
    const fieldKey = isManual
      ? normalizeKey(values.displayLabel || 'custom_text') || `custom_${Date.now()}`
      : normalizeKey(values.fieldKey || chosenCol || 'custom_field') || 'custom_field';
    const displayLabel = (values.displayLabel || chosenCol || fieldKey).trim();
    const matchedDyn = dynamicFields.find((f) => f.field_key === fieldKey);

    const newId = `temp-${Date.now()}`;
    const newBox = {
      id: newId,
      customFieldId: matchedDyn?.id || null,
      fieldKey,
      displayLabel,
      sourceMode: values.sourceMode || 'dynamic_field',
      defaultManualValue: values.defaultManualValue || '',
      pageNumber: pendingBoxRect.pageNumber || currentPage,
      xRatio: pendingBoxRect.xRatio,
      yRatio: pendingBoxRect.yRatio,
      widthRatio: pendingBoxRect.widthRatio,
      heightRatio: pendingBoxRect.heightRatio,
      fontFamily: 'NotoSans',
      fontSize: Number(values.fontSize || 16),
      fontColor: '#111827',
      alignment: values.alignment || 'center',
      wordWrap: true,
      fitToBox: true,
    };

    setMappings((prev) => [...prev, newBox]);
    if (!isManual && chosenCol) {
      setColumnMapping((prev) => ({ ...prev, [fieldKey]: chosenCol }));
    }
    setSelectedMappingId(newId);
    setPendingBoxRect(null);
    setClickToPlace(false);
    setMode('edit');
    notifySuccess('Field placed', 
      `Placed "${displayLabel}" on Page ${newBox.pageNumber}. Draw more boxes or click Generate / Save Layout.`
    );
  };

  const handleCanvasMouseDown = (e) => {
    if (studioView !== 'manual' || !clickToPlace || !overlayRef.current) return;
    e.preventDefault();
    const rect = overlayRef.current.getBoundingClientRect();
    const startX = Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / rect.width));
    const startY = Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / rect.height));
    let latestRect = { xRatio: startX, yRatio: startY, widthRatio: 0, heightRatio: 0 };
    setDrawRect(latestRect);

    const onMove = (ev) => {
      const curX = Math.max(0.01, Math.min(0.99, (ev.clientX - rect.left) / rect.width));
      const curY = Math.max(0.01, Math.min(0.99, (ev.clientY - rect.top) / rect.height));
      latestRect = {
        xRatio: Math.min(startX, curX),
        yRatio: Math.min(startY, curY),
        widthRatio: Math.abs(curX - startX),
        heightRatio: Math.abs(curY - startY),
      };
      setDrawRect(latestRect);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setDrawRect(null);

      let finalRect;
      if (latestRect.widthRatio < 0.03 || latestRect.heightRatio < 0.02) {
        finalRect = {
          xRatio: Number(Math.max(0.02, Math.min(0.62, startX - 0.18)).toFixed(4)),
          yRatio: Number(Math.max(0.02, Math.min(0.9, startY - 0.035)).toFixed(4)),
          widthRatio: 0.36,
          heightRatio: 0.07,
        };
      } else {
        finalRect = {
          xRatio: Number(latestRect.xRatio.toFixed(4)),
          yRatio: Number(latestRect.yRatio.toFixed(4)),
          widthRatio: Number(Math.max(0.06, Math.min(0.96, latestRect.widthRatio)).toFixed(4)),
          heightRatio: Number(Math.max(0.03, Math.min(0.96, latestRect.heightRatio)).toFixed(4)),
        };
      }
      openAssignBoxModal(finalRect);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startDrag = (e, box) => {
    if (mode !== 'edit' || !overlayRef.current) return;
    e.stopPropagation();
    setSelectedMappingId(box.id);
    const rect = overlayRef.current.getBoundingClientRect();
    dragState.current = {
      id: box.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: box.xRatio,
      origY: box.yRatio,
      widthRatio: box.widthRatio,
      heightRatio: box.heightRatio,
      rect,
    };

    const onMove = (ev) => {
      if (!dragState.current) return;
      const targetId = dragState.current.id;
      const dx = (ev.clientX - dragState.current.startX) / dragState.current.rect.width;
      const dy = (ev.clientY - dragState.current.startY) / dragState.current.rect.height;
      const nx = Math.max(0.01, Math.min(1 - dragState.current.widthRatio - 0.01, dragState.current.origX + dx));
      const ny = Math.max(0.01, Math.min(1 - dragState.current.heightRatio - 0.01, dragState.current.origY + dy));
      const nextX = Number(nx.toFixed(4));
      const nextY = Number(ny.toFixed(4));
      setMappings((prev) =>
        prev.map((m) =>
          m.id === targetId
            ? { ...m, xRatio: nextX, yRatio: nextY }
            : m
        )
      );
    };

    const onUp = () => {
      dragState.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startResize = (e, box) => {
    if (mode !== 'edit' || !overlayRef.current) return;
    e.stopPropagation();
    setSelectedMappingId(box.id);
    const rect = overlayRef.current.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const origW = box.widthRatio;
    const origH = box.heightRatio;

    const onMove = (ev) => {
      const dw = (ev.clientX - startX) / rect.width;
      const dh = (ev.clientY - startY) / rect.height;
      const nw = Math.max(0.06, Math.min(1 - box.xRatio - 0.01, origW + dw));
      const nh = Math.max(0.03, Math.min(1 - box.yRatio - 0.01, origH + dh));
      setMappings((prev) =>
        prev.map((m) =>
          m.id === box.id
            ? { ...m, widthRatio: Number(nw.toFixed(4)), heightRatio: Number(nh.toFixed(4)) }
            : m
        )
      );
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const openEditTemplateModal = () => {
    if (!activeTemplate) return;
    tplForm.setFieldsValue({
      name: activeTemplate.name,
      category: activeTemplate.category || '',
      description: activeTemplate.description || '',
      status: activeTemplate.status === 'archived' ? 'archived' : 'active',
    });
    setEditTplOpen(true);
  };

  const handleSaveTemplateMeta = async (values) => {
    if (!activeTemplate) return;
    try {
      await apiRequest(`/pdf/templates/${activeTemplate.id}`, {
        method: 'PUT',
        auth: true,
        body: values,
      });
      setEditTplOpen(false);
      notifySuccess('Saved', 'PDF template settings updated.');
      await loadWorkspaceData();
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    }
  };

  const handleDeleteTemplate = async () => {
    if (!activeTemplate) return;
    try {
      await apiRequest(`/pdf/templates/${activeTemplate.id}`, { method: 'DELETE', auth: true });
      notifySuccess('Deleted', `Deleted template "${activeTemplate.name}".`);
      setSelectedTemplateId(null);
      await loadWorkspaceData();
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    }
  };

  const selectedMapping = mappings.find((m) => m.id === selectedMappingId) || null;
  const updateSelected = (patch) => {
    if (!selectedMapping) return;
    setMappings((prev) => prev.map((m) => (m.id === selectedMapping.id ? { ...m, ...patch } : m)));
  };
  const deleteSelected = () => {
    if (!selectedMapping) return;
    const rem = mappings.filter((m) => m.id !== selectedMapping.id);
    setMappings(rem);
    setSelectedMappingId(rem[0]?.id || null);
  };

  const handleSaveMappings = async () => {
    if (!selectedTemplateId) return;
    setBusyMsg('Saving field placements...');
    try {
      const res = await apiRequest(`/pdf/templates/${selectedTemplateId}/mappings`, {
        method: 'PUT',
        auth: true,
        body: {
          mappings,
          ...(activeTemplate?.updated_at ? { expectedUpdatedAt: activeTemplate.updated_at } : {}),
        },
      });
      notifySuccess('Saved', `Saved ${res.data.length} placement boxes.`);
      await loadWorkspaceData();
    } catch (err) {
      if (err?.code === 'STALE_RECORD') {
        notifyApiError(err, {
          action: {
            label: 'Reload latest',
            onClick: () => loadWorkspaceData(selectedTemplateId),
          },
        });
      } else {
        notifyApiError(err);
      }
    } finally {
      setBusyMsg(null);
    }
  };

  const previewRows = dataSourceMode === 'contact_group' ? groupContacts : excelData?.rows || [];
  const activeRow = previewRows[activeRowIndex] || {};

  const filteredExcelRows = useMemo(() => {
    const allRows = excelData?.rows || [];
    const term = excelSearch.trim().toLowerCase();
    if (!term) return allRows;
    return allRows.filter((row) =>
      Object.entries(row).some(([k, v]) => k !== '_rowNumber' && String(v ?? '').toLowerCase().includes(term))
    );
  }, [excelData, excelSearch]);

  const handleSendJobViaWhatsapp = async () => {
    if (!bulkResult?.jobId) return;
    const activeSender = whatsappAccounts.find((a) => Number(a.id) === Number(selectedSenderId));
    const isSenderConnected =
      activeSender &&
      (activeSender.live_status === 'active' || String(activeSender.status || '').toLowerCase() === 'connected');
    if (!selectedSenderId || !isSenderConnected) {
      setQrConnectOpen(true);
      return;
    }
    if (pdfScheduleMode === 'later' && (!pdfScheduledAt || pdfScheduledAt.valueOf() < Date.now() + 5_000)) {
      notifyWarning('Invalid schedule time', 'Please pick a future date and time.');
      return;
    }
    if (studioLockRef.current) return;
    studioLockRef.current = true;
    setSendingJob(true);
    if (!deliverIdemKeyRef.current) {
      deliverIdemKeyRef.current = newIdempotencyKey();
    }
    try {
      const targetCount = selectedDocIds.length > 0 ? selectedDocIds.length : (bulkResult.documents?.length || 0);
      const { cancelled, result: res } = await withSendVerification(
        {
          purpose: 'pdf_delivery_send',
          targetId: Number(bulkResult.jobId),
          whatsappAccountId: Number(selectedSenderId),
          actionLabel: `${pdfScheduleMode === 'later' ? 'Schedule' : 'Send'} ${targetCount} generated PDF(s) via WhatsApp`,
        },
        (sendVerifyToken) =>
          apiRequest('/pdf/delivery/send', {
            method: 'POST',
            auth: true,
            sendVerifyToken,
            idempotencyKey: deliverIdemKeyRef.current,
            body: {
              jobId: Number(bulkResult.jobId),
              whatsappAccountId: Number(selectedSenderId),
              ...(selectedDocIds.length > 0 ? { documentIds: selectedDocIds } : {}),
              ...(pdfScheduleMode === 'later' && pdfScheduledAt ? { scheduledAt: pdfScheduledAt.toISOString() } : {}),
            },
          })
      );
      if (cancelled || !res) {
        deliverIdemKeyRef.current = null;
        return;
      }
      deliverIdemKeyRef.current = null;
      const resultList = res.data?.results || [];
      if (resultList.length > 0) {
        const statusById = new Map(resultList.map((r) => [Number(r.documentId), r]));
        setBulkResult((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            documents: (prev.documents || []).map((d) => {
              const hit = statusById.get(Number(d.id));
              return hit ? { ...d, status: hit.status, deliveryError: hit.error || null } : d;
            }),
          };
        });
      } else if (pdfScheduleMode === 'later') {
        const targetSet = selectedDocIds.length > 0 ? new Set(selectedDocIds.map(Number)) : null;
        setBulkResult((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            documents: (prev.documents || []).map((d) =>
              !targetSet || targetSet.has(Number(d.id))
                ? { ...d, status: 'scheduled', scheduledAt: res.data?.scheduledAt || null }
                : d
            ),
          };
        });
      }
      setSelectedDocIds([]);
      if (Number(res.data?.optedOutCount || 0) > 0) {
        notifyWarning(
          'Queued with opted-out skipped',
          res.message || `Queued ${res.data.eligibleCount} PDF(s); skipped ${res.data.optedOutCount} opted-out (DND) contact(s).`
        );
      } else {
        notifySuccess('Sent', res.message || 'PDFs queued for WhatsApp delivery!');
      }
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        deliverIdemKeyRef.current = null;
      }
      triggerFromError(err);
      if (err.code === 'WHATSAPP_NOT_CONNECTED') {
        notifyApiError(err, { onConnectWhatsApp: () => setQrConnectOpen(true) });
        setQrConnectOpen(true);
      } else {
        notifyApiError(err);
      }
    } finally {
      studioLockRef.current = false;
      setSendingJob(false);
    }
  };

  const resolvePreviewText = (box) => {
    if (box.sourceMode === 'manual_entry') {
      return box.defaultManualValue || `[Manual: ${box.displayLabel}]`;
    }
    const colName = columnMapping[box.fieldKey];
    if (colName && activeRow[colName] !== undefined && activeRow[colName] !== '') {
      return String(activeRow[colName]);
    }
    if (activeRow[box.fieldKey] !== undefined && activeRow[box.fieldKey] !== '') {
      return String(activeRow[box.fieldKey]);
    }
    const normTarget = normalizeKey(box.fieldKey);
    for (const [k, v] of Object.entries(activeRow)) {
      if (normalizeKey(k) === normTarget && v) return String(v);
    }
    if (box.defaultManualValue) {
      return box.defaultManualValue;
    }
    return `{${box.fieldKey}}`;
  };

  const computePreviewFontSize = (box, text) => {
    let size = Number(box.fontSize || 14) * (zoom / 100);
    if (box.fitToBox === false || !text) return Math.round(size);
    const maxW = Math.max(24, box.widthRatio * canvasSize.width - 12);
    const maxH = Math.max(14, box.heightRatio * canvasSize.height - 4);
    const lines = String(text).split(/\r?\n/);
    const family =
      box.fontFamily === 'TimesRoman'
        ? 'Georgia, serif'
        : box.fontFamily === 'Courier'
          ? 'monospace'
          : 'sans-serif';
    if (typeof document !== 'undefined') {
      const ctx = (computePreviewFontSize._ctx ||= document.createElement('canvas').getContext('2d'));
      const canWrap = box.wordWrap !== false;
      const countWrappedLines = (fontPx) => {
        ctx.font = `600 ${fontPx}px ${family}`;
        let totalLines = 0;
        let maxWordW = 0;
        for (const para of lines) {
          if (!canWrap) {
            totalLines += 1;
            maxWordW = Math.max(maxWordW, ctx.measureText(para).width);
            continue;
          }
          const words = para.split(/\s+/).filter(Boolean);
          if (words.length === 0) {
            totalLines += 1;
            continue;
          }
          let cur = '';
          for (const w of words) {
            maxWordW = Math.max(maxWordW, ctx.measureText(w).width);
            const candidate = cur ? `${cur} ${w}` : w;
            if (cur && ctx.measureText(candidate).width > maxW) {
              totalLines += 1;
              cur = w;
            } else {
              cur = candidate;
            }
          }
          if (cur) totalLines += 1;
        }
        return { totalLines, maxWordW };
      };
      while (size > 7) {
        const { totalLines, maxWordW } = countWrappedLines(size);
        if (maxWordW <= maxW && totalLines * size * 1.25 <= maxH) break;
        size -= 0.5;
      }
    }
    return Math.max(7, Math.round(size * 10) / 10);
  };

  const findQuickBox = (keys) => {
    const keyList = Array.isArray(keys) ? keys : [keys];
    return mappings.find((m) => keyList.includes(m.fieldKey)) || null;
  };

  const upsertQuickField = (fieldKey, patch = {}) => {
    const safePages = Math.max(1, Number(pdfDocProxy?.numPages || activeTemplate?.page_count || 1));
    setMappings((prev) => {
      const existing = prev.find((m) => m.fieldKey === fieldKey);
      if (existing) {
        return prev.map((m) => {
          if (m.fieldKey !== fieldKey) return m;
          const nextPg = patch.pageNumber
            ? Math.max(1, Math.min(safePages, Number(patch.pageNumber)))
            : m.pageNumber;
          return { ...m, ...patch, pageNumber: nextPg };
        });
      }
      const spec = QUICK_FIELD_DEFAULTS[fieldKey] || {
        displayLabel: fieldKey,
        sourceMode: 'manual_entry',
        defaultManualValue: '',
        xRatio: 0.14,
        yRatio: 0.35,
        widthRatio: 0.72,
        heightRatio: 0.08,
        fontFamily: 'TimesRoman',
        fontSize: 15,
        fontColor: '#3F3F46',
        alignment: 'center',
      };
      const targetPg = Math.max(1, Math.min(safePages, Number(patch.pageNumber || currentPage || 1)));
      const newBox = {
        id: `quick-${Date.now()}-${fieldKey}`,
        customFieldId: null,
        fieldKey,
        displayLabel: spec.displayLabel,
        sourceMode: spec.sourceMode,
        defaultManualValue: spec.defaultManualValue,
        pageNumber: targetPg,
        xRatio: spec.xRatio,
        yRatio: spec.yRatio,
        widthRatio: spec.widthRatio,
        heightRatio: spec.heightRatio,
        fontFamily: spec.fontFamily,
        fontSize: spec.fontSize,
        fontColor: spec.fontColor,
        alignment: spec.alignment,
        wordWrap: true,
        fitToBox: true,
        ...patch,
      };
      return [...prev, newBox];
    });
  };

  const moveQuickFieldsToPage = (fieldKeys, targetPg) => {
    const safePages = Math.max(1, Number(pdfDocProxy?.numPages || activeTemplate?.page_count || 1));
    const clampedPg = Math.max(1, Math.min(safePages, Number(targetPg)));
    setMappings((prev) =>
      prev.map((m) =>
        fieldKeys.includes(m.fieldKey) ? { ...m, pageNumber: clampedPg } : m
      )
    );
    setCurrentPage(clampedPg);
  };

  const handleAutoPopulateQuickFields = () => {
    const safePages = Math.max(1, Number(pdfDocProxy?.numPages || activeTemplate?.page_count || 1));
    const generated = createDefaultQuickMappings(safePages);
    setMappings((prev) => {
      const existingKeys = new Set(prev.map((m) => m.fieldKey));
      const missing = generated.filter((g) => !existingKeys.has(g.fieldKey));
      return [...prev, ...missing];
    });
    setCurrentPage(1);
    setQuickSection('welcome');
    notifySuccess('Fields placed', 'Auto-placed invitation fields onto the card. Choose pages or edit text on the right.');
  };

  const buildMappingsOverride = () =>
    mappings.map((m) => ({
      ...m,
      field_key: m.fieldKey,
      display_label: m.displayLabel,
      source_mode: m.sourceMode,
      default_manual_value: m.defaultManualValue,
      page_number: m.pageNumber,
      x_ratio: m.xRatio,
      y_ratio: m.yRatio,
      width_ratio: m.widthRatio,
      height_ratio: m.heightRatio,
      font_family: m.fontFamily || 'NotoSans',
      font_size: m.fontSize,
      font_color: m.fontColor,
      word_wrap: m.wordWrap,
      fit_to_box: m.fitToBox,
    }));

  const handlePreviewSinglePdf = async () => {
    if (!selectedTemplateId) {
      notifyWarning('Select a PDF template', 'Upload or choose a PDF template first.');
      return;
    }
    setBusyMsg('Rendering personalized PDF preview...');
    try {
      const mappingsOverride = buildMappingsOverride();
      const blob = await apiDownloadBlob('/pdf/generate/preview', {
        method: 'POST',
        auth: true,
        body: {
          templateId: Number(selectedTemplateId),
          rowData: activeRow,
          columnMapping,
          mappingsOverride,
        },
      });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    } finally {
      setBusyMsg(null);
    }
  };

  const handleGenerateBulk = async () => {
    if (!selectedTemplateId) return;
    const isGroupMode = dataSourceMode === 'contact_group';
    if (!isGroupMode && !excelData?.rows?.length) return;
    if (isGroupMode && !selectedGroupId) return;

    const countLabel = isGroupMode ? `${groupContacts.length || 'group'} contact` : `${excelData.rows.length} Excel`;
    setBusyMsg(`Generating ${countLabel} personalized PDFs...`);
    try {
      const mappingsOverride = buildMappingsOverride();
      const body = isGroupMode
        ? {
            templateId: Number(selectedTemplateId),
            sourceType: 'contact_group',
            contactGroupId: Number(selectedGroupId),
            mappingsOverride,
            ...(filenamePattern.trim() ? { filenamePattern: filenamePattern.trim() } : {}),
          }
        : {
            templateId: Number(selectedTemplateId),
            sourceType: 'excel_import',
            rows: excelData.rows,
            columnMapping,
            mappingsOverride,
            ...(filenamePattern.trim() ? { filenamePattern: filenamePattern.trim() } : {}),
          };
      const res = await apiRequest('/pdf/generate/bulk', {
        method: 'POST',
        auth: true,
        body,
      });

      const jobId = res.data?.jobId;
      if (res.data?.queued && jobId) {
        setBusyMsg(`Queued PDF generation (0/${res.data.totalCount || 0})...`);
        const unsub = socketClient.subscribe('pdf:job:progress', (evt) => {
          if (Number(evt?.jobId) === Number(jobId)) {
            setBusyMsg(`Generating PDFs: ${evt.completed || 0}/${evt.total || 0}...`);
          }
        });
        try {
          let finalJob = null;
          for (let attempt = 0; attempt < 90; attempt += 1) {
            await new Promise((r) => setTimeout(r, 800));
            const jobRes = await apiRequest(`/pdf/jobs/${jobId}`, { auth: true });
            const job = jobRes.data?.job || jobRes.data;
            const docs = jobRes.data?.documents || [];
            if (job && ['completed', 'partial', 'failed'].includes(job.status)) {
              finalJob = {
                jobId,
                status: job.status,
                totalCount: job.total_count,
                completedCount: job.completed_count,
                failedCount: job.failed_count,
                documents: docs,
              };
              break;
            }
            if (job) {
              setBusyMsg(`Generating PDFs: ${job.completed_count || 0}/${job.total_count || 0}...`);
            }
          }
          if (finalJob) {
            setBulkResult(finalJob);
            if (finalJob.status === 'failed') {
              notifyApiError({ code: 'JOB_STALLED', status: 500 });
            } else if (finalJob.failedCount > 0) {
              notifyWarning('Generated with some failures', `${finalJob.completedCount} generated, ${finalJob.failedCount} failed.`);
            } else {
              notifySuccess('Generated', `Generated ${finalJob.completedCount} of ${finalJob.totalCount} PDFs.`);
            }
          } else {
            notifyInfo('Still running', `Job #${jobId} is still running in the background. Check Send PDFs for status.`);
          }
        } finally {
          unsub();
        }
      } else {
        setBulkResult(res.data);
        notifySuccess('Done', res.message);
      }
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    } finally {
      setBusyMsg(null);
    }
  };

  const handleViewDoc = async (docId, filename) => {
    try {
      const blob = await apiDownloadBlob(`/pdf/documents/${docId}/download`, { auth: true });
      const pdfBlob = new Blob([blob], { type: 'application/pdf' });
      const url = URL.createObjectURL(pdfBlob);
      setPdfViewer((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { url, filename: filename || `document-${docId}.pdf`, docId };
      });
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    }
  };

  const closePdfViewer = () => {
    setPdfViewer((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const handleDownloadDoc = async (docId, filename) => {
    try {
      const blob = await apiDownloadBlob(`/pdf/documents/${docId}/download`, { auth: true });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `document-${docId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    }
  };

  const handleRenameDoc = async (docId) => {
    const cleanDraft = String(renameDraft || '').trim();
    if (!cleanDraft) {
      notifyWarning('Filename required', 'Please enter a valid PDF filename.');
      return;
    }
    setRenamingSaving(true);
    try {
      const res = await apiRequest(`/pdf/documents/${docId}/rename`, {
        method: 'PATCH',
        auth: true,
        body: { filename: cleanDraft },
      });
      const nextName = res?.data?.filename;
      if (nextName) {
        setBulkResult((prev) =>
          prev
            ? {
                ...prev,
                documents: (prev.documents || []).map((d) =>
                  Number(d.id) === Number(docId) ? { ...d, filename: nextName } : d
                ),
              }
            : prev
        );
        setPdfViewer((prev) =>
          prev && Number(prev.docId) === Number(docId) ? { ...prev, filename: nextName } : prev
        );
        notifySuccess('Renamed', `Saved as ${nextName}`);
      }
      setRenamingDocId(null);
      setRenameDraft('');
    } catch (err) {
      notifyApiError(err);
    } finally {
      setRenamingSaving(false);
    }
  };

  const previewFilename = useMemo(() => {
    const rows = dataSourceMode === 'contact_group' ? groupContacts : excelData?.rows || [];
    const activeRow = rows[activeRowIndex] || rows[0] || { first_name: 'Devashish', full_name: 'Devashish Patel' };
    const norm = (str) => String(str || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const lookup = (k) => {
      const tn = norm(k);
      for (const [ek, ev] of Object.entries(activeRow)) {
        if (ek.startsWith('_')) continue;
        if ((ek.toLowerCase() === String(k).toLowerCase() || norm(ek) === tn) && ev != null && String(ev).trim() !== '') {
          return String(ev).trim();
        }
      }
      return '';
    };
    const pat = filenamePattern.trim();
    let base = pat
      ? pat.replace(/\{([a-zA-Z0-9_ .-]+)\}/g, (_m, k) => lookup(k))
      : lookup('full_name') || lookup('first_name') || lookup('guest_name') || lookup('name') || 'recipient-1';
    base = base
      .replace(/[\\/]+/g, '-')
      .replace(/\.pdf$/i, '')
      .replace(/[^a-zA-Z0-9._ -]+/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, 80);
    return `${base || 'document'}.pdf`;
  }, [filenamePattern, dataSourceMode, groupContacts, excelData?.rows, activeRowIndex]);

  const handleDownloadAllZip = async (jobId) => {
    try {
      const blob = await apiDownloadBlob(`/pdf/jobs/${jobId}/download-all`, { auth: true });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `generated-pdfs-job-${jobId}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err?.code === 'FILE_NOT_AVAILABLE') {
        notifyApiError(err, {
          action: { label: 'Regenerate', onClick: () => handleGenerateBulk() },
        });
      } else {
        notifyApiError(err);
      }
    }
  };

  const pageCount = pdfDocProxy?.numPages || activeTemplate?.page_count || 1;
  const pageMappings = mappings.filter((m) => Number(m.pageNumber) === Number(currentPage));
  const extraMappings = useMemo(
    () => mappings.filter((m) => !FIELD_TO_QUICK_SECTION[m.fieldKey]),
    [mappings]
  );
  const pageOptions = useMemo(
    () => Array.from({ length: pageCount }, (_, i) => ({ value: i + 1, label: `Pg ${i + 1}` })),
    [pageCount]
  );

  const fieldChoices = useMemo(() => {
    const set = new Map();
    dynamicFields.forEach((f) => set.set(f.field_key, `${f.label} (${f.field_key})`));
    (excelData?.columns || []).forEach((col) => {
      const k = normalizeKey(col);
      if (k && !set.has(k)) set.set(k, `${col} (from Excel)`);
    });
    return Array.from(set.entries()).map(([value, label]) => ({ value, label }));
  }, [dynamicFields, excelData]);

  const renderQuickFieldItem = (
    fieldKey,
    { title, placeholder, multiline = false, rows = 2, isRecipient = false }
  ) => {
    const box = findQuickBox(isRecipient ? ['guest_name', 'voter_name'] : fieldKey);
    const effectiveKey = box?.fieldKey || fieldKey;
    const currentValue =
      box !== null
        ? box.defaultManualValue ?? ''
        : QUICK_FIELD_DEFAULTS[effectiveKey]?.defaultManualValue || '';
    const currentBoxPage = box?.pageNumber || currentPage || 1;
    const focusBoxPage = () => {
      if (box) {
        setSelectedMappingId(box.id);
        setCurrentPage(Number(box.pageNumber || 1));
      }
    };

    return (
      <div
        key={effectiveKey}
        style={{
          padding: 12,
          borderRadius: 12,
          background: 'rgba(255, 255, 255, 0.35)',
          border:
            box && box.id === selectedMappingId
              ? '1.5px solid #7B68EE'
              : '1px solid rgba(0, 0, 0, 0.06)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            marginBottom: 6,
            flexWrap: 'wrap',
          }}
        >
          <Space size={6} wrap>
            <Text strong style={{ fontSize: 13 }}>{title}</Text>
            {isRecipient && (
              <StatusTag color="purple" value="Auto from Excel / Group" label="Auto from Excel / Group" style={{ margin: 0, fontSize: 11 }} />
            )}
          </Space>
          <StatusTag value={`Page ${currentBoxPage}`} label={`Page ${currentBoxPage}`} style={{ margin: 0, fontSize: 11 }} />
        </div>

        {multiline ? (
          <AppInput.TextArea
            rows={rows}
            value={currentValue}
            placeholder={placeholder}
            onFocus={focusBoxPage}
            onChange={(e) => upsertQuickField(effectiveKey, { defaultManualValue: e.target.value })}
          />
        ) : (
          <AppInput
            value={currentValue}
            placeholder={placeholder}
            onFocus={focusBoxPage}
            onChange={(e) => upsertQuickField(effectiveKey, { defaultManualValue: e.target.value })}
          />
        )}

        {isRecipient && excelData?.columns?.length > 0 && (
          <div style={{ marginTop: 8 }}>
            <Text style={{ fontSize: 11.5, color: 'var(--neu-muted)', display: 'block', marginBottom: 4 }}>
              Matched Excel Column (for guest names)
            </Text>
            <AppSelect
              size="small"
              style={{ width: '100%' }}
              allowClear
              placeholder="Auto-matched by column name"
              value={columnMapping[effectiveKey]}
              onChange={(col) => setColumnMapping((prev) => ({ ...prev, [effectiveKey]: col }))}
              options={excelData.columns.map((c) => ({ value: c, label: c }))}
            />
          </div>
        )}
      </div>
    );
  };

  const renderQuickEditPanel = () => {
    const activeSectionDef = QUICK_SECTIONS.find((s) => s.key === quickSection);
    const activeSectionPages = new Set(
      mappings
        .filter((m) => activeSectionDef?.fieldKeys.includes(m.fieldKey))
        .map((m) => Number(m.pageNumber))
    );
    const isWeddingMode =
      activeTemplate?.category === 'Wedding' ||
      mappings.some((m) => ['couple_names', 'events_schedule'].includes(m.fieldKey));
    const fieldsForExtraTab = isWeddingMode ? extraMappings : mappings;

    const sectionOptions = isWeddingMode
      ? [
          { label: 'Guest & Couple', value: 'welcome' },
          { label: 'Date & Venue', value: 'wedding' },
          { label: 'Events', value: 'events' },
          { label: 'Family', value: 'family' },
          ...(extraMappings.length > 0
            ? [{ label: `Other (${extraMappings.length})`, value: 'extra' }]
            : []),
        ]
      : [{ label: `Template Fields (${mappings.length})`, value: 'extra' }];

    const effectiveQuickSection = isWeddingMode ? quickSection : 'extra';

    const recipientCount =
      dataSourceMode === 'contact_group' ? groupContacts.length : excelData?.rows?.length || 0;

    return (
      <Card
        className="neu-card"
        variant="borderless"
        title="Quick Edit Card Details"
      >
        {!selectedTemplateId ? (
          <div className="neu-inset" style={{ padding: 16 }}>
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              <Text strong style={{ fontSize: 15, color: 'var(--neu-heading)' }}>
                How to create personalized PDFs
              </Text>
              <Text style={{ fontSize: 14.5, color: 'var(--neu-text)', lineHeight: 1.6 }}>
                1. Upload a PDF template on the left
                <br />
                2. Add guest names or pick a contact group
                <br />
                3. Click or drag on the PDF to place fields
              </Text>
            </Space>
          </div>
        ) : (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            {mappings.length === 0 && (
              <div className="inset" style={{ padding: 14 }}>
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <Text strong>No mapped boxes on this PDF yet</Text>
                  <Text style={{ fontSize: 12.5, color: 'var(--neu-muted)' }}>
                    Add a field box and click or drag on the PDF to map your Excel/CSV or custom fields.
                  </Text>
                  <Space wrap size={8}>
                    <AppButton
                      type="primary"
                      size="small"
                      icon={<PlusOutlined />}
                      onClick={() => {
                        setStudioView('manual');
                        setMode('edit');
                        setClickToPlace(true);
                      }}
                    >
                      Add Field on Page {currentPage}
                    </AppButton>
                    <AppButton size="small" onClick={() => setStudioView('manual')}>
                      Open Manual Settings
                    </AppButton>
                  </Space>
                </Space>
              </div>
            )}

            <Segmented
              block
              size="small"
              value={effectiveQuickSection}
              onChange={(val) => {
                setQuickSection(val);
                const def = QUICK_SECTIONS.find((s) => s.key === val);
                const firstBox = def ? findQuickBox(def.fieldKeys) : fieldsForExtraTab[0];
                if (firstBox) {
                  setSelectedMappingId(firstBox.id);
                  setCurrentPage(Number(firstBox.pageNumber || 1));
                }
              }}
              options={sectionOptions}
            />

            {effectiveQuickSection === 'welcome' && (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {renderQuickFieldItem('guest_name', {
                  title: 'Guest / Recipient Name',
                  placeholder: 'Default text when no Excel is loaded',
                  isRecipient: true,
                })}
                {renderQuickFieldItem('invitation_note', {
                  title: 'Invitation Message',
                  placeholder: 'Cordially invite you to the wedding ceremony of...',
                  multiline: true,
                  rows: 2,
                })}
                {renderQuickFieldItem('couple_names', {
                  title: 'Bride & Groom / Card Title',
                  placeholder: 'e.g. Aarohi & Vihaan',
                })}
              </Space>
            )}

            {effectiveQuickSection === 'wedding' && (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {renderQuickFieldItem('wedding_date', {
                  title: 'Wedding Date & Time',
                  placeholder: 'e.g. Sunday, 14 Feb 2027 · 7:00 PM Onwards',
                })}
                {renderQuickFieldItem('venue_name', {
                  title: 'Venue & Address',
                  placeholder: 'e.g. The Oberoi Rajvilas, Jaipur',
                  multiline: true,
                  rows: 2,
                })}
              </Space>
            )}

            {effectiveQuickSection === 'events' && (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {renderQuickFieldItem('events_schedule', {
                  title: 'Ceremony Events (one per line)',
                  placeholder: 'Haldi & Mehendi · 13 Feb 4:00 PM\nSangeet · 13 Feb 8:00 PM\nWedding · 14 Feb 7:00 PM',
                  multiline: true,
                  rows: 4,
                })}
              </Space>
            )}

            {effectiveQuickSection === 'family' && (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {renderQuickFieldItem('family_names', {
                  title: 'Host Family Names',
                  placeholder: 'e.g. With Best Compliments: Sharma & Mehra Families',
                  multiline: true,
                  rows: 2,
                })}
              </Space>
            )}

            {effectiveQuickSection === 'extra' && (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {fieldsForExtraTab.map((box) => {
                  const isLong =
                    String(box.defaultManualValue || '').includes('\n') ||
                    String(box.defaultManualValue || '').length > 55;
                  return (
                    <div
                      key={box.id}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        background: 'rgba(255, 255, 255, 0.35)',
                        border:
                          box.id === selectedMappingId
                            ? '1.5px solid #7B68EE'
                            : '1px solid rgba(0, 0, 0, 0.06)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginBottom: 6,
                          gap: 8,
                        }}
                      >
                        <Space size={6} wrap>
                          <Text strong style={{ fontSize: 13 }}>
                            {box.displayLabel || box.fieldKey}
                          </Text>
                          {box.sourceMode === 'dynamic_field' && (
                            <StatusTag color="purple" value="Per-Recipient" label="Per-Recipient" style={{ margin: 0, fontSize: 10 }} />
                          )}
                        </Space>
                        <StatusTag value={`Page ${box.pageNumber || 1}`} label={`Page ${box.pageNumber || 1}`} style={{ margin: 0, fontSize: 11 }} />
                      </div>
                      {isLong ? (
                        <AppInput.TextArea
                          rows={2}
                          value={box.defaultManualValue || ''}
                          placeholder={`Enter ${box.displayLabel || box.fieldKey}`}
                          onFocus={() => {
                            setSelectedMappingId(box.id);
                            setCurrentPage(Number(box.pageNumber || 1));
                          }}
                          onChange={(e) =>
                            setMappings((prev) =>
                              prev.map((m) =>
                                m.id === box.id ? { ...m, defaultManualValue: e.target.value } : m
                              )
                            )
                          }
                        />
                      ) : (
                        <AppInput
                          value={box.defaultManualValue || ''}
                          placeholder={`Enter ${box.displayLabel || box.fieldKey}`}
                          onFocus={() => {
                            setSelectedMappingId(box.id);
                            setCurrentPage(Number(box.pageNumber || 1));
                          }}
                          onChange={(e) =>
                            setMappings((prev) =>
                              prev.map((m) =>
                                m.id === box.id ? { ...m, defaultManualValue: e.target.value } : m
                              )
                            )
                          }
                        />
                      )}
                      {box.sourceMode === 'dynamic_field' && excelData?.columns?.length > 0 && (
                        <div style={{ marginTop: 8 }}>
                          <Text style={{ fontSize: 11.5, color: 'var(--neu-muted)', display: 'block', marginBottom: 4 }}>
                            Matched Excel Column
                          </Text>
                          <AppSelect
                            size="small"
                            style={{ width: '100%' }}
                            allowClear
                            placeholder="Auto-matched by column name"
                            value={columnMapping[box.fieldKey]}
                            onChange={(col) =>
                              setColumnMapping((prev) => ({ ...prev, [box.fieldKey]: col }))
                            }
                            options={excelData.columns.map((c) => ({ value: c, label: c }))}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </Space>
            )}

            {mappings.length > 0 && (
              <div>
                <Text style={{ fontSize: 11.5, color: 'var(--neu-muted)', display: 'block', marginBottom: 6 }}>
                  Card Page Map (click a page to jump)
                </Text>
                <Space wrap size={[6, 6]}>
                  {Array.from({ length: pageCount }, (_, i) => i + 1).map((pg) => {
                    const labels = mappings
                      .filter((m) => Number(m.pageNumber) === pg)
                      .map((m) => m.displayLabel || m.fieldKey);
                    return (
                      <StatusTag
                        key={pg}
                        color={currentPage === pg ? 'purple' : 'default'}
                        value={`Pg ${pg}: ${labels.length > 0 ? labels.join(', ') : 'Empty'}`}
                        label={`Pg ${pg}: ${labels.length > 0 ? labels.join(', ') : 'Empty'}`}
                        style={{ cursor: 'pointer', margin: 0 }}
                        onClick={() => setCurrentPage(pg)}
                      />
                    );
                  })}
                </Space>
              </div>
            )}

            <Divider style={{ margin: '6px 0' }} />

            <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
              <Space wrap>
                <AppButton icon={<SaveOutlined />} onClick={handleSaveMappings}>
                  Save Layout
                </AppButton>
                <AppButton icon={<FilePdfOutlined />} onClick={handlePreviewSinglePdf}>
                  Test PDF
                </AppButton>
              </Space>
              <AppButton
                type="primary"
                icon={<ThunderboltOutlined />}
                onClick={handleGenerateBulk}
                disabled={
                  !selectedTemplateId ||
                  (dataSourceMode === 'contact_group' ? !selectedGroupId : !excelData?.rows?.length)
                }
              >
                Generate ({recipientCount})
              </AppButton>
            </Space>

            <Text style={{ fontSize: 12, color: 'var(--neu-muted)' }}>
              Want to upload your own PDF, move boxes, or change fonts, colors &amp; page layout? Open{' '}
              <AppButton
                type="link"
                size="small"
                style={{ padding: 0, height: 'auto' }}
                onClick={() => setStudioView('manual')}
              >
                Manual Settings
              </AppButton>
              .
            </Text>
          </Space>
        )}
      </Card>
    );
  };

  return (
    <AppShell>
      {!pdfGenEnabled ? (
        <ModuleDisabledState featureName="Template & PDF Studio" />
      ) : (
      <PageContainer>
        <PageToolbar
          left={
            <Segmented
              value={studioView}
              onChange={(v) => setStudioView(v)}
              options={[
                { label: 'Quick Edit', value: 'quick', icon: <HeartOutlined /> },
                { label: 'Manual Settings', value: 'manual', icon: <SlidersOutlined /> },
              ]}
            />
          }
          right={
            <>
              <AppButton icon={<FilePdfOutlined />} onClick={handlePreviewSinglePdf} disabled={!selectedTemplateId || !canPdfExport}>
                Test PDF
              </AppButton>
              <ActionButton
                icon={<ThunderboltOutlined />}
                onClick={handleGenerateBulk}
                disabled={
                  !canPdfAdd ||
                  !selectedTemplateId ||
                  (dataSourceMode === 'contact_group' ? !selectedGroupId : !excelData?.rows?.length)
                }
              >
                Generate ({dataSourceMode === 'contact_group' ? groupContacts.length : excelData?.rows?.length || 0})
              </ActionButton>
            </>
          }
        />

        {authReady && !user && (
          <Alert
            type="warning"
            showIcon
            message="Sign in to upload PDF templates and Excel files"
            action={
              <Link href="/login">
                <AppButton size="small" type="primary">Sign In</AppButton>
              </Link>
            }
          />
        )}

        {busyMsg && <Alert type="info" showIcon message={busyMsg} />}

        {/* Step 1 (Your Uploaded PDF Templates) & Step 2 (Guest Names Source) Clean Bar */}
        <Card className="neu-card" variant="borderless">
          <Row gutter={[24, 16]} align="top">
            <Col xs={24} xl={13} style={{ minWidth: 0 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  marginBottom: 8,
                }}
              >
                <Text strong>Step 1 · Your Uploaded PDF Templates</Text>
              </div>
                <Space wrap>
                  <label className="button button--primary button--compact" style={{ cursor: 'pointer' }}>
                    <UploadOutlined />
                    <span>Upload Your PDF</span>
                    <AppInput
                      type="file"
                      accept="application/pdf,.pdf"
                      style={{ display: 'none' }}
                      onChange={handleUploadPdfTemplate}
                      disabled={!user || !canTplAdd}
                    />
                  </label>
                  <AppSelect
                    style={{ minWidth: 230 }}
                    placeholder="Select saved workspace PDF..."
                    aria-label="Select PDF template"
                    value={selectedTemplateId}
                    onChange={handleSelectTemplate}
                    options={templates.map((t) => ({
                      value: Number(t.id),
                      label: `${t.name} (${t.page_count} pg)${t.status === 'archived' ? ' [Archived]' : ''}`,
                    }))}
                  />
                  <AppButton
                    icon={<EditOutlined />}
                    aria-label="Edit template metadata"
                    disabled={!activeTemplate || !canTplEdit}
                    onClick={openEditTemplateModal}
                  />
                  <Popconfirm
                    title="Delete this PDF template?"
                    okText="Delete"
                    cancelText="Cancel"
                    onConfirm={handleDeleteTemplate}
                    disabled={!activeTemplate}
                  >
                    <AppButton
                      danger
                      icon={<DeleteOutlined />}
                      aria-label="Delete selected template"
                      disabled={!activeTemplate || !canTplDelete}
                    >
                      Delete PDF
                    </AppButton>
                  </Popconfirm>
                </Space>
            </Col>

            <Col xs={24} xl={11} style={{ minWidth: 0 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <Space wrap size={12}>
                  <Text strong>Step 2 · Guest Names Source</Text>
                  <Segmented
                    size="small"
                    value={dataSourceMode}
                    onChange={(val) => {
                      setDataSourceMode(val);
                      setActiveRowIndex(0);
                    }}
                    options={[
                      { label: 'Excel (.xlsx)', value: 'excel' },
                      { label: 'Contact Group', value: 'contact_group' },
                    ]}
                  />
                </Space>

                {dataSourceMode === 'excel' ? (
                  <Space wrap>
                    <ExcelUploadButton
                      className="button button--compact"
                      label={excelData ? `Sheet: ${excelData.filename} (${excelData.rowCount} rows)` : 'Upload Excel / CSV'}
                      onFileSelected={handleUploadExcel}
                      disabled={!user || !canPdfAdd}
                    />
                    <AppButton icon={<DownloadOutlined />} size="small" onClick={handleDownloadSampleExcel} disabled={!user || !canPdfExport}>
                      Download Sample .xlsx
                    </AppButton>
                    {excelData && (
                      <div style={{ width: '100%' }}>
                        <ExcelHeaderNotice
                          headerRow={excelData.headerRow || 1}
                          skippedRows={excelData.skippedRows || []}
                          headers={excelData.columns || []}
                          loading={Boolean(busyMsg)}
                          onChangeHeaderRow={(nextRow) => {
                            if (excelFileRef.current) {
                              handleUploadExcel(excelFileRef.current, { headerRow: nextRow });
                            }
                          }}
                        />
                      </div>
                    )}
                  </Space>
                ) : (
                  <Space wrap>
                    <AppSelect
                      style={{ minWidth: 240 }}
                      placeholder="Select contact group..."
                      aria-label="Select contact group for PDF generation"
                      value={selectedGroupId}
                      onChange={(val) => setSelectedGroupId(val)}
                      options={contactGroups.map((g) => ({
                        value: Number(g.id),
                        label: `${g.name} (${g.member_count} members)`,
                      }))}
                    />
                    <StatusTag color="purple" value={`${groupContacts.length} active contacts`} label={`${groupContacts.length} active contacts`} />
                  </Space>
                )}
              </div>
              <div
                style={{
                  marginTop: 10,
                  paddingTop: 10,
                  borderTop: '1px dashed rgba(0,0,0,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <Text style={{ fontSize: 12.5, color: 'var(--neu-muted)', whiteSpace: 'nowrap' }}>
                  PDF Filename Pattern:
                </Text>
                <AppInput
                  size="small"
                  allowClear
                  placeholder="{first_name}-card"
                  value={filenamePattern}
                  onChange={(e) => setFilenamePattern(e.target.value)}
                  style={{ maxWidth: 230 }}
                />
                <StatusTag color="geekblue" value={`Preview: ${previewFilename}`} label={`Preview: ${previewFilename}`} style={{ margin: 0, fontFamily: 'monospace' }} />
              </div>
            </Col>
          </Row>
        </Card>

        <Row gutter={[20, 20]} align="top">
          {/* Left / Live Multi-Page Card Preview */}
          <Col xs={24} xl={15} style={{ minWidth: 0 }}>
            <Card className="neu-card" variant="borderless">
              <Space style={{ width: '100%', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 12 }}>
                <Space wrap>
                  <AppButton
                    aria-label="Previous page"
                    icon={<LeftOutlined />}
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  />
                  {Array.from({ length: pageCount }, (_, i) => i + 1).map((pgNum) => {
                    const countOnPg = mappings.filter((m) => Number(m.pageNumber) === pgNum).length;
                    return (
                      <AppButton
                        key={pgNum}
                        type={currentPage === pgNum ? 'primary' : 'default'}
                        onClick={() => setCurrentPage(pgNum)}
                      >
                        Page {pgNum}{countOnPg > 0 ? ` (${countOnPg})` : ''}
                      </AppButton>
                    );
                  })}
                  <AppButton
                    aria-label="Next page"
                    icon={<RightOutlined />}
                    disabled={currentPage >= pageCount}
                    onClick={() => setCurrentPage((p) => Math.min(pageCount, p + 1))}
                  />
                </Space>

                <Space wrap>
                  <AppButton
                    aria-label="Zoom out PDF"
                    icon={<ZoomOutOutlined />}
                    onClick={() => setZoom((z) => Math.max(70, z - 15))}
                  />
                  <Text strong>{zoom}%</Text>
                  <AppButton
                    aria-label="Zoom in PDF"
                    icon={<ZoomInOutlined />}
                    onClick={() => setZoom((z) => Math.min(145, z + 15))}
                  />
                  {studioView === 'manual' && (
                    <>
                      <Segmented
                        size="small"
                        value={mode}
                        onChange={(v) => setMode(v)}
                        options={[
                          { label: 'Design', value: 'edit', icon: <EditOutlined /> },
                          { label: 'Preview', value: 'preview', icon: <EyeOutlined /> },
                        ]}
                      />
                      <AppButton
                        type={clickToPlace ? 'primary' : 'default'}
                        icon={<PlusOutlined />}
                        disabled={!selectedTemplateId}
                        onClick={() => {
                          setMode('edit');
                          setClickToPlace((v) => !v);
                        }}
                      >
                        {clickToPlace ? 'Drag on PDF to Select Area...' : 'Draw Field Box'}
                      </AppButton>
                      <AppButton
                        icon={<SaveOutlined />}
                        onClick={handleSaveMappings}
                        disabled={!selectedTemplateId || !canTplEdit}
                      >
                        Save Layout
                      </AppButton>
                      {mappings.length > 0 && (
                        <Popconfirm
                          title="Clear all field boxes from this template?"
                          okText="Clear All"
                          cancelText="Cancel"
                          onConfirm={() => {
                            setMappings([]);
                            setSelectedMappingId(null);
                            notifySuccess('Cleared', 'Cleared all field boxes. Draw new boxes or click Save Layout.');
                          }}
                        >
                          <AppButton danger size="small" icon={<DeleteOutlined />}>
                            Clear Boxes
                          </AppButton>
                        </Popconfirm>
                      )}
                    </>
                  )}
                </Space>
              </Space>

              {previewRows.length > 0 && (
                <div className="inset" style={{ padding: '10px 14px', marginBottom: 12 }}>
                  <Space style={{ width: '100%', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <Text strong>
                      Previewing {dataSourceMode === 'contact_group' ? 'Group Contact' : 'Excel Row'} {activeRowIndex + 1} of {previewRows.length}
                    </Text>
                    <Space wrap>
                      <Space size={4}>
                        <Text style={{ fontSize: 12, color: 'var(--neu-muted)' }}>Jump to #</Text>
                        <InputNumber
                          size="small"
                          min={1}
                          max={previewRows.length}
                          value={activeRowIndex + 1}
                          onChange={(val) => {
                            if (val && val >= 1 && val <= previewRows.length) {
                              setActiveRowIndex(val - 1);
                            }
                          }}
                          style={{ width: 72 }}
                          aria-label="Jump to row number"
                        />
                      </Space>
                      <AppButton
                        size="small"
                        disabled={activeRowIndex <= 0}
                        onClick={() => setActiveRowIndex((i) => Math.max(0, i - 1))}
                      >
                        ◀ Prev Row
                      </AppButton>
                      <AppButton
                        size="small"
                        disabled={activeRowIndex >= previewRows.length - 1}
                        onClick={() => setActiveRowIndex((i) => Math.min(previewRows.length - 1, i + 1))}
                      >
                        Next Row ▶
                      </AppButton>
                    </Space>
                  </Space>
                </div>
              )}

              <SectionErrorBoundary title="PDF Canvas" onRetry={() => loadWorkspaceData(selectedTemplateId)}>
              <div style={{ overflow: 'auto', maxWidth: '100%', padding: 12 }}>
                {selectedTemplateId ? (
                  <div
                    ref={overlayRef}
                    onMouseDown={handleCanvasMouseDown}
                    className="neu-canvas-surface"
                    style={{
                      position: 'relative',
                      margin: '0 auto',
                      width: canvasSize.width,
                      height: canvasSize.height,
                      cursor: clickToPlace ? 'crosshair' : 'default',
                      userSelect: 'none',
                      overflow: 'hidden',
                    }}
                  >
                    <canvas
                      ref={pdfCanvasRef}
                      style={{ display: 'block', width: '100%', height: '100%' }}
                    />

                    {drawRect && (
                      <div
                        style={{
                          position: 'absolute',
                          left: `${drawRect.xRatio * 100}%`,
                          top: `${drawRect.yRatio * 100}%`,
                          width: `${drawRect.widthRatio * 100}%`,
                          height: `${drawRect.heightRatio * 100}%`,
                          border: '2px dashed #7B68EE',
                          background: 'rgba(123, 104, 238, 0.18)',
                          borderRadius: 4,
                          pointerEvents: 'none',
                          zIndex: 10,
                        }}
                      />
                    )}

                    {pageMappings.map((box) => {
                      const isSelected = box.id === selectedMappingId && mode === 'edit';
                      const text = resolvePreviewText(box);
                      return (
                        <div
                          key={box.id}
                          role="button"
                          tabIndex={0}
                          aria-label={`Field placement ${box.displayLabel}`}
                          onMouseDown={(e) => {
                            if (studioView === 'manual' && !clickToPlace) {
                              startDrag(e, box);
                            }
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedMappingId(box.id);
                            if (studioView === 'quick') {
                              setQuickSection(FIELD_TO_QUICK_SECTION[box.fieldKey] || 'extra');
                            }
                          }}
                          style={{
                            position: 'absolute',
                            left: `${box.xRatio * 100}%`,
                            top: `${box.yRatio * 100}%`,
                            width: `${box.widthRatio * 100}%`,
                            height: `${box.heightRatio * 100}%`,
                            border:
                              mode === 'edit'
                                ? isSelected
                                  ? '2px solid #7B68EE'
                                  : '1.5px dashed #475569'
                                : 'none',
                            background:
                              mode === 'edit'
                                ? isSelected
                                  ? 'rgba(123, 104, 238, 0.14)'
                                  : 'rgba(255, 255, 255, 0.72)'
                                : 'transparent',
                            borderRadius: 4,
                            padding: '4px 8px',
                            boxSizing: 'border-box',
                            cursor: studioView === 'manual' && mode === 'edit' ? 'move' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent:
                              box.alignment === 'center'
                                ? 'center'
                                : box.alignment === 'right'
                                  ? 'flex-end'
                                  : 'flex-start',
                            textAlign: box.alignment,
                            color: box.fontColor,
                            fontFamily:
                              box.fontFamily === 'TimesRoman'
                                ? 'Georgia, serif'
                                : box.fontFamily === 'Courier'
                                  ? 'monospace'
                                  : 'inherit',
                            fontSize: computePreviewFontSize(box, text),
                            fontWeight: 600,
                            overflow: isSelected ? 'visible' : 'hidden',
                          }}
                        >
                          {mode === 'edit' && (studioView === 'manual' || isSelected) && (
                            <span
                              style={{
                                position: 'absolute',
                                top: -17,
                                left: 0,
                                fontSize: 10,
                                background: isSelected ? '#7B68EE' : '#475569',
                                color: '#fff',
                                padding: '0 6px',
                                borderRadius: 4,
                                whiteSpace: 'nowrap',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                              }}
                            >
                              {studioView === 'manual' && <DragOutlined />} {box.displayLabel}
                            </span>
                          )}
                          {studioView === 'manual' &&
                          mode === 'edit' &&
                          isSelected &&
                          box.sourceMode === 'manual_entry' &&
                          !String(box.defaultManualValue || '').includes('\n') ? (
                            <AppInput
                              aria-label={`Manual text for ${box.displayLabel}`}
                              value={box.defaultManualValue || ''}
                              onMouseDown={(e) => e.stopPropagation()}
                              onChange={(e) => updateSelected({ defaultManualValue: e.target.value })}
                              style={{
                                width: '100%',
                                border: 'none',
                                background: 'transparent',
                                color: box.fontColor,
                                fontFamily: 'inherit',
                                fontSize: 'inherit',
                                fontWeight: 'inherit',
                                textAlign: box.alignment,
                                outline: 'none',
                              }}
                            />
                          ) : (
                            <span
                              style={{
                                overflow: 'hidden',
                                width: '100%',
                                whiteSpace: box.wordWrap === false ? 'nowrap' : 'pre-line',
                                lineHeight: 1.28,
                              }}
                            >
                              {text}
                            </span>
                          )}
                          {isSelected && studioView === 'manual' && (
                            <span
                              role="slider"
                              tabIndex={0}
                              aria-label={`Resize ${box.displayLabel}`}
                              aria-valuenow={Math.round(box.widthRatio * 100)}
                              onMouseDown={(e) => startResize(e, box)}
                              style={{
                                position: 'absolute',
                                right: -5,
                                bottom: -5,
                                width: 12,
                                height: 12,
                                borderRadius: 3,
                                background: '#7B68EE',
                                border: '2px solid #FFFFFF',
                                cursor: 'nwse-resize',
                                boxShadow: '0 1px 4px rgba(0,0,0,0.35)',
                              }}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="inset" style={{ textAlign: 'center', width: '100%', padding: 28 }}>
                    <FilePdfOutlined style={{ fontSize: 44, color: 'var(--neu-accent)' }} />
                    <Title level={4} style={{ marginTop: 10 }}>
                      Upload Your PDF Template
                    </Title>
                    <Paragraph>
                      Upload any single or multi-page PDF design from your workspace, then draw placement boxes and map dynamic fields or Excel columns.
                    </Paragraph>
                    <label className="button button--primary" style={{ cursor: 'pointer', display: 'inline-flex' }}>
                      <UploadOutlined />
                      <span>Upload Your PDF</span>
                      <AppInput
                        type="file"
                        accept="application/pdf,.pdf"
                        style={{ display: 'none' }}
                        onChange={handleUploadPdfTemplate}
                      />
                    </label>
                  </div>
                )}
              </div>
              </SectionErrorBoundary>
            </Card>
          </Col>

          {/* Right Panel: Quick Edit (Default) or Manual Box Inspector */}
          <Col xs={24} xl={9} style={{ minWidth: 0 }}>
            <Space direction="vertical" size={20} style={{ width: '100%' }}>
              {studioView === 'quick' ? (
                renderQuickEditPanel()
              ) : (
              <Card
                className="neu-card"
                variant="borderless"
                title="Placement Box Inspector"
                extra={
                  <Space size={6}>
                    <AppButton
                      size="small"
                      icon={<HeartOutlined />}
                      onClick={() => setStudioView('quick')}
                    >
                      Quick Edit
                    </AppButton>
                    {selectedMapping && (
                      <AppButton
                        danger
                        size="small"
                        aria-label="Remove placement box"
                        icon={<DeleteOutlined />}
                        onClick={deleteSelected}
                      />
                    )}
                  </Space>
                }
              >
                {selectedMapping ? (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Segmented
                      block
                      value={selectedMapping.sourceMode}
                      onChange={(val) => updateSelected({ sourceMode: val })}
                      options={[
                        { label: 'Excel / Field', value: 'dynamic_field' },
                        { label: 'Manual Text', value: 'manual_entry' },
                        { label: 'Hybrid', value: 'hybrid' },
                      ]}
                    />

                    {selectedMapping.sourceMode !== 'manual_entry' && (
                      <div>
                        <Text style={{ fontSize: 12 }}>Template Field Key</Text>
                        <AppSelect
                          style={{ width: '100%' }}
                          showSearch
                          value={selectedMapping.fieldKey}
                          onChange={(val) =>
                            updateSelected({
                              fieldKey: val,
                              displayLabel: val,
                            })
                          }
                          options={fieldChoices}
                        />
                      </div>
                    )}

                    {selectedMapping.sourceMode !== 'dynamic_field' && (
                      <div>
                        <Text style={{ fontSize: 12 }}>Manual Value (editable directly inside box)</Text>
                        <AppInput
                          value={selectedMapping.defaultManualValue}
                          onChange={(e) => updateSelected({ defaultManualValue: e.target.value })}
                          placeholder="Type fixed text for this spot"
                        />
                      </div>
                    )}

                    {excelData?.columns?.length > 0 && selectedMapping.sourceMode !== 'manual_entry' && (
                      <div>
                        <Text style={{ fontSize: 12 }}>Map to Uploaded Excel Column</Text>
                        <AppSelect
                          style={{ width: '100%' }}
                          allowClear
                          placeholder="Auto-matched by name"
                          value={columnMapping[selectedMapping.fieldKey]}
                          onChange={(col) =>
                            setColumnMapping((prev) => ({ ...prev, [selectedMapping.fieldKey]: col }))
                          }
                          options={excelData.columns.map((c) => ({ value: c, label: c }))}
                        />
                      </div>
                    )}

                    <Row gutter={8}>
                      <Col span={12}>
                        <Text style={{ fontSize: 12 }}>Box Label</Text>
                        <AppInput
                          value={selectedMapping.displayLabel}
                          onChange={(e) => updateSelected({ displayLabel: e.target.value })}
                        />
                      </Col>
                      <Col span={12}>
                        <Text style={{ fontSize: 12 }}>Page</Text>
                        <InputNumber
                          min={1}
                          max={pageCount}
                          style={{ width: '100%' }}
                          value={selectedMapping.pageNumber}
                          onChange={(v) => {
                            if (!v) return;
                            updateSelected({ pageNumber: v });
                            setCurrentPage(v);
                          }}
                        />
                      </Col>
                    </Row>

                    <div>
                      <Text style={{ fontSize: 12 }}>Font Family</Text>
                      <AppSelect
                        style={{ width: '100%' }}
                        aria-label="Font family"
                        value={selectedMapping.fontFamily || 'NotoSans'}
                        onChange={(v) => updateSelected({ fontFamily: v })}
                        options={[
                          { value: 'NotoSans', label: 'Noto Sans (English / Gujarati / Hindi)' },
                          { value: 'Helvetica', label: 'Helvetica (Sans-serif)' },
                          { value: 'TimesRoman', label: 'Times Roman (Serif)' },
                          { value: 'Courier', label: 'Courier (Monospace)' },
                        ]}
                      />
                    </div>

                    <Row gutter={8}>
                      <Col span={8}>
                        <Text style={{ fontSize: 12 }}>Font Size</Text>
                        <InputNumber
                          min={8}
                          max={48}
                          style={{ width: '100%' }}
                          value={selectedMapping.fontSize}
                          onChange={(v) => v && updateSelected({ fontSize: v })}
                        />
                      </Col>
                      <Col span={8}>
                        <Text style={{ fontSize: 12, display: 'block' }}>Color</Text>
                        <AppInput
                          type="color"
                          aria-label="Text color"
                          value={selectedMapping.fontColor}
                          onChange={(e) => updateSelected({ fontColor: e.target.value })}
                          style={{ width: '100%', height: 32, border: 0, borderRadius: 8 }}
                        />
                      </Col>
                      <Col span={8}>
                        <Text style={{ fontSize: 12, display: 'block' }}>Align</Text>
                        <Space>
                          <AppButton
                            size="small"
                            aria-label="Align left"
                            type={selectedMapping.alignment === 'left' ? 'primary' : 'default'}
                            icon={<AlignLeftOutlined />}
                            onClick={() => updateSelected({ alignment: 'left' })}
                          />
                          <AppButton
                            size="small"
                            aria-label="Align center"
                            type={selectedMapping.alignment === 'center' ? 'primary' : 'default'}
                            icon={<AlignCenterOutlined />}
                            onClick={() => updateSelected({ alignment: 'center' })}
                          />
                          <AppButton
                            size="small"
                            aria-label="Align right"
                            type={selectedMapping.alignment === 'right' ? 'primary' : 'default'}
                            icon={<AlignRightOutlined />}
                            onClick={() => updateSelected({ alignment: 'right' })}
                          />
                        </Space>
                      </Col>
                    </Row>

                    <Space style={{ justifyContent: 'space-between', width: '100%' }}>
                      <Space>
                        <Switch
                          size="small"
                          checked={selectedMapping.wordWrap}
                          onChange={(v) => updateSelected({ wordWrap: v })}
                        />
                        <Text style={{ fontSize: 12 }}>Wrap</Text>
                      </Space>
                      <Space>
                        <Switch
                          size="small"
                          checked={selectedMapping.fitToBox}
                          onChange={(v) => updateSelected({ fitToBox: v })}
                        />
                        <Text style={{ fontSize: 12 }}>Fit to Box</Text>
                      </Space>
                    </Space>
                  </Space>
                ) : (
                  <Text type="secondary">
                    Click &ldquo;Draw Field Box&rdquo; and click on the PDF to place where Excel details appear.
                  </Text>
                )}
              </Card>
              )}

              {excelData?.rows?.length > 0 && (
                <Card
                  className="neu-card"
                  title={`Uploaded Excel Rows (${filteredExcelRows.length}${excelSearch.trim() ? ` of ${excelData.rowCount}` : ''})`}
                  variant="borderless"
                >
                  <AppInput
                    allowClear
                    prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
                    placeholder="Search name, phone, or any value..."
                    value={excelSearch}
                    onChange={(e) => setExcelSearch(e.target.value)}
                    style={{ marginBottom: 10 }}
                  />
                    <AppTable
                      tableId="template-studio-excel-rows"
                      size="small"
                      rowKey="_rowNumber"
                      pagination={{ pageSize: 6, showSizeChanger: true, pageSizeOptions: ['6', '20', '50'] }}
                      dataSource={filteredExcelRows}
                      onRow={(rec) => {
                        const globalIdx = excelData.rows.findIndex((r) => r._rowNumber === rec._rowNumber);
                        return {
                          onClick: () => {
                            if (globalIdx >= 0) setActiveRowIndex(globalIdx);
                          },
                          style: {
                            cursor: 'pointer',
                            background: globalIdx === activeRowIndex ? 'rgba(123,104,238,0.12)' : undefined,
                          },
                        };
                      }}
                      columns={[
                        { title: 'Row', dataIndex: '_rowNumber', width: 60 },
                        ...excelData.columns.map((col) => ({
                          title: col,
                          dataIndex: col,
                          width: 130,
                          ellipsis: true,
                        })),
                      ]}
                    />
                </Card>
              )}
            </Space>
          </Col>
        </Row>

        {bulkResult && (
          <Card className="neu-card" variant="borderless">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                marginBottom: 14,
              }}
            >
              <Title level={5} style={{ margin: 0, whiteSpace: 'nowrap' }}>
                {`Generated PDFs — Job #${bulkResult.jobId} (${bulkResult.completedCount}/${bulkResult.totalCount})`}
              </Title>
              <Space wrap>
                <AppSelect
                  style={{ minWidth: 210 }}
                  placeholder="Pick WhatsApp Sender..."
                  value={selectedSenderId}
                  onChange={(v) => setSelectedSenderId(v)}
                  options={whatsappSenderOptions(whatsappAccounts)}
                />
                <Radio.Group size="small" value={pdfScheduleMode} onChange={(e) => setPdfScheduleMode(e.target.value)}>
                  <Radio.Button value="now">Now</Radio.Button>
                  <Radio.Button value="later">Schedule</Radio.Button>
                </Radio.Group>
                {pdfScheduleMode === 'later' && (
                  <DatePicker
                    showTime
                    needConfirm={false}
                    value={pdfScheduledAt}
                    onChange={setPdfScheduledAt}
                    disabledDate={(cur) => cur && cur.valueOf() < Date.now() - 86_400_000}
                    placeholder="Pick future date & time..."
                  />
                )}
                <AppButton
                  type="primary"
                  icon={<SendOutlined />}
                  loading={sendingJob}
                  disabled={!canPdfSend || !selectedSenderId}
                  onClick={handleSendJobViaWhatsapp}
                >
                  {pdfScheduleMode === 'later'
                    ? 'Schedule PDF Delivery'
                    : selectedDocIds.length > 0
                      ? `Send Selected (${selectedDocIds.length}) via WhatsApp`
                      : 'Send All via WhatsApp'}
                </AppButton>
                <AppButton
                  icon={<DownloadOutlined />}
                  onClick={() => handleDownloadAllZip(bulkResult.jobId)}
                >
                  Download All (.ZIP)
                </AppButton>
              </Space>
            </div>
            <AppInput
              allowClear
              prefix={<SearchOutlined style={{ color: 'var(--neu-muted)' }} />}
              placeholder="Filter generated PDFs by filename, name, or phone..."
              value={docSearch}
              onChange={(e) => setDocSearch(e.target.value)}
              style={{ marginBottom: 12, maxWidth: 420 }}
            />
              <AppTable
                tableId="template-studio-senders"
                size="small"
                rowKey={(rec) => Number(rec.id)}
                pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ['10', '25', '50', '100'] }}
                rowSelection={{
                  selectedRowKeys: selectedDocIds,
                  onChange: (keys) => setSelectedDocIds(keys.map(Number)),
                }}
                dataSource={(bulkResult.documents || []).filter((doc) => {
                  const q = docSearch.trim().toLowerCase();
                  if (!q) return true;
                  const rvText = Object.values(doc.rendered_values || {}).join(' ').toLowerCase();
                  return String(doc.filename || '').toLowerCase().includes(q) || rvText.includes(q);
                })}
                columns={[
                  { title: 'Doc ID', dataIndex: 'id', width: 80, render: (id) => <StatusTag value={`#${id}`} label={`#${id}`} /> },
                  {
                    title: 'Filename',
                    dataIndex: 'filename',
                    render: (f, rec) =>
                      renamingDocId === rec.id ? (
                        <Space size={4}>
                          <AppInput
                            size="small"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onPressEnter={() => handleRenameDoc(rec.id)}
                            disabled={renamingSaving}
                            style={{ width: 190 }}
                            suffix=".pdf"
                          />
                          <AppButton
                            size="small"
                            type="primary"
                            icon={<CheckOutlined />}
                            loading={renamingSaving}
                            aria-label="Save filename"
                            onClick={() => handleRenameDoc(rec.id)}
                          />
                          <AppButton
                            size="small"
                            icon={<CloseOutlined />}
                            disabled={renamingSaving}
                            aria-label="Cancel rename"
                            onClick={() => {
                              setRenamingDocId(null);
                              setRenameDraft('');
                            }}
                          />
                        </Space>
                      ) : (
                        <Text code>{f}</Text>
                      ),
                  },
                  {
                    title: 'Values Placed',
                    dataIndex: 'rendered_values',
                    render: (rv) => {
                      const entries = Object.entries(rv || {}).filter(([k]) => !k.startsWith('_'));
                      if (entries.length === 0) return '—';
                      return (
                        <Text style={{ fontSize: 12.5, color: 'var(--neu-muted)' }}>
                          {entries.map(([k, v]) => `${k}: ${v}`).join(' · ')}
                        </Text>
                      );
                    },
                  },
                  {
                    title: 'Status',
                    dataIndex: 'status',
                    render: (s, rec) => {
                      const color =
                        s === 'sent'
                          ? 'green'
                          : s === 'failed'
                            ? 'red'
                            : s === 'scheduled'
                              ? 'purple'
                              : s === 'processing'
                                ? 'processing'
                                : s === 'skipped'
                                  ? 'gold'
                                  : 'blue';
                      const label =
                        s === 'sent'
                          ? 'Sent'
                          : s === 'scheduled'
                            ? 'Scheduled'
                            : s === 'processing'
                              ? 'Sending...'
                              : s;
                      return (
                        <Space size={6} wrap>
                          <StatusTag color={color} value={label} label={label} style={{ margin: 0, textTransform: 'capitalize' }} />
                          {s === 'scheduled' && rec.scheduledAt && (
                            <Text type="secondary" style={{ fontSize: 11.5 }}>
                              {new Date(rec.scheduledAt).toLocaleString()}
                            </Text>
                          )}
                          {rec.deliveryError && (
                            <Text type="danger" style={{ fontSize: 11.5 }}>
                              {rec.deliveryError}
                            </Text>
                          )}
                        </Space>
                      );
                    },
                  },
                  {
                    title: 'Actions',
                    render: (_, rec) => (
                      <Space size={6}>
                        <IconActionButton
                          size="small"
                          variant="primary"
                          title="View PDF"
                          description="Preview this generated PDF in the browser."
                          icon={<EyeOutlined />}
                          onClick={() => handleViewDoc(rec.id, rec.filename)}
                        />
                        <IconActionButton
                          size="small"
                          title="Download PDF"
                          description="Download this generated PDF file."
                          icon={<DownloadOutlined />}
                          onClick={() => handleDownloadDoc(rec.id, rec.filename)}
                        />
                        {canPdfAdd && rec.status === 'generated' && (
                          <IconActionButton
                            size="small"
                            icon={<EditOutlined />}
                            title="Rename PDF"
                            description="Change this generated PDF's filename before sending."
                            aria-label={`Rename ${rec.filename}`}
                            onClick={() => {
                              setRenamingDocId(rec.id);
                              setRenameDraft(String(rec.filename || '').replace(/\.pdf$/i, ''));
                            }}
                          />
                        )}
                      </Space>
                    ),
                  },
                ]}
              />
          </Card>
        )}
      </PageContainer>
      )}

      <FormModal
        open={Boolean(pendingBoxRect)}
        onCancel={() => setPendingBoxRect(null)}
        onOk={() => assignForm.submit()}
        okText="Place Field"
        title={`Assign Field on Page ${pendingBoxRect?.pageNumber || currentPage}`}
      >
        <AppForm form={assignForm} layout="vertical" onFinish={handleConfirmDrawnBox}>
          <AppForm.Item label="Field Source" name="sourceMode">
            <Segmented
              block
              options={[
                { label: 'Excel / Dynamic Field', value: 'dynamic_field' },
                { label: 'Fixed Manual Text', value: 'manual_entry' },
              ]}
            />
          </AppForm.Item>

          <AppForm.Item noStyle shouldUpdate={(prev, cur) => prev.sourceMode !== cur.sourceMode}>
            {({ getFieldValue }) =>
              getFieldValue('sourceMode') === 'manual_entry' ? (
                <>
                  <AppForm.Item label="Label" name="displayLabel" rules={[{ required: true, message: 'Enter a label' }]}>
                    <AppInput placeholder="e.g. Event Date" />
                  </AppForm.Item>
                  <AppForm.Item label="Fixed Text" name="defaultManualValue" rules={[{ required: true, message: 'Enter fixed text' }]}>
                    <AppInput.TextArea rows={2} placeholder="Text that stays the same on every PDF" />
                  </AppForm.Item>
                </>
              ) : (
                <>
                  {!excelData?.columns?.length && dataSourceMode === 'excel' && (
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 12 }}
                      message="Tip: Upload an Excel (.xlsx) or CSV file in Step 2 first to pick your exact columns here, or choose a standard field key below."
                    />
                  )}
                  {excelData?.columns?.length > 0 && (
                    <AppForm.Item label="Pick Column from Uploaded Excel / CSV" name="excelColumn">
                      <AppSelect
                        allowClear
                        showSearch
                        placeholder="Select uploaded column..."
                        options={excelData.columns.map((c) => ({ value: c, label: c }))}
                        onChange={(col) => {
                          if (col) {
                            assignForm.setFieldsValue({
                              fieldKey: normalizeKey(col) || col,
                              displayLabel: col,
                            });
                          }
                        }}
                      />
                    </AppForm.Item>
                  )}
                  <AppForm.Item
                    label="Field Key (matches Excel/CSV column or Dynamic Field)"
                    name="fieldKey"
                    rules={[{ required: true, message: 'Select or enter a field key' }]}
                  >
                    <AppSelect
                      showSearch
                      placeholder="Select a field..."
                      options={fieldChoices}
                      onChange={(val) => {
                        const found = dynamicFields.find((f) => f.field_key === val);
                        const labelText = String(found?.label || val || '');
                        queueMicrotask(() => {
                          assignForm.setFieldsValue({ displayLabel: labelText });
                        });
                      }}
                    />
                  </AppForm.Item>
                  <AppForm.Item label="Box Label" name="displayLabel">
                    <AppInput placeholder="e.g. Full Name" />
                  </AppForm.Item>
                </>
              )
            }
          </AppForm.Item>

          <Row gutter={12}>
            <Col span={12}>
              <AppForm.Item label="Font Size" name="fontSize">
                <InputNumber min={8} max={48} style={{ width: '100%' }} />
              </AppForm.Item>
            </Col>
            <Col span={12}>
              <AppForm.Item label="Alignment" name="alignment">
                <AppSelect
                  options={[
                    { value: 'left', label: 'Left' },
                    { value: 'center', label: 'Center' },
                    { value: 'right', label: 'Right' },
                  ]}
                />
              </AppForm.Item>
            </Col>
          </Row>
        </AppForm>
      </FormModal>

      <FormModal
        open={Boolean(pdfViewer)}
        onCancel={closePdfViewer}
        width={900}
        title={pdfViewer ? `Viewing: ${pdfViewer.filename}` : 'PDF Preview'}
        footer={[
          pdfViewer && (
            <AppButton
              key="dl"
              icon={<DownloadOutlined />}
              onClick={() => handleDownloadDoc(pdfViewer.docId, pdfViewer.filename)}
            >
              Download PDF
            </AppButton>
          ),
          <AppButton key="close" type="primary" onClick={closePdfViewer}>
            Close
          </AppButton>,
        ]}
      >
        {pdfViewer && (
          <iframe
            title={pdfViewer.filename}
            src={pdfViewer.url}
            style={{ width: '100%', height: '72vh', border: 'none', borderRadius: 10 }}
          />
        )}
      </FormModal>

      <FormModal
        open={editTplOpen}
        onCancel={() => setEditTplOpen(false)}
        onOk={() => tplForm.submit()}
        title="Edit PDF Template Details"
      >
        <AppForm form={tplForm} layout="vertical" onFinish={handleSaveTemplateMeta}>
          <AppForm.Item label="Template Name" name="name" rules={[{ required: true }]}>
            <AppInput />
          </AppForm.Item>
          <AppForm.Item label="Category" name="category">
            <AppInput placeholder="e.g. Invitation, Booth Slip, Certificate" />
          </AppForm.Item>
          <AppForm.Item label="Description" name="description">
            <AppInput.TextArea rows={2} />
          </AppForm.Item>
          <AppForm.Item label="Status" name="status">
            <AppSelect
              options={[
                { value: 'active', label: 'Active' },
                { value: 'archived', label: 'Archived' },
              ]}
            />
          </AppForm.Item>
        </AppForm>
      </FormModal>

      <WhatsappQrConnectModal
        open={qrConnectOpen}
        accountId={selectedSenderId}
        onClose={() => setQrConnectOpen(false)}
        onConnected={async (accId, phoneNumber) => {
          setQrConnectOpen(false);
          setSelectedSenderId(Number(accId));
          notifySuccess('Connected', `WhatsApp connected (${phoneNumber || 'Active'})! Click Send All via WhatsApp to deliver.`, {
            key: `wa-connected-${accId}`,
          });
          await loadWorkspaceData();
        }}
      />
      <SendVerifyModal {...sendVerifyModalProps} />
    </AppShell>
  );
}