import React, { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { UniversalDateTimePicker } from '../components/UniversalDateTimePicker';
import { DateRangePickerModal } from '../components/DateRangePickerModal';
import { ScrollableTimePickerModal } from '../components/ScrollableTimePickerModal';
import {
  AlertTriangle,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Coffee,
  ExternalLink,
  Eye,
  GitCommit,
  Image as ImageIcon,
  Images,
  Info,
  ListChecks,
  Lock,
  MapPin,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Sparkles,
  Store,
  Trash2,
  Upload,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  loadStoreApprovalWorkflow,
  formatApproverDisplayName,
  type PortalStore,
  type WorkflowStep,
} from '../services/storeApprovalWorkflow';
import { StoreDutyModal } from '../components/StoreDutyModal';
import { resolveApproverLevel, loadPositionAuthorities } from '../services/positions';
import {
  loadPhotoProofs,
  savePhotoProof,
  fetchPhotoProofDetails,
  syncPhotoProofToCloud,
  uploadDirectToGoogleDrive,
  uploadViaGoogleAppsScript,
  uploadGalleryPhotoProof,
  formatProofTimestamp,
  type PhotoProofItem,
} from '../services/photoProof';

import { TopBar } from '../components/TopBar';
import { WebNativeDateInput } from '../components/WebNativeDateInput';
import {
  loadActiveEventsActivities,
  loadCachedEventsActivities,
  isEventPassedOrDone,
  type PortalEventActivity,
} from '../services/eventsActivities';
import { dayOffOptions, payrollClassOptions, scheduleOptions } from '../constants/requestOptions';
import { supabase } from '../lib/supabase';
import type { AssistantDraft } from '../services/assistant';
import { loadMyFlexibleSchedule } from '../services/team';
import { updateMyPendingRequest, type MyRequest } from '../services/requests';
import {
  deleteEsarfDraft,
  isEsarfDraftRequest,
  saveEsarfDraft,
  type EsarfDraft,
} from '../services/esarfDrafts';
import { removeCacheItem } from '../lib/localCache';
import {
  fetchOffsetHistory,
  invalidateBalanceHistoryCache,
  loadCachedOffsetHistory,
  parseOffsetSourceRequestIdFromReason,
  parseOffsetSourceTransactionIdFromReason,
  type BalanceHistoryItem,
} from '../services/balanceHistory';
import { checkApproverActiveViewing, type ActiveViewerInfo } from '../services/requestViewerLock';
import { isAppOnline, useNetworkStatus } from '../services/network';
import { invalidateRequestsCache, getMyRequestsCacheKey } from '../services/requests';
import { enqueueOfflineItem, removeOfflineItem, removeRequestFromLocalCache } from '../services/offlineQueue';
import { ActiveReviewLockModal } from '../components/ActiveReviewLockModal';
import { formatEsarfDateRange, parseEsarfEntries, getDirectProofImageUrl, getExternalProofWebUrl, parseProofsFromReasonText } from '../components/EsarfDetailsView';
import { colors, fontWeights, radius, spacing } from '../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getSafeBottomInset } from '../utils/safeArea';
import { platformAlert } from '../utils/platformAlert';
import { withTimeout } from '../utils/withTimeout';
import type { RequestTypeCode } from '../types/domain';
import {
  calculateCreditedOffsetHours,
  calculateRequestHours,
  computeBreakMinutes,
  getUseOffsetValidationWarning,
  HALF_DAY_OFFSET_HOURS,
  isFioOrObOnly,
  isObAloneTransaction,
  isValidUseOffsetHours,
  MIN_OFFSETABLE_HOURS,
  parse12HourToken,
  parseDayOffList,
  roundOvertimeHours,
  WHOLE_DAY_OFFSET_HOURS,
} from '../utils/requestCalculations';
import {
  dateStringToDate,
  formatDateInput,
  formatTimeDisplay,
  formatTimeInput,
  getDaysBetweenYMD,
  hasReachedSixMonths,
  isValidEsarfDateRange,
  parse12HourDisplayTo24,
  parseEsarfDateRangeStringToYMD,
  timeStringToDate,
} from '../utils/dateTime';
import {
  isScheduledOtEntry,
  isOffsetTransaction,
  isOvertimeTransaction,
  isScheduledTransaction,
  isFirstApproverApproved,
} from '../utils/scheduledOt';

export type EsarfAttachment = {
  uri: string;
  source: 'photo_proof' | 'gallery' | 'camera';
  name?: string;
  timestamp?: string;
  locationText?: string;
  driveWebViewLink?: string | null;
  photoProofId?: string;
};

export type EsarfEntry = {
  id: string;
  transaction: string;
  dateFrom: string;
  dateTo: string;
  timeFrom: string;
  timeTo: string;
  breakFrom?: string;
  breakTo?: string;
  showBreakTime?: boolean;
  reason: string;
  proof?: EsarfAttachment | null;
  proofs?: EsarfAttachment[];
  eventId?: string;
  eventName?: string;
  offsetSourceRequestId?: string;
  offsetSourceTransactionId?: string;
  offsetSourceLabel?: string;
  offsetSourceReason?: string;
  dutyStoreId?: string | null;
  dutyStoreName?: string | null;
  workflowSteps?: WorkflowStep[];
  isLoadingWorkflow?: boolean;
};

export function getEntryProofs(entry?: EsarfEntry | null): EsarfAttachment[] {
  if (!entry) return [];
  if (Array.isArray(entry.proofs) && entry.proofs.length > 0) {
    return entry.proofs;
  }
  if (entry.proof) {
    return [entry.proof];
  }
  return [];
}

export function parseProofsFromRawReason(rawReason: string, defaultDate?: string): EsarfAttachment[] {
  if (!rawReason) return [];
  const parsed = parseProofsFromReasonText(rawReason);
  return parsed.map((p, idx) => {
    const isGallery = p.proofSource === 'gallery';
    return {
      uri: getDirectProofImageUrl(p.proofUrl),
      source: p.proofSource || (isGallery ? 'gallery' : 'photo_proof'),
      driveWebViewLink: getExternalProofWebUrl(p.proofUrl),
      name: isGallery
        ? `Gallery Photo ${idx + 1}`
        : (p.proofTime ? `${defaultDate ? `${defaultDate} • ` : ''}${p.proofTime}` : `Attached Proof ${idx + 1}`),
      timestamp: p.proofTime,
      locationText: p.proofLocation,
      photoProofId: p.proofId,
    };
  });
}

export function isProofAllowedForTransactions(transactionStr?: string | null): boolean {
  if (!transactionStr) return false;
  const keys = parseEntryTransactions(transactionStr);
  const allowed = ['fio', 'ot', 'offset', 'ob'];
  if (keys.some((k) => allowed.includes(k.toLowerCase()))) return true;
  const raw = transactionStr.toLowerCase();
  return (
    raw.includes('fio') ||
    raw.includes('failure to punch') ||
    raw.includes('ot') ||
    raw.includes('overtime') ||
    raw.includes('offset') ||
    raw.includes('ob') ||
    raw.includes('official business')
  );
}

export function isProofRequiredForTransactions(transactionStr?: string | null): boolean {
  if (!transactionStr) return false;
  const keys = parseEntryTransactions(transactionStr);
  if (keys.some((k) => k.toLowerCase() === 'fio')) return true;
  const raw = transactionStr.toLowerCase();
  return raw.includes('fio') || raw.includes('failure to punch');
}


type ValidationKey =
  | 'schedule'
  | 'dayOff'
  | 'payrollClass'
  | 'transactions'
  | 'dateFrom'
  | 'dateTo'
  | 'timeFrom'
  | 'timeTo'
  | 'totalHours'
  | 'reason';

type SectionKey = 'request' | 'transactions' | 'datetime';

const transactionOptions = [
  { key: 'ut', label: 'Undertime (UT)', shortLabel: 'UT', backendLabel: 'UT', requestType: 'overtime' },
  { key: 'ot', label: 'Overtime (OT)', shortLabel: 'OT', backendLabel: 'OT', requestType: 'overtime' },
  { key: 'fio', label: 'Failure to Punch In/Out (FIO)', shortLabel: 'FIO', backendLabel: 'FIO', requestType: 'overtime' },
  { key: 'ob', label: 'Official Business (OB)', shortLabel: 'OB', backendLabel: 'OB', requestType: 'overtime' },
  { key: 'offset', label: 'OT for Offset', shortLabel: 'OT for Offset', backendLabel: 'Offset', requestType: 'offset_earn' },
  { key: 'use_offset', label: 'Use Offset Balance', shortLabel: 'Use Offset Balance', backendLabel: 'Use Offset', requestType: 'use_offset' },
] satisfies { key: string; label: string; shortLabel: string; backendLabel: string; requestType: RequestTypeCode }[];

const INLINE_TIME_OPTIONS = [
  '06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30',
  '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30',
  '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30',
  '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00', '21:30',
  '22:00', '22:30', '23:00', '23:30', '00:00', '00:30', '01:00', '01:30',
  '02:00', '02:30', '03:00', '03:30', '04:00', '04:30', '05:00', '05:30',
];

export {
  MIN_OFFSETABLE_HOURS,
  WHOLE_DAY_OFFSET_HOURS,
  HALF_DAY_OFFSET_HOURS,
  calculateCreditedOffsetHours,
  isValidUseOffsetHours,
  getUseOffsetValidationWarning,
  roundOvertimeHours,
  isFioOrObOnly,
  isObAloneTransaction,
} from '../utils/requestCalculations';

const exclusiveTransactionGroups = [
  ['ut', 'ot'],
  ['ut', 'offset'],
  ['ut', 'use_offset'],
  ['ot', 'use_offset'],
  ['offset', 'use_offset'],
  ['ot', 'offset'],
];
function WebNativeTimePicker({ value, onChange }: { value: string; onChange: (val: string) => void }) {
  if (Platform.OS !== 'web') return null;
  return (
    <View style={{ marginVertical: 4, alignItems: 'center' }}>
      {React.createElement('input', {
        type: 'time',
        value,
        onChange: (e: any) => onChange(e.target.value || '09:00'),
        style: {
          fontSize: '15px',
          fontWeight: 'bold',
          padding: '8px 14px',
          borderRadius: '8px',
          border: '1px solid #cbd5e1',
          backgroundColor: '#ffffff',
          color: '#0f172a',
          outline: 'none',
          cursor: 'pointer',
        },
      })}
    </View>
  );
}

const NO_SCHEDULE_LABEL = 'No schedule';
const NO_DAY_OFF_LABEL = 'No day off';
const DAY_FULL_NAMES: Record<string, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

function getFriendlyErrorMessage(rawMessage: string): { title: string; message: string; isRetryable: boolean } {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('network connection was lost') || lower.includes('the network connection was lost')) {
    return {
      title: 'Network Connection Lost',
      message: 'The network connection was interrupted while communicating with the server. Your entries are safely preserved. Please verify your internet connection and tap Retry.',
      isRetryable: true,
    };
  }
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return {
      title: 'Submission Timed Out',
      message: 'The server took too long to respond. Your entries are safely preserved. Please check your internet connection and tap Retry.',
      isRetryable: true,
    };
  }
  if (lower.includes('fetch failed') || lower.includes('network request failed') || lower.includes('connection error')) {
    return {
      title: 'Connection Error',
      message: 'Unable to reach the server. Your entries are safely preserved. Please verify your internet connection and tap Retry.',
      isRetryable: true,
    };
  }
  if (lower.includes('insufficient offset balance')) {
    return {
      title: 'Insufficient Offset Balance',
      message: rawMessage,
      isRetryable: false,
    };
  }
  return {
    title: 'Submission Failed',
    message: rawMessage,
    isRetryable: true,
  };
}

export function ApplyEsarfScreen({
  name,
  username,
  photoUrl,
  employeeId,
  employeeName,
  userEmail,
  authUserId,
  offsetBalance = 0,
  profilePayrollClass,
  profileDateHired,
  profileEmployeeType,
  profileSchedule,
  profileDayOff,
  profileDepartmentName,
  profileCompanyName,
  profileStoreName,
  initialDraft,
  editingRequest,
  onAssistant,
  onBack,
  onSubmitted,
  onDraftSaved,
  onToast,
  notificationCount,
  onNotifications,
  onRefresh,
  mode = 'esarf',
}: {
  name?: string | null;
  username?: string | null;
  photoUrl?: string | null;
  employeeId?: string | null;
  employeeName?: string | null;
  userEmail?: string | null;
  authUserId?: string | null;
  offsetBalance?: number;
  profilePayrollClass?: string | null;
  profileDateHired?: string | null;
  profileEmployeeType?: string | null;
  profileSchedule?: string | null;
  profileDayOff?: string | null;
  profileDepartmentName?: string | null;
  profileCompanyName?: string | null;
  profileStoreName?: string | null;
  initialDraft?: Extract<AssistantDraft, { intent: 'draft_esarf_request' }> | null;
  editingRequest?: MyRequest | null;
  onAssistant?: () => void;
  onBack: () => void;
  onSubmitted?: () => void | Promise<void>;
  onDraftSaved?: () => void | Promise<void>;
  onToast?: (toast: { tone: 'success' | 'error' | 'warning'; title: string; message: string }) => void;
  notificationCount?: number;
  onNotifications?: () => void;
  onRefresh?: () => void | Promise<void>;
  mode?: 'esarf' | 'pre_approved_ot_offset';
}) {
  const isPreApprovedMode = mode === 'pre_approved_ot_offset';
  const draftUserKey = employeeId || authUserId || username || 'local_user';
  const isDraftEditing = isEsarfDraftRequest(editingRequest);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(
    isDraftEditing && editingRequest?.request_id ? editingRequest.request_id : null,
  );
  const [activeLockInfo, setActiveLockInfo] = useState<ActiveViewerInfo | null>(null);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const network = useNetworkStatus();
  const isOnline = network.isOnline;

  const handlePullRefresh = async () => {
    if (!onRefresh) return;
    setIsPullRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setIsPullRefreshing(false);
    }
  };
  const isOperationsDepartment = normalizeDepartmentName(profileDepartmentName).includes('operation');
  const operationsScopeLabel = isOperationsDepartment
    ? formatOperationsScopeLabel(profileDepartmentName, profileStoreName)
    : '';
  const fixedSchedule = normalizeSchedule(profileSchedule);
  const fixedDayOff = normalizeDayOff(profileDayOff);
  const initialSchedule = editingRequest?.time_schedule
    ? normalizeSchedule(editingRequest.time_schedule)
    : initialDraft?.fields.schedule
      ? normalizeSchedule(initialDraft.fields.schedule)
      : fixedSchedule;
  const initialDayOff = editingRequest?.day_off
    ? normalizeDayOff(editingRequest.day_off)
    : initialDraft?.fields.dayOff
      ? normalizeDayOff(initialDraft.fields.dayOff)
      : fixedDayOff;
  const initialPayrollClass = editingRequest?.payroll_class ?? initialDraft?.fields.payrollClass ?? profilePayrollClass ?? 'Select payroll class';
  const initialTransactions = initialDraft?.fields.transactions ?? [];
  const initialDateFrom = editingRequest?.date_from ?? initialDraft?.fields.dateFrom ?? '';
  const initialDateTo = editingRequest?.date_to ?? initialDraft?.fields.dateTo ?? initialDateFrom;
  const initialTimeFrom = editingRequest?.time_from ?? initialDraft?.fields.timeFrom ?? '';
  const initialTimeTo = editingRequest?.time_to ?? initialDraft?.fields.timeTo ?? '';
  const rawInitialReason = editingRequest?.reason ?? initialDraft?.fields.reason ?? '';
  const initialReason = (() => {
    let cleaned = rawInitialReason
      .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
      .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[Event:\s*([^\]]+)\]\s*/gi, (_match, ev) => {
        // If the remaining text already has the event title, don't keep it
        return '';
      })
      .trim();
    // Clean repeated "Event: <Title> Event: <Title>" or duplicate event strings
    cleaned = cleaned.replace(/(Event:\s*[^:\n]+?)\s+\1/gi, '$1').trim();
    return cleaned;
  })();
  const [schedule, setSchedule] = useState(initialSchedule);
  const [dayOff, setDayOff] = useState(initialDayOff);
  const [payrollClass, setPayrollClass] = useState(initialPayrollClass);
  const [isUserCustomSchedule, setIsUserCustomSchedule] = useState(Boolean(editingRequest?.time_schedule));
  const [isUserCustomDayOff, setIsUserCustomDayOff] = useState(Boolean(editingRequest?.day_off));
  const [dateHired, setDateHired] = useState<string | null>(profileDateHired ?? null);
  const [employeeType, setEmployeeType] = useState<string | null>(profileEmployeeType ?? null);

  useEffect(() => {
    if (profileDateHired) setDateHired(profileDateHired);
    if (profileEmployeeType) setEmployeeType(profileEmployeeType);
  }, [profileDateHired, profileEmployeeType]);

  useEffect(() => {
    let isMounted = true;
    async function resolveEmployeeDetails() {
      const empId = employeeId || authUserId;
      if (!empId) return;
      try {
        if (!dateHired) {
          const { data: assign } = await supabase
            .from('employee_assignments')
            .select('effective_from')
            .eq('employee_id', empId)
            .order('effective_from', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (isMounted && assign?.effective_from) {
            setDateHired(assign.effective_from);
          }
        }
        if (!employeeType) {
          const { data: detail } = await supabase
            .from('employee_profile_details')
            .select('employee_type')
            .eq('employee_id', empId)
            .maybeSingle();
          if (isMounted && detail?.employee_type) {
            setEmployeeType(detail.employee_type);
          }
        }
      } catch (_) { }
    }
    if (!dateHired || !employeeType) {
      resolveEmployeeDetails();
    }
    return () => {
      isMounted = false;
    };
  }, [employeeId, authUserId, dateHired, employeeType]);

  const isOtAllowed = (pClass: string = payrollClass) => {
    return isOvertimeAllowedForPayroll(pClass, { dateHired, employeeType });
  };

  const isOffsetAllowed = (pClass: string = payrollClass) => {
    return isOffsetAllowedForPayroll(pClass, { dateHired, employeeType });
  };

  const [entries, setEntries] = useState<EsarfEntry[]>(() => {
    const embeddedDraft = (editingRequest as any)?.__esarfDraft as EsarfDraft | undefined;
    if (embeddedDraft && Array.isArray(embeddedDraft.entries) && embeddedDraft.entries.length > 0) {
      return embeddedDraft.entries.map((d, idx) => ({
        id: d.id || String(idx + 1),
        transaction: d.transaction || (isPreApprovedMode ? 'ot' : ''),
        dateFrom: d.dateFrom || '',
        dateTo: d.dateTo || d.dateFrom || '',
        timeFrom: d.timeFrom || '',
        timeTo: d.timeTo || '',
        breakFrom: d.breakFrom || '',
        breakTo: d.breakTo || '',
        reason: d.reason || '',
        eventName: d.eventName,
        proof: d.proof ?? null,
        proofs: Array.isArray(d.proofs) ? d.proofs : [],
        workflowSteps: Array.isArray(d.workflowSteps) ? d.workflowSteps : undefined,
      }));
    }
    if (editingRequest) {
      const parsed = parseEsarfEntries(editingRequest);
      if (parsed.length > 0) {
        return parsed.map((p, idx) => {
          const key = parseTransactionStringToKeys(p.transactionLabel || editingRequest.transaction_type, editingRequest.request_type_code);
          const parsedDates = parseEsarfDateRangeStringToYMD(p.dateStr);
          const parsedTimeFrom = parse12HourDisplayTo24(p.timeFromStr);
          const parsedTimeTo = parse12HourDisplayTo24(p.timeToStr);
          const isEntryUseOffset = key.includes('use_offset');
          const dFrom = parsedDates?.dateFrom || editingRequest.date_from || '';
          const dTo = isEntryUseOffset ? dFrom : (parsedDates?.dateTo || editingRequest.date_to || dFrom);
          const entryProofs: EsarfAttachment[] = (p.proofs && p.proofs.length > 0)
            ? p.proofs.map((prf, pIdx) => {
              const isGal = prf.proofSource === 'gallery' || (!prf.proofTime && !prf.proofLocation);
              return {
                uri: getDirectProofImageUrl(prf.proofUrl),
                source: (isGal ? 'gallery' : (prf.proofSource || 'photo_proof')) as 'photo_proof' | 'gallery' | 'camera',
                driveWebViewLink: getExternalProofWebUrl(prf.proofUrl),
                name: isGal
                  ? `Gallery Photo ${pIdx + 1}`
                  : (prf.proofTime ? `${p.dateStr || dFrom} • ${prf.proofTime}` : `Attached Proof ${pIdx + 1}`),
                timestamp: isGal ? undefined : prf.proofTime,
                locationText: isGal ? undefined : prf.proofLocation,
                photoProofId: isGal ? undefined : prf.proofId,
              };
            })
            : (p.proofUrl
              ? [(() => {
                const isGal = p.proofSource === 'gallery' || (!p.proofTime && !p.proofLocation);
                return {
                  uri: getDirectProofImageUrl(p.proofUrl),
                  source: (isGal ? 'gallery' : (p.proofSource || 'photo_proof')) as 'photo_proof' | 'gallery' | 'camera',
                  driveWebViewLink: getExternalProofWebUrl(p.proofUrl),
                  name: isGal
                    ? 'Gallery Photo'
                    : (p.proofTime ? `${p.dateStr || dFrom} • ${p.proofTime}` : 'Attached Proof'),
                  timestamp: isGal ? undefined : p.proofTime,
                  locationText: isGal ? undefined : p.proofLocation,
                  photoProofId: isGal ? undefined : p.proofId,
                };
              })()]
              : []);
          return {
            id: String(idx + 1),
            transaction: key,
            dateFrom: dFrom,
            dateTo: dTo,
            timeFrom: parsedTimeFrom || editingRequest.time_from || '',
            timeTo: parsedTimeTo || editingRequest.time_to || '',
            breakFrom: (p as any).breakTimeFrom || (editingRequest as any).break_from || '',
            breakTo: (p as any).breakTimeTo || (editingRequest as any).break_to || '',
            reason: (p.reason || editingRequest.reason || '')
              .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
              .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[Store:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
              .trim(),
            eventName: p.eventName,
            proof: entryProofs[0] || null,
            proofs: entryProofs,
          };
        });
      }
    }
    const defaultKey = editingRequest
      ? parseTransactionStringToKeys(editingRequest.transaction_type, editingRequest.request_type_code)
      : '';
    const initialTransKey = isPreApprovedMode
      ? 'ot'
      : defaultKey || initialTransactions[0] || '';
    const isInitialUseOffset = initialTransKey.includes('use_offset');
    const fallbackProofs = parseProofsFromRawReason(editingRequest?.reason || '', initialDateFrom);
    return [
      {
        id: '1',
        transaction: initialTransKey,
        dateFrom: initialDateFrom,
        dateTo: isInitialUseOffset && initialDateFrom ? initialDateFrom : initialDateTo,
        timeFrom: initialTimeFrom,
        timeTo: initialTimeTo,
        reason: initialReason,
        proof: fallbackProofs[0] || null,
        proofs: fallbackProofs,
      },
    ];
  });

  const [activeEntryPicker, setActiveEntryPicker] = useState<{
    index: number;
    kind: 'date_from' | 'date_to' | 'time_from' | 'time_to';
  } | null>(null);
  const [activeTransactionSelectIndex, setActiveTransactionSelectIndex] = useState<number | null>(null);
  const [activeDateChoiceIndex, setActiveDateChoiceIndex] = useState<number | null>(null);
  const [activeScrollableTimePicker, setActiveScrollableTimePicker] = useState<{ index: number; field: 'time_from' | 'time_to' | 'break_from' | 'break_to' } | null>(null);
  const [availableEvents, setAvailableEvents] = useState<PortalEventActivity[]>([]);
  const [activeEventModalIndex, setActiveEventModalIndex] = useState<number | null>(null);
  const [eventSearchQuery, setEventSearchQuery] = useState('');
  const [availableOffsetRequests, setAvailableOffsetRequests] = useState<BalanceHistoryItem[]>([]);
  const [loadingOffsetRequests, setLoadingOffsetRequests] = useState(false);
  const [activeOffsetModalIndex, setActiveOffsetModalIndex] = useState<number | null>(null);
  const [offsetSearchQuery, setOffsetSearchQuery] = useState('');
  const [expandedOffsetReasonIds, setExpandedOffsetReasonIds] = useState<Set<string>>(new Set());

  // Default Approval Workflow State (Employee's original route approvers)
  const [defaultWorkflowSteps, setDefaultWorkflowSteps] = useState<WorkflowStep[]>([]);
  const [isLoadingDefaultWorkflow, setIsLoadingDefaultWorkflow] = useState(false);
  const [storeDutyEntryIndex, setStoreDutyEntryIndex] = useState<number | null>(null);

  async function handleSelectStoreDuty(store: PortalStore) {
    const entryIndex = storeDutyEntryIndex;
    setStoreDutyEntryIndex(null);
    if (entryIndex === null) return;

    setEntries((prev) =>
      prev.map((e, idx) =>
        idx === entryIndex
          ? { ...e, dutyStoreId: store.id, dutyStoreName: store.name, isLoadingWorkflow: true }
          : e,
      ),
    );

    try {
      const steps = await loadStoreApprovalWorkflow(
        store.id,
        employeeId,
        store.name,
        isOperationsDepartment,
        profileDepartmentName,
      );
      setEntries((prev) =>
        prev.map((e, idx) =>
          idx === entryIndex
            ? {
              ...e,
              dutyStoreId: store.id,
              dutyStoreName: store.name,
              workflowSteps: steps.length > 0 ? steps : defaultWorkflowSteps,
              isLoadingWorkflow: false,
            }
            : e,
        ),
      );
    } catch (err) {
      console.warn('[ApplyEsarf] Error loading store duty approval workflow:', err);
      setEntries((prev) =>
        prev.map((e, idx) => (idx === entryIndex ? { ...e, isLoadingWorkflow: false } : e)),
      );
    }
  }

  function handleClearStoreDuty(entryIndex?: number | null) {
    const targetIdx = entryIndex ?? storeDutyEntryIndex;
    if (entryIndex === undefined) {
      setStoreDutyEntryIndex(null);
    }
    if (targetIdx === null || targetIdx === undefined) return;
    setEntries((prev) =>
      prev.map((e, idx) =>
        idx === targetIdx
          ? {
            ...e,
            dutyStoreId: null,
            dutyStoreName: null,
            workflowSteps: defaultWorkflowSteps,
            isLoadingWorkflow: false,
          }
          : e,
      ),
    );
  }

  // Pre-cache position authorities in background on mount
  useEffect(() => {
    loadPositionAuthorities().catch(() => { });
  }, []);

  // Load employee's original approvers based on their approval routes
  useEffect(() => {
    let isMounted = true;
    async function initDefaultWorkflow() {
      setIsLoadingDefaultWorkflow(true);
      try {
        const steps = await loadStoreApprovalWorkflow(
          null,
          employeeId,
          profileStoreName,
          isOperationsDepartment,
          profileDepartmentName,
        );
        if (!isMounted) return;
        setDefaultWorkflowSteps(steps);
        // Hydrate any entries that don't have workflowSteps yet
        setEntries((prev) =>
          prev.map((e) => {
            if (!e.workflowSteps || e.workflowSteps.length === 0) {
              return { ...e, workflowSteps: steps };
            }
            return e;
          }),
        );
      } catch (err) {
        console.warn('[ApplyEsarf] Error loading default approval workflow:', err);
      } finally {
        if (isMounted) setIsLoadingDefaultWorkflow(false);
      }
    }
    initDefaultWorkflow();
    return () => {
      isMounted = false;
    };
  }, [employeeId, profileStoreName, isOperationsDepartment, profileDepartmentName]);

  useEffect(() => {
    let isMounted = true;
    // 1. Immediately hydrate from cache so available events appear instantly (0ms) even offline
    loadCachedEventsActivities()
      .then((cached) => {
        if (isMounted && cached.length > 0) {
          setAvailableEvents(cached);
        }
      })
      .catch(() => { });

    // 2. Refresh active events in background
    loadActiveEventsActivities()
      .then((items) => {
        if (isMounted && items && items.length > 0) {
          setAvailableEvents(items);
        }
      })
      .catch((err) => console.warn('Error loading active events:', err));

    // 3. Load approved offset requests from offset balance history
    if (!isPreApprovedMode) {
      loadCachedOffsetHistory(employeeId || undefined)
        .then((cached) => {
          if (isMounted && cached.length > 0) {
            setAvailableOffsetRequests(cached);
          }
        })
        .catch(() => { });

      fetchOffsetHistory(undefined, employeeId || undefined, false)
        .then((items) => {
          if (isMounted && items) {
            setAvailableOffsetRequests(items);
          }
        })
        .catch(() => { });
    }
    return () => {
      isMounted = false;
    };
  }, [employeeId, isPreApprovedMode]);

  function handleSelectEvent(index: number, event: PortalEventActivity) {
    const currentEntry = entries[index];
    const isEntryObAlone = isObAloneTransaction(currentEntry?.transaction);
    if (!isPreApprovedMode && !isEventPassedOrDone(event) && !isEntryObAlone) {
      const msg = 'In Apply ESARF, you cannot select events or activities ahead of time. You can only select events that have already passed or ended (unless the transaction type is OB alone). For upcoming events, please use Apply Pre-approved OT.';
      if (onToast) {
        onToast({ tone: 'warning', title: 'Event Not Yet Ended', message: msg });
      } else {
        platformAlert('Event Not Yet Ended', msg);
      }
      return;
    }

    setEntries((prev) => {
      const next = [...prev];
      const current = next[index];
      if (!current) return prev;
      const cleanCurrentReason = (current.reason || '')
        .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
        .replace(/(Event:\s*[^:\n]+?)\s+\1/gi, '$1')
        .trim();
      next[index] = {
        ...current,
        eventId: event.id,
        eventName: event.title,
        dateFrom: event.event_date || current.dateFrom,
        dateTo: event.end_date || event.event_date || current.dateTo,
        timeFrom: event.time_from || current.timeFrom,
        timeTo: event.time_to || current.timeTo,
        reason: cleanCurrentReason ? cleanCurrentReason : `${event.type}: ${event.title}`,
      };
      return next;
    });
    setValidationErrors((cur) => ({
      ...cur,
      [`entry_${index}_dateFrom`]: undefined,
      [`entry_${index}_dateTo`]: undefined,
      [`entry_${index}_timeFrom`]: undefined,
      [`entry_${index}_timeTo`]: undefined,
    }));
    setActiveEventModalIndex(null);
  }

  function handleClearEvent(index: number) {
    setEntries((prev) => {
      const next = [...prev];
      const current = next[index];
      if (!current) return prev;
      next[index] = {
        ...current,
        eventId: undefined,
        eventName: undefined,
      };
      return next;
    });
  }

  function getOffsetItemKey(item: Pick<BalanceHistoryItem, 'id' | 'requestId'>): string {
    return item.requestId ? `req_${String(item.requestId)}` : `tx_${String(item.id)}`;
  }

  function getEntryOffsetSourceKey(entry?: Pick<EsarfEntry, 'offsetSourceRequestId' | 'offsetSourceTransactionId'> | null): string {
    if (!entry) return '';
    if (entry.offsetSourceRequestId) return `req_${String(entry.offsetSourceRequestId)}`;
    if (entry.offsetSourceTransactionId) return `tx_${String(entry.offsetSourceTransactionId)}`;
    return '';
  }

  const editingOffsetSourceKey = useMemo(() => {
    if (!editingRequest) return null;
    const reqId =
      (editingRequest as any).source_offset_request_id ||
      parseOffsetSourceRequestIdFromReason(editingRequest.reason);
    if (reqId) return `req_${String(reqId)}`;
    const txId =
      (editingRequest as any).source_offset_transaction_id ||
      parseOffsetSourceTransactionIdFromReason(editingRequest.reason);
    if (txId) return `tx_${String(txId)}`;
    return null;
  }, [editingRequest]);

  const approvedOffsetCredits = useMemo(() => {
    const now = Date.now();
    return availableOffsetRequests
      .filter((item) => {
        if (item.type !== 'offset' || item.amount <= 0) return false;
        if (item.category !== 'earn') return false;
        if (!item.requestId && !item.id) return false;
        const statusLower = (item.status || '').toLowerCase().trim();
        if (
          statusLower.includes('reject') ||
          statusLower.includes('denied') ||
          statusLower.includes('cancel') ||
          statusLower === 'pending' ||
          statusLower === 'submitted' ||
          statusLower.includes('pre_approved') ||
          statusLower.includes('pre-approved')
        ) {
          return false;
        }
        if (item.expiresAt && new Date(item.expiresAt).getTime() <= now) {
          return false;
        }
        return true;
      })
      .map((item) => {
        let baseRemaining = item.remainingAmount ?? item.amount;
        if (
          editingRequest &&
          editingOffsetSourceKey &&
          getOffsetItemKey(item) === editingOffsetSourceKey &&
          editingRequest.total_hours
        ) {
          baseRemaining = Math.min(item.amount, Number((baseRemaining + Number(editingRequest.total_hours)).toFixed(2)));
        }
        return {
          ...item,
          remainingAmount: Number(Math.max(0, baseRemaining).toFixed(2)),
        };
      })
      .filter((item) => (item.remainingAmount ?? 0) > 0);
  }, [availableOffsetRequests, editingRequest, editingOffsetSourceKey]);

  const approvedOffsetCreditByKey = useMemo(() => {
    const map = new Map<string, BalanceHistoryItem>();
    approvedOffsetCredits.forEach((item) => {
      map.set(getOffsetItemKey(item), item);
    });
    return map;
  }, [approvedOffsetCredits]);

  function formatOffsetSourceSummary(item: BalanceHistoryItem): string {
    const dateSource = item.dateFrom || item.date;
    let dateLabel = '';
    if (dateSource) {
      try {
        const d = new Date(dateSource);
        if (!Number.isNaN(d.getTime())) {
          dateLabel = new Intl.DateTimeFormat('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }).format(d);
        }
      } catch {
        dateLabel = '';
      }
    }
    const baseTitle = item.subtitle && item.subtitle !== 'ESARF Offset Credit'
      ? item.subtitle
      : item.title || 'Approved Offset';
    return dateLabel
      ? `${baseTitle} (+${item.amount.toFixed(1)}h) • ${dateLabel}`
      : `${baseTitle} (+${item.amount.toFixed(1)}h)`;
  }

  function cleanOffsetSourceReason(reason?: string | null): string {
    if (!reason) return '';
    let cleaned = reason.trim();
    const entryMatch = cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)\s*.*?\([^)]*hrs?\):\s*([\s\S]*)$/i)
      || cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)\s*.*?:\s+([\s\S]*)$/i);
    if (entryMatch) {
      cleaned = entryMatch[1].trim();
    }
    return cleaned
      .replace(/\[Entry\s+\d+\]\s*\([^)]*\)\s*[^:]*:\s*/gi, '')
      .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
      .replace(/\[(?:OrigHours|OriginalHours):\s*[\d.]+\s*hrs?\]\s*/gi, '')
      .replace(/\[(?:AdjustmentReason|AdjReason):\s*[^\]]+\]\s*/gi, '')
      .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[Store:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[OffsetSourceId:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[OffsetSource:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[OffsetSourceReason:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
      .replace(/\[Pre-?Approved(?::\s*[^\]]+)?\]\s*/gi, '')
      .replace(/\[REJECTED\]\s*/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function handleSelectOffsetRequest(index: number, item: BalanceHistoryItem) {
    if (!item.requestId && !item.id) return;
    const summaryLabel = formatOffsetSourceSummary(item);
    const sourceReason = cleanOffsetSourceReason(item.reason);
    setEntries((prev) => {
      const next = [...prev];
      const current = next[index];
      if (!current) return prev;
      next[index] = {
        ...current,
        offsetSourceRequestId: item.requestId ? String(item.requestId) : undefined,
        offsetSourceTransactionId: !item.requestId && item.id ? String(item.id) : undefined,
        offsetSourceLabel: summaryLabel,
        offsetSourceReason: sourceReason || undefined,
      };
      return next;
    });
    setValidationErrors((cur) => ({
      ...cur,
      [`entry_${index}_offsetSource`]: undefined,
      [`entry_${index}_offsetBalance`]: undefined,
    }));
    setActiveOffsetModalIndex(null);
  }

  function handleClearOffsetRequest(index: number) {
    setEntries((prev) => {
      const next = [...prev];
      const current = next[index];
      if (!current) return prev;
      next[index] = {
        ...current,
        offsetSourceRequestId: undefined,
        offsetSourceTransactionId: undefined,
        offsetSourceLabel: undefined,
        offsetSourceReason: undefined,
      };
      return next;
    });
  }

  const [activeSelect, setActiveSelect] = useState<'schedule' | 'day_off' | 'payroll_class' | null>(null);
  const [isCustomScheduleOpen, setIsCustomScheduleOpen] = useState(false);
  const [customStartTime, setCustomStartTime] = useState('09:00');
  const [customEndTime, setCustomEndTime] = useState('18:00');
  const [customTimePickerKind, setCustomTimePickerKind] = useState<'start' | 'end' | null>(null);
  const [customScheduleTimePicker, setCustomScheduleTimePicker] = useState<'start' | 'end' | null>(null);
  const [tempCustomPickerDate, setTempCustomPickerDate] = useState(new Date());
  const [showSubmissionNotes, setShowSubmissionNotes] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const insets = useSafeAreaInsets();
  const [submitStatus, setSubmitStatus] = useState('');
  const [submissionErrorModal, setSubmissionErrorModal] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<Partial<Record<string, string>>>({});
  const [tempPickerDate, setTempPickerDate] = useState(new Date());

  // Cleanup disallowed transactions (e.g. if tenure or payroll class disables OT or Offset)
  useEffect(() => {
    if (!isOffsetAllowed(payrollClass)) {
      setEntries((prev) => {
        let changed = false;
        const next = prev.map((entry) => {
          const keys = parseEntryTransactions(entry.transaction);
          if (keys.includes('offset')) {
            changed = true;
            return { ...entry, transaction: keys.filter((k) => k !== 'offset').join(',') };
          }
          return entry;
        });
        return changed ? next : prev;
      });
    }
    if (!isOtAllowed(payrollClass)) {
      setEntries((prev) => {
        let changed = false;
        const next = prev.map((entry) => {
          const keys = parseEntryTransactions(entry.transaction);
          if (keys.includes('ot')) {
            changed = true;
            return { ...entry, transaction: keys.filter((k) => k !== 'ot').join(',') };
          }
          return entry;
        });
        return changed ? next : prev;
      });
    }
  }, [payrollClass, dateHired, employeeType]);

  // Photo Proof Attachments State
  const [activeProofPickerIndex, setActiveProofPickerIndex] = useState<number | null>(null);
  const [previewProof, setPreviewProof] = useState<EsarfAttachment | null>(null);
  const [photoProofsList, setPhotoProofsList] = useState<PhotoProofItem[]>([]);
  const [isLoadingPhotoProofs, setIsLoadingPhotoProofs] = useState(false);
  const [isUploadingGalleryProof, setIsUploadingGalleryProof] = useState(false);
  const [galleryUploadStatus, setGalleryUploadStatus] = useState<string>('');

  const resolveCurrentUserInfo = useCallback(async () => {
    let resolvedEmpId = employeeId;
    let resolvedEmail = userEmail || username;
    let resolvedName = employeeName || name;
    let resolvedAuthId = authUserId;

    if (!resolvedEmpId || !resolvedEmail || !resolvedAuthId || !resolvedName) {
      try {
        const authUser = (await supabase.auth.getSession()).data?.session?.user;
        if (authUser) {
          if (!resolvedAuthId) resolvedAuthId = authUser.id;
          if (!resolvedEmail) resolvedEmail = authUser.email;
          if (!resolvedEmpId) resolvedEmpId = authUser.id;
          if (!resolvedName) resolvedName = authUser.user_metadata?.full_name || authUser.email?.split('@')[0];
        }
      } catch {
        // ignore
      }
    }

    return {
      resolvedEmpId,
      resolvedEmail,
      resolvedName: resolvedName || 'Employee',
      resolvedAuthId,
      resolvedStore: profileStoreName || null,
    };
  }, [employeeId, userEmail, username, employeeName, name, authUserId, profileStoreName]);

  const pickFromGallery = async (entryIndex: number) => {
    try {
      const targetEntry = entries[entryIndex];
      const existingProofs = getEntryProofs(targetEntry);
      if (existingProofs.length >= 5) {
        platformAlert('Limit Reached', 'You can attach up to 5 photo proofs per request entry.');
        return;
      }

      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        platformAlert('Permission Needed', 'Please allow access to your photo library to upload a picture proof.');
        return;
      }

      const remainingSlots = Math.max(1, 5 - existingProofs.length);
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsEditing: false,
        base64: true,
        allowsMultipleSelection: true,
        selectionLimit: remainingSlots,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      setIsUploadingGalleryProof(true);
      const assetsToUpload = result.assets.slice(0, remainingSlots);
      const userInfo = await resolveCurrentUserInfo();
      const newAttachments: EsarfAttachment[] = [];
      let anyCloudSyncFailed = false;

      for (let i = 0; i < assetsToUpload.length; i++) {
        const asset = assetsToUpload[i];
        setGalleryUploadStatus(
          assetsToUpload.length > 1
            ? `Uploading photo proof ${i + 1} of ${assetsToUpload.length}...`
            : 'Uploading photo proof to Google Drive & database...',
        );

        const { item: savedProofItem, cloudSyncSucceeded } = await uploadGalleryPhotoProof({
          uri: asset.uri,
          base64: asset.base64,
          width: asset.width,
          height: asset.height,
          employeeId: userInfo.resolvedEmpId,
          employeeName: userInfo.resolvedName,
          userEmail: userInfo.resolvedEmail,
          storeName: userInfo.resolvedStore,
        });

        if (!cloudSyncSucceeded) {
          anyCloudSyncFailed = true;
        }

        newAttachments.push({
          uri: savedProofItem.photoUri,
          source: 'gallery',
          name: asset.fileName || `Gallery Photo ${i + 1}`,
          driveWebViewLink: savedProofItem.driveWebViewLink || null,
          photoProofId: savedProofItem.id,
        });

        setPhotoProofsList((prev) => [savedProofItem, ...prev.filter((p) => p.id !== savedProofItem.id)]);
      }

      const updatedProofs = [...existingProofs, ...newAttachments].slice(0, 5);
      updateEntry(entryIndex, {
        proof: updatedProofs[0] || null,
        proofs: updatedProofs,
      });

      setValidationErrors((current) => ({
        ...current,
        [`entry_${entryIndex}_proof`]: undefined,
      }));

      if (activeProofPickerIndex !== null) {
        setActiveProofPickerIndex(null);
      }

      if (anyCloudSyncFailed) {
        platformAlert(
          'Saved Locally',
          'Photo proof was saved on this device. Cloud sync to Google Drive will finalize when you submit or connect online.',
        );
      }
    } catch (err: any) {
      console.warn('Error picking image from gallery:', err);
      platformAlert('Upload Error', 'Failed to pick image from gallery. Please try again.');
    } finally {
      setIsUploadingGalleryProof(false);
      setGalleryUploadStatus('');
    }
  };

  const openProofPickerModal = async (entryIndex: number) => {
    setActiveProofPickerIndex(entryIndex);
    setIsLoadingPhotoProofs(true);
    try {
      const userInfo = await resolveCurrentUserInfo();
      const proofs = await loadPhotoProofs({
        employeeId: userInfo.resolvedEmpId,
        employeeName: userInfo.resolvedName,
        userEmail: userInfo.resolvedEmail,
        authUserId: userInfo.resolvedAuthId,
      });
      setPhotoProofsList(proofs);
    } catch (err) {
      console.warn('Failed to load photo proofs:', err);
    } finally {
      setIsLoadingPhotoProofs(false);
    }
  };

  const selectPhotoProofForEntry = (proofItem: PhotoProofItem) => {
    if (activeProofPickerIndex === null) return;
    const currentProofs = getEntryProofs(entries[activeProofPickerIndex]);
    const isAlreadySelected = currentProofs.some(
      (p) => (p.photoProofId && p.photoProofId === proofItem.id) || p.uri === proofItem.photoUri,
    );

    if (isAlreadySelected) {
      // Toggle off / deselect
      const nextProofs = currentProofs.filter(
        (p) => !((p.photoProofId && p.photoProofId === proofItem.id) || p.uri === proofItem.photoUri),
      );
      updateEntry(activeProofPickerIndex, {
        proof: nextProofs[0] || null,
        proofs: nextProofs,
      });
      return;
    }

    if (currentProofs.length >= 5) {
      platformAlert('Limit Reached', 'You can select up to 5 photo proofs per request entry.');
      return;
    }

    const isGallery = proofItem.source === 'gallery' || (!proofItem.timeDigits && !proofItem.locationText);
    const newAttachment: EsarfAttachment = {
      uri: proofItem.photoUri,
      source: isGallery ? 'gallery' : 'photo_proof',
      name: isGallery
        ? (proofItem.dateFormatted ? `Gallery Photo • ${proofItem.dateFormatted}` : 'Gallery Photo')
        : `${proofItem.dateFormatted} • ${proofItem.timeDigits} ${proofItem.timePeriod}`,
      timestamp: isGallery ? undefined : proofItem.timestamp,
      locationText: isGallery ? undefined : proofItem.locationText,
      driveWebViewLink: proofItem.driveWebViewLink,
      photoProofId: proofItem.id,
    };

    const nextProofs = [...currentProofs, newAttachment];
    updateEntry(activeProofPickerIndex, {
      proof: nextProofs[0] || null,
      proofs: nextProofs,
    });
    setValidationErrors((current) => ({
      ...current,
      [`entry_${activeProofPickerIndex}_proof`]: undefined,
    }));
  };

  const removeProofForEntry = (entryIndex: number, proofIndex?: number) => {
    if (proofIndex !== undefined) {
      const currentProofs = getEntryProofs(entries[entryIndex]);
      const nextProofs = currentProofs.filter((_, idx) => idx !== proofIndex);
      updateEntry(entryIndex, {
        proof: nextProofs[0] || null,
        proofs: nextProofs,
      });
    } else {
      updateEntry(entryIndex, { proof: null, proofs: [] });
    }
  };
  const scrollRef = useRef<ScrollView | null>(null);
  const reasonInputRef = useRef<TextInput | null>(null);
  const sectionY = useRef<Record<SectionKey, number>>({ request: 0, transactions: 0, datetime: 0 });

  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const focusedReasonIndex = useRef<number | null>(null);
  const entryCardLayouts = useRef<Record<number, number>>({});
  const reasonLayouts = useRef<Record<number, number>>({});
  const entriesSectionY = useRef(0);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingScrollToIndex = useRef<number | null>(null);
  const submittedGroupIndices = useRef<Set<number>>(new Set());

  const scrollToEntryCard = (index: number) => {
    const cardY = entryCardLayouts.current[index];
    const secY = entriesSectionY.current || sectionY.current.transactions || 0;
    if (cardY !== undefined && scrollRef.current) {
      scrollRef.current.scrollTo({
        y: Math.max(0, secY + cardY - 16),
        animated: true,
      });
    } else if (scrollRef.current) {
      scrollRef.current.scrollToEnd({ animated: true });
    }
  };

  const scrollToReasonInput = (index: number) => {
    if (scrollTimer.current) {
      clearTimeout(scrollTimer.current);
    }
    scrollTimer.current = setTimeout(() => {
      const cardY = entryCardLayouts.current[index] ?? 0;
      const rY = reasonLayouts.current[index] ?? 0;
      const secY = entriesSectionY.current || sectionY.current.transactions || 0;
      const totalY = secY + cardY + rY;

      if (totalY > 0 && scrollRef.current) {
        scrollRef.current.scrollTo({
          y: Math.max(0, totalY - 70),
          animated: true,
        });
      } else if (scrollRef.current) {
        scrollRef.current.scrollToEnd({ animated: true });
      }
    }, Platform.OS === 'android' ? 120 : 60);
  };

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (event) => {
        const height = event.endCoordinates?.height ?? 0;
        setKeyboardHeight(height);
        if (focusedReasonIndex.current !== null) {
          scrollToReasonInput(focusedReasonIndex.current);
        }
      }
    );

    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        setKeyboardHeight(0);
      }
    );

    return () => {
      showSub.remove();
      hideSub.remove();
      if (scrollTimer.current) {
        clearTimeout(scrollTimer.current);
      }
    };
  }, []);

  const primaryDateFrom = entries[0]?.dateFrom || '';

  useEffect(() => {
    if (editingRequest) {
      const embeddedDraft = (editingRequest as any)?.__esarfDraft as EsarfDraft | undefined;
      if (embeddedDraft && Array.isArray(embeddedDraft.entries) && embeddedDraft.entries.length > 0) {
        setSavedDraftId(embeddedDraft.id);
        setSchedule(embeddedDraft.schedule || fixedSchedule);
        setDayOff(embeddedDraft.dayOff || fixedDayOff);
        setPayrollClass(embeddedDraft.payrollClass || profilePayrollClass || 'Select payroll class');
        setIsUserCustomSchedule(Boolean(embeddedDraft.isUserCustomSchedule));
        setIsUserCustomDayOff(Boolean(embeddedDraft.isUserCustomDayOff));
        setEntries(
          embeddedDraft.entries.map((d, idx) => ({
            id: d.id || String(idx + 1),
            transaction: d.transaction || (isPreApprovedMode ? 'ot' : ''),
            dateFrom: d.dateFrom || '',
            dateTo: d.dateTo || d.dateFrom || '',
            timeFrom: d.timeFrom || '',
            timeTo: d.timeTo || '',
            breakFrom: d.breakFrom || '',
            breakTo: d.breakTo || '',
            reason: d.reason || '',
            eventName: d.eventName,
            proof: d.proof ?? null,
            proofs: Array.isArray(d.proofs) ? d.proofs : [],
            workflowSteps: Array.isArray(d.workflowSteps) ? d.workflowSteps : undefined,
          })),
        );
        return;
      }
      setSavedDraftId(null);
      setSchedule(editingRequest.time_schedule ? normalizeSchedule(editingRequest.time_schedule) : fixedSchedule);
      setDayOff(editingRequest.day_off ? normalizeDayOff(editingRequest.day_off) : fixedDayOff);
      setPayrollClass(editingRequest.payroll_class ?? profilePayrollClass ?? 'Select payroll class');
      setIsUserCustomSchedule(Boolean(editingRequest.time_schedule));
      setIsUserCustomDayOff(Boolean(editingRequest.day_off));

      const parsed = parseEsarfEntries(editingRequest);
      if (parsed.length > 0) {
        setEntries(
          parsed.map((p, idx) => {
            const transKey = parseTransactionStringToKeys(p.transactionLabel || editingRequest.transaction_type, editingRequest.request_type_code);
            const parsedDates = parseEsarfDateRangeStringToYMD(p.dateStr);
            const parsedTimeFrom = parse12HourDisplayTo24(p.timeFromStr);
            const parsedTimeTo = parse12HourDisplayTo24(p.timeToStr);
            const isEntryUseOffset = transKey.includes('use_offset');
            const dFrom = parsedDates?.dateFrom || editingRequest.date_from || '';
            const dTo = isEntryUseOffset ? dFrom : (parsedDates?.dateTo || editingRequest.date_to || dFrom);
            const entryProofs: EsarfAttachment[] = (p.proofs && p.proofs.length > 0)
              ? p.proofs.map((prf, pIdx) => ({
                uri: getDirectProofImageUrl(prf.proofUrl),
                source: 'photo_proof' as const,
                driveWebViewLink: getExternalProofWebUrl(prf.proofUrl),
                name: prf.proofTime ? `${p.dateStr || dFrom} • ${prf.proofTime}` : `Attached Proof ${pIdx + 1}`,
                timestamp: prf.proofTime,
                locationText: prf.proofLocation,
                photoProofId: prf.proofId,
              }))
              : (p.proofUrl
                ? [{
                  uri: getDirectProofImageUrl(p.proofUrl),
                  source: 'photo_proof' as const,
                  driveWebViewLink: getExternalProofWebUrl(p.proofUrl),
                  name: p.proofTime ? `${p.dateStr || dFrom} • ${p.proofTime}` : 'Attached Proof',
                  timestamp: p.proofTime,
                  locationText: p.proofLocation,
                  photoProofId: p.proofId,
                }]
                : []);
            return {
              id: String(idx + 1),
              transaction: transKey,
              dateFrom: dFrom,
              dateTo: dTo,
              timeFrom: parsedTimeFrom || editingRequest.time_from || '',
              timeTo: parsedTimeTo || editingRequest.time_to || '',
              breakFrom: (p as any).breakTimeFrom || (editingRequest as any).break_from || '',
              breakTo: (p as any).breakTimeTo || (editingRequest as any).break_to || '',
              reason: (p.reason || editingRequest.reason || '')
                .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
                .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[OffsetSourceId:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[OffsetSourceTxId:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[OffsetSource:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[OffsetSourceReason:\s*[^\]]+\]\s*/gi, '')
                .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
                .trim(),
              eventName: p.eventName,
              offsetSourceRequestId: (p as any).offsetSourceRequestId || parseOffsetSourceRequestIdFromReason(editingRequest.reason) || undefined,
              offsetSourceTransactionId: (p as any).offsetSourceTransactionId || parseOffsetSourceTransactionIdFromReason(editingRequest.reason) || undefined,
              offsetSourceLabel: (p as any).offsetSourceLabel || undefined,
              offsetSourceReason: (p as any).offsetSourceReason || undefined,
              proof: entryProofs[0] || null,
              proofs: entryProofs,
            };
          }),
        );
      } else {
        const defaultKey = parseTransactionStringToKeys(editingRequest.transaction_type, editingRequest.request_type_code);
        const isEntryUseOffset = defaultKey.includes('use_offset');
        const dFrom = editingRequest.date_from || '';
        const dTo = isEntryUseOffset ? dFrom : (editingRequest.date_to || dFrom);
        const fallbackProofs = parseProofsFromRawReason(editingRequest.reason || '', dFrom);
        const eventMatch = (editingRequest.reason || '').match(/\[Event:\s*([^\]]+)\]/i);
        const singleEventName = eventMatch ? eventMatch[1].trim() : undefined;
        const offsetSourceIdMatch = (editingRequest.reason || '').match(/\[OffsetSourceId:\s*([^\]]+)\]/i);
        const offsetSourceTxIdMatch = (editingRequest.reason || '').match(/\[OffsetSourceTxId:\s*([^\]]+)\]/i);
        const offsetSourceLabelMatch = (editingRequest.reason || '').match(/\[OffsetSource:\s*([^\]]+)\]/i);
        const offsetSourceReasonMatch = (editingRequest.reason || '').match(/\[OffsetSourceReason:\s*([^\]]+)\]/i);
        const singleOffsetSourceId =
          (editingRequest as any).source_offset_request_id ||
          (offsetSourceIdMatch ? offsetSourceIdMatch[1].trim() : undefined);
        const singleOffsetSourceTxId =
          (editingRequest as any).source_offset_transaction_id ||
          (offsetSourceTxIdMatch ? offsetSourceTxIdMatch[1].trim() : undefined);
        const singleOffsetSourceLabel = offsetSourceLabelMatch ? offsetSourceLabelMatch[1].trim() : undefined;
        const singleOffsetSourceReason = offsetSourceReasonMatch ? offsetSourceReasonMatch[1].trim() : undefined;
        setEntries([
          {
            id: '1',
            transaction: defaultKey || '',
            dateFrom: dFrom,
            dateTo: dTo,
            timeFrom: editingRequest.time_from || '',
            timeTo: editingRequest.time_to || '',
            reason: (editingRequest.reason || '')
              .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
              .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[OffsetSourceId:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[OffsetSourceTxId:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[OffsetSource:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[OffsetSourceReason:\s*[^\]]+\]\s*/gi, '')
              .trim(),
            eventName: singleEventName,
            offsetSourceRequestId: singleOffsetSourceId,
            offsetSourceTransactionId: singleOffsetSourceTxId,
            offsetSourceLabel: singleOffsetSourceLabel,
            offsetSourceReason: singleOffsetSourceReason,
            proof: fallbackProofs[0] || null,
            proofs: fallbackProofs,
          },
        ]);
      }
    }
  }, [editingRequest]);

  useEffect(() => {
    let active = true;
    async function refreshFlexibleSchedule() {
      const hasProfileSchedule = fixedSchedule !== NO_SCHEDULE_LABEL || fixedDayOff !== NO_DAY_OFF_LABEL;

      if (!primaryDateFrom) {
        if (!isUserCustomSchedule) {
          setSchedule(hasProfileSchedule ? fixedSchedule : (isOperationsDepartment ? NO_SCHEDULE_LABEL : fixedSchedule));
        }
        if (!isUserCustomDayOff) {
          setDayOff(hasProfileSchedule ? fixedDayOff : (isOperationsDepartment ? NO_DAY_OFF_LABEL : fixedDayOff));
        }
        setValidationErrors((current) => ({ ...current, schedule: undefined, dayOff: undefined, totalHours: undefined }));
        return;
      }

      try {
        const row = await loadMyFlexibleSchedule(primaryDateFrom);
        if (!active) return;

        if (!row) {
          if (!isUserCustomSchedule) {
            setSchedule(hasProfileSchedule ? fixedSchedule : NO_SCHEDULE_LABEL);
          }
          if (!isUserCustomDayOff) {
            setDayOff(hasProfileSchedule ? fixedDayOff : NO_DAY_OFF_LABEL);
          }
        } else if (row.is_day_off) {
          if (!isUserCustomSchedule) {
            setSchedule(formatFlexibleScheduleLabel(row.previous_from_time, row.previous_to_time));
          }
          if (!isUserCustomDayOff) {
            setDayOff(getWeekdayShortLabel(primaryDateFrom));
          }
        } else {
          if (!isUserCustomSchedule) {
            setSchedule(formatFlexibleScheduleLabel(row.from_time, row.to_time));
          }
          if (!isUserCustomDayOff) {
            setDayOff(getWeekdayShortLabel(primaryDateFrom));
          }
        }
        setValidationErrors((current) => ({ ...current, schedule: undefined, dayOff: undefined }));
      } catch (error) {
        if (!active) {
          return;
        }
        if (!isUserCustomSchedule) {
          setSchedule(hasProfileSchedule ? fixedSchedule : NO_SCHEDULE_LABEL);
        }
        if (!isUserCustomDayOff) {
          setDayOff(hasProfileSchedule ? fixedDayOff : NO_DAY_OFF_LABEL);
        }
      }
    }

    void refreshFlexibleSchedule();

    return () => {
      active = false;
    };
  }, [primaryDateFrom, fixedDayOff, fixedSchedule, isOperationsDepartment, isUserCustomSchedule, isUserCustomDayOff]);

  function addEntry() {
    const nextIndex = entries.length;
    pendingScrollToIndex.current = nextIndex;

    const lastEntry = entries[entries.length - 1];
    const isLastUseOffset = lastEntry ? parseEntryTransactions(lastEntry.transaction).includes('use_offset') : false;

    let defaultDate = '';
    if (isLastUseOffset && lastEntry?.dateFrom) {
      try {
        const [y, m, d] = lastEntry.dateFrom.split('-').map(Number);
        const nextDate = new Date(y, m - 1, d + 1);
        defaultDate = formatDateInput(nextDate);
      } catch {
        defaultDate = '';
      }
    }

    setEntries((prev) => [
      ...prev,
      {
        id: String(Date.now()),
        transaction: isPreApprovedMode ? 'ot' : (isLastUseOffset ? 'use_offset' : ''),
        dateFrom: defaultDate,
        dateTo: defaultDate,
        timeFrom: '',
        timeTo: '',
        reason: '',
        proof: null,
        proofs: [],
        workflowSteps: defaultWorkflowSteps.length > 0 ? [...defaultWorkflowSteps] : [],
      },
    ]);

    setTimeout(() => {
      if (pendingScrollToIndex.current === nextIndex) {
        pendingScrollToIndex.current = null;
        scrollToEntryCard(nextIndex);
      }
    }, Platform.OS === 'android' ? 140 : 80);
  }

  function removeEntry(index: number) {
    if (entries.length <= 1) return;
    const entryNumber = index + 1;
    platformAlert(
      'Delete Request',
      `Are you sure you want to delete Request #${entryNumber}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setEntries((prev) => prev.filter((_, i) => i !== index));
          },
        },
      ],
    );
  }

  function updateEntry(index: number, updates: Partial<EsarfEntry>) {
    setEntries((prev) => {
      const next = [...prev];
      if (next[index]) {
        const merged = { ...next[index], ...updates };
        const transKeys = parseEntryTransactions(merged.transaction);
        if (transKeys.includes('use_offset')) {
          if (merged.dateFrom) {
            merged.dateTo = merged.dateFrom;
          } else if (merged.dateTo) {
            merged.dateFrom = merged.dateTo;
          }
        }
        next[index] = merged;
      }
      return next;
    });
  }

  function getEntryTotalHours(entry: EsarfEntry) {
    if (!entry.timeFrom || !entry.timeTo) {
      return 0;
    }
    const transKeys = parseEntryTransactions(entry.transaction);
    const isOt = transKeys.includes('ot') || isOvertimeTransaction(entry.transaction);
    const isUseOffset = transKeys.includes('use_offset');
    const isOffsetEarn = transKeys.includes('offset') || isOffsetTransaction(entry.transaction);
    const isOtOrOffset = isOt || isOffsetEarn;
    const hasFullHoursTransaction = transKeys.some((key) => key === 'fio' || key === 'ob' || key === 'ut');
    const isFullHours = (hasFullHoursTransaction && !isOt && !isOffsetEarn) || isUseOffset;

    let requestType: RequestTypeCode = 'overtime';
    if (isUseOffset) {
      requestType = 'use_offset';
    } else if (isOffsetEarn) {
      requestType = 'offset_earn';
    }

    const effectiveDateFrom = entry.dateFrom || primaryDateFrom || new Date().toISOString().slice(0, 10);

    return calculateRequestHours({
      requestType,
      dateFrom: effectiveDateFrom,
      dateTo: entry.dateTo || effectiveDateFrom,
      timeFrom: entry.timeFrom,
      timeTo: entry.timeTo,
      timeSchedule: schedule === NO_SCHEDULE_LABEL ? '' : schedule,
      dayOff: dayOff === NO_DAY_OFF_LABEL ? '' : dayOff,
      isFullHours,
      isOvertime: isOt,
      breakFrom: isOtOrOffset ? entry.breakFrom : undefined,
      breakTo: isOtOrOffset ? entry.breakTo : undefined,
    });
  }

  function getEntryOffsetOvertimeHours(entry?: EsarfEntry | null) {
    if (!entry || !entry.timeFrom || !entry.timeTo) {
      return 0;
    }
    const effectiveDateFrom = entry.dateFrom || primaryDateFrom || new Date().toISOString().slice(0, 10);
    return calculateRequestHours({
      requestType: 'overtime',
      dateFrom: effectiveDateFrom,
      dateTo: entry.dateTo || effectiveDateFrom,
      timeFrom: entry.timeFrom,
      timeTo: entry.timeTo,
      timeSchedule: schedule === NO_SCHEDULE_LABEL ? '' : schedule,
      dayOff: dayOff === NO_DAY_OFF_LABEL ? '' : dayOff,
      isFullHours: false,
      isOvertime: true,
      breakFrom: entry.breakFrom,
      breakTo: entry.breakTo,
    });
  }

  const effectiveOffsetBalance = useMemo(() => {
    let base = Math.max(0, offsetBalance ?? 0);
    if (editingRequest) {
      const isEditingUseOffset =
        editingRequest.request_type_code === 'use_offset' ||
        (editingRequest.transaction_type || '').toLowerCase().includes('use offset') ||
        (editingRequest.reason || '').toLowerCase().includes('use offset');
      if (isEditingUseOffset && editingRequest.total_hours) {
        base += Number(editingRequest.total_hours);
      }
    }
    return base;
  }, [offsetBalance, editingRequest]);

  type UseOffsetBreakdown = {
    priorBalance: number;
    entryHours: number;
    balanceRemaining: number;
    isExceeded: boolean;
    hasZeroBalance: boolean;
  };

  const useOffsetBreakdowns = useMemo(() => {
    let runningBalance = effectiveOffsetBalance;
    const allocatedBySourceId: Record<string, number> = {};
    const breakdownMap: Record<number, UseOffsetBreakdown> = {};

    entries.forEach((entry, idx) => {
      const transKeys = parseEntryTransactions(entry.transaction);
      if (transKeys.includes('use_offset')) {
        const hours = getEntryTotalHours(entry);
        const sourceKey = getEntryOffsetSourceKey(entry);
        const sourceCredit = sourceKey
          ? approvedOffsetCreditByKey.get(sourceKey)
          : undefined;
        const alreadyAllocatedForSource = sourceKey
          ? (allocatedBySourceId[sourceKey] || 0)
          : 0;
        const priorBalance = sourceCredit
          ? Math.max(0, Number(((sourceCredit.remainingAmount ?? sourceCredit.amount) - alreadyAllocatedForSource).toFixed(2)))
          : runningBalance;
        const balanceRemaining = Number((priorBalance - hours).toFixed(2));
        const isExceeded = (priorBalance <= 0 && hours > 0) || (hours > 0 && hours > priorBalance);
        const hasZeroBalance = priorBalance <= 0;

        breakdownMap[idx] = {
          priorBalance,
          entryHours: hours,
          balanceRemaining,
          isExceeded,
          hasZeroBalance,
        };

        if (sourceKey) {
          allocatedBySourceId[sourceKey] = alreadyAllocatedForSource + hours;
        }
        runningBalance = Math.max(0, runningBalance - hours);
      }
    });

    return breakdownMap;
  }, [entries, effectiveOffsetBalance, approvedOffsetCreditByKey, schedule, dayOff, primaryDateFrom]);

  function valueForEntryPicker(index: number, kind: 'date_from' | 'date_to' | 'time_from' | 'time_to') {
    const entry = entries[index];
    if (!entry) return new Date();
    if (kind === 'date_to') return entry.dateTo ? dateStringToDate(entry.dateTo) : new Date();
    if (kind === 'time_from') return entry.timeFrom ? timeStringToDate(entry.timeFrom) : new Date();
    if (kind === 'time_to') return entry.timeTo ? timeStringToDate(entry.timeTo) : new Date();
    return entry.dateFrom ? dateStringToDate(entry.dateFrom) : new Date();
  }

  function openEntryPicker(index: number, kind: 'date_from' | 'date_to' | 'time_from' | 'time_to') {
    setTempPickerDate(valueForEntryPicker(index, kind));
    setActiveEntryPicker({ index, kind });
  }

  function applyEntryPickerValue(index: number, kind: 'date_from' | 'date_to' | 'time_from' | 'time_to', selectedDate: Date) {
    const entry = entries[index];
    const isUseOffset = entry ? parseEntryTransactions(entry.transaction).includes('use_offset') : false;
    const isNowObAlone = entry ? isObAloneTransaction(entry.transaction) : false;
    const entryTransKeys = parseEntryTransactions(entry?.transaction);
    const todayStr = formatDateInput(new Date());

    if (kind === 'date_from') {
      const val = formatDateInput(selectedDate);
      const currentTo = entries[index]?.dateTo;
      let nextTo = isUseOffset
        ? val
        : (currentTo && dateStringToDate(currentTo).getTime() >= dateStringToDate(val).getTime() ? currentTo : val);
      if (!isUseOffset && getDaysBetweenYMD(val, nextTo) > 1) {
        nextTo = val;
      }
      const isFuture = (val && val > todayStr) || (nextTo && nextTo > todayStr);
      const futureNotAllowed = !isPreApprovedMode && isFuture && entryTransKeys.length > 0 && !isUseOffset && !isNowObAlone;

      updateEntry(index, { dateFrom: val, dateTo: nextTo });
      setValidationErrors((current) => ({
        ...current,
        [`entry_${index}_dateFrom`]: futureNotAllowed
          ? (entryTransKeys.includes('ob')
            ? `Request #${index + 1}: Official Business (OB) can only be applied ahead of time if the transaction type is OB alone.`
            : `Request #${index + 1}: Dates beyond the current date are disabled in Apply ESARF. For scheduled OT ahead of time, please use Apply Pre-approved OT.`)
          : undefined,
        [`entry_${index}_dateTo`]: undefined,
        [`entry_${index}_offsetHours`]: undefined,
        [`entry_${index}_offsetBalance`]: undefined,
      }));
    } else if (kind === 'date_to') {
      const val = formatDateInput(selectedDate);
      let nextFrom = entries[index]?.dateFrom;
      let nextTo = val;
      if (isUseOffset) {
        nextFrom = val;
        nextTo = val;
        updateEntry(index, { dateFrom: val, dateTo: val });
      } else {
        const currentFrom = entries[index]?.dateFrom;
        nextFrom = currentFrom && dateStringToDate(currentFrom).getTime() <= dateStringToDate(val).getTime() ? currentFrom : val;
        if (getDaysBetweenYMD(nextFrom, val) > 1) {
          nextFrom = val;
        }
        updateEntry(index, { dateFrom: nextFrom, dateTo: val });
      }
      const isFuture = (nextFrom && nextFrom > todayStr) || (nextTo && nextTo > todayStr);
      const futureNotAllowed = !isPreApprovedMode && isFuture && entryTransKeys.length > 0 && !isUseOffset && !isNowObAlone;

      setValidationErrors((current) => ({
        ...current,
        [`entry_${index}_dateFrom`]: futureNotAllowed
          ? (entryTransKeys.includes('ob')
            ? `Request #${index + 1}: Official Business (OB) can only be applied ahead of time if the transaction type is OB alone.`
            : `Request #${index + 1}: Dates beyond the current date are disabled in Apply ESARF. For scheduled OT ahead of time, please use Apply Pre-approved OT.`)
          : undefined,
        [`entry_${index}_dateTo`]: undefined,
        [`entry_${index}_offsetHours`]: undefined,
        [`entry_${index}_offsetBalance`]: undefined,
      }));
    } else if (kind === 'time_from') {
      updateEntry(index, { timeFrom: formatTimeInput(selectedDate) });
      setValidationErrors((current) => ({
        ...current,
        [`entry_${index}_timeFrom`]: undefined,
        [`entry_${index}_offsetHours`]: undefined,
        [`entry_${index}_offsetBalance`]: undefined,
      }));
    } else if (kind === 'time_to') {
      updateEntry(index, { timeTo: formatTimeInput(selectedDate) });
      setValidationErrors((current) => ({
        ...current,
        [`entry_${index}_timeTo`]: undefined,
        [`entry_${index}_offsetHours`]: undefined,
        [`entry_${index}_offsetBalance`]: undefined,
      }));
    }
  }

  function pickerValue() {
    if (Platform.OS === 'ios') return tempPickerDate;
    if (!activeEntryPicker) return new Date();
    return valueForEntryPicker(activeEntryPicker.index, activeEntryPicker.kind);
  }

  function handlePickerChange(event: DateTimePickerEvent, selectedDate?: Date) {
    if (event.type === 'dismissed') {
      setActiveEntryPicker(null);
      return;
    }
    if (!selectedDate || !activeEntryPicker) return;
    if (Platform.OS === 'ios') {
      setTempPickerDate(selectedDate);
      return;
    }
    applyEntryPickerValue(activeEntryPicker.index, activeEntryPicker.kind, selectedDate);
    setActiveEntryPicker(null);
  }

  function confirmIosPicker() {
    if (activeEntryPicker) {
      applyEntryPickerValue(activeEntryPicker.index, activeEntryPicker.kind, tempPickerDate);
    }
    setActiveEntryPicker(null);
  }

  function openCustomScheduleModal() {
    closeTransientPanels();
    const { startTime, endTime } = parseScheduleToTimes(schedule);
    setCustomStartTime(startTime);
    setCustomEndTime(endTime);
    setCustomTimePickerKind('start');
    setCustomScheduleTimePicker(null);
    setIsCustomScheduleOpen(true);
  }

  function confirmCustomSchedule() {
    const formatted = getCustomSchedulePreview(customStartTime, customEndTime);
    setSchedule(formatted);
    setIsUserCustomSchedule(true);
    setValidationErrors((current) => ({ ...current, schedule: undefined }));
    setCustomScheduleTimePicker(null);
    setIsCustomScheduleOpen(false);
  }

  function openCustomTimePicker(kind: 'start' | 'end') {
    setCustomTimePickerKind(kind);
    setCustomScheduleTimePicker(kind);
  }

  function handleCustomTimePickerChange(event: DateTimePickerEvent, selectedDate?: Date) {
    if (event.type === 'dismissed') {
      setCustomTimePickerKind(null);
      setCustomScheduleTimePicker(null);
      return;
    }
    if (!selectedDate || !customTimePickerKind) return;
    if (Platform.OS === 'ios') {
      setTempCustomPickerDate(selectedDate);
      return;
    }
    const formattedTime = formatTimeInput(selectedDate);
    if (customTimePickerKind === 'start') {
      setCustomStartTime(formattedTime);
    } else {
      setCustomEndTime(formattedTime);
    }
    setCustomTimePickerKind(null);
    setCustomScheduleTimePicker(null);
  }

  function confirmIosCustomTimePicker() {
    if (customTimePickerKind) {
      const formattedTime = formatTimeInput(tempCustomPickerDate);
      if (customTimePickerKind === 'start') {
        setCustomStartTime(formattedTime);
      } else {
        setCustomEndTime(formattedTime);
      }
    }
    setCustomTimePickerKind(null);
    setCustomScheduleTimePicker(null);
  }

  function toggleDayOff(option: string) {
    const currentList = parseDayOffList(dayOff);
    const isSelected = currentList.includes(option);
    let nextList: string[];
    if (isSelected) {
      nextList = currentList.filter((d) => d !== option);
    } else {
      nextList = [...currentList, option];
    }
    const ordered = dayOffOptions.filter((d) => nextList.includes(d));
    const nextVal = ordered.length > 0 ? ordered.join(', ') : NO_DAY_OFF_LABEL;
    setDayOff(nextVal);
    setIsUserCustomDayOff(true);
    setValidationErrors((current) => ({ ...current, dayOff: undefined }));
  }

  function chooseSelectOption(value: string) {
    if (activeSelect === 'schedule') {
      if (value === 'Custom schedule...') {
        setActiveSelect(null);
        openCustomScheduleModal();
        return;
      }
      setSchedule(value);
      setIsUserCustomSchedule(true);
      setValidationErrors((current) => ({ ...current, schedule: undefined }));
    } else if (activeSelect === 'day_off') {
      setDayOff(value);
      setIsUserCustomDayOff(true);
      setValidationErrors((current) => ({ ...current, dayOff: undefined }));
    } else if (activeSelect === 'payroll_class') {
      setPayrollClass(value);
      setValidationErrors((current) => ({ ...current, payrollClass: undefined }));
      if (!isOvertimeAllowedForPayroll(value, { dateHired, employeeType })) {
        setEntries((prev) =>
          prev.map((entry) => {
            const keys = parseEntryTransactions(entry.transaction);
            if (keys.includes('ot')) {
              const remaining = keys.filter((k) => k !== 'ot');
              return { ...entry, transaction: remaining.join(',') };
            }
            return entry;
          })
        );
      }
      if (!isOffsetAllowedForPayroll(value, { dateHired, employeeType })) {
        setEntries((prev) =>
          prev.map((entry) => {
            const keys = parseEntryTransactions(entry.transaction);
            if (keys.includes('offset')) {
              const remaining = keys.filter((k) => k !== 'offset');
              return { ...entry, transaction: remaining.join(',') };
            }
            return entry;
          })
        );
      }
    }
    setActiveSelect(null);
  }

  const selectSheet = getSelectSheet(activeSelect, schedule, dayOff, payrollClass);
  const scheduleContextError = getScheduleContextError({
    dateFrom: primaryDateFrom,
    schedule,
    dayOff,
    isOperationsDepartment,
  });
  const payrollContextError = payrollClassOptions.includes(payrollClass)
    ? ''
    : 'Payroll class is missing from your employee profile. Contact HR before submitting ESARF.';
  const requestInfoNotice = scheduleContextError || payrollContextError;
  const hasUnsavedChanges =
    schedule !== initialSchedule ||
    dayOff !== initialDayOff ||
    payrollClass !== initialPayrollClass ||
    entries.length > 1 ||
    entries[0]?.transaction !== (initialTransactions[0] ?? '') ||
    entries[0]?.dateFrom !== initialDateFrom ||
    entries[0]?.dateTo !== initialDateTo ||
    entries[0]?.timeFrom !== initialTimeFrom ||
    entries[0]?.timeTo !== initialTimeTo ||
    entries[0]?.reason !== initialReason;

  function closeTransientPanels() {
    Keyboard.dismiss();
    setActiveEntryPicker(null);
    setActiveTransactionSelectIndex(null);
    setActiveDateChoiceIndex(null);
    setActiveSelect(null);
    setShowSubmissionNotes(false);
    setIsCustomScheduleOpen(false);
    setCustomTimePickerKind(null);
    setCustomScheduleTimePicker(null);
  }

  function confirmDiscard(action: () => void) {
    closeTransientPanels();

    platformAlert(
      isSubmitting ? 'Cancel submission?' : 'Discard ESARF request?',
      isSubmitting
        ? 'Submission is currently in progress. Are you sure you want to cancel?'
        : 'Are you sure you want to cancel and leave this page? Any unsaved changes will be lost.',
      [
        { text: 'Keep editing', style: 'cancel' },
        {
          text: isSubmitting ? 'Cancel Request' : 'Discard',
          style: 'destructive',
          onPress: () => {
            setIsSubmitting(false);
            action();
          },
        },
      ],
    );
  }

  useEffect(() => {
    const onBackPress = () => {
      confirmDiscard(onBack);
      return true;
    };

    const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => subscription.remove();
  }, [onBack, isSubmitting]);

  function validateForm() {
    const errors: Partial<Record<string, string>> = {};

    if (scheduleContextError) {
      errors.schedule = scheduleContextError;
    }
    if (!isValidScheduleValue(schedule)) errors.schedule = 'Schedule is required.';
    if (!isValidDayOffValue(dayOff)) errors.dayOff = 'Day off is required.';
    if (!payrollClassOptions.includes(payrollClass)) errors.payrollClass = 'Payroll class is required.';

    let runningOffsetBalance = effectiveOffsetBalance;
    const allocatedBySourceId: Record<string, number> = {};

    entries.forEach((entry, i) => {
      const num = i + 1;
      const transKeys = parseEntryTransactions(entry.transaction);
      if (!transKeys.length) errors[`entry_${i}_transaction`] = `Request #${num}: Select at least one transaction type.`;
      if (!isOtAllowed(payrollClass) && transKeys.includes('ot')) {
        errors[`entry_${i}_transaction`] = `Request #${num}: ${getOvertimeDisabledMessage(payrollClass)}`;
      }
      if (!isOffsetAllowed(payrollClass) && transKeys.includes('offset')) {
        errors[`entry_${i}_transaction`] = `Request #${num}: ${getOffsetDisabledMessage(payrollClass)}`;
      }
      if (!entry.dateFrom) errors[`entry_${i}_dateFrom`] = `Request #${num}: Date From is required.`;
      if (!entry.dateTo) errors[`entry_${i}_dateTo`] = `Request #${num}: Date To is required.`;
      if (entry.dateFrom && entry.dateTo) {
        const diff = getDaysBetweenYMD(entry.dateFrom, entry.dateTo);
        if (diff < 0) {
          errors[`entry_${i}_dateTo`] = `Request #${num}: Date To cannot be earlier than Date From.`;
        } else if (transKeys.includes('use_offset')) {
          if (diff > 0) {
            errors[`entry_${i}_dateTo`] = `Request #${num}: Each Use Offset Balance entry applies to a single day (4.00 hrs or 8.00 hrs). To apply for consecutive dates, tap "+ Add Another Request".`;
          }
        } else if (diff > 1) {
          errors[`entry_${i}_dateTo`] = `Request #${num}: ESARF date range can only be for a single day or two consecutive days (e.g., overnight overtime).`;
        }
        const todayStr = formatDateInput(new Date());
        if (!isPreApprovedMode) {
          const isEntryUseOffset = transKeys.includes('use_offset');
          const isEntryObAlone = isObAloneTransaction(entry.transaction);
          const hasFutureDate = Boolean(
            (entry.dateFrom && entry.dateFrom > todayStr) ||
            (entry.dateTo && entry.dateTo > todayStr)
          );
          if (hasFutureDate && !isEntryUseOffset && !isEntryObAlone) {
            const hasOb = transKeys.includes('ob') || (entry.transaction && entry.transaction.toLowerCase().includes('ob'));
            if (hasOb) {
              errors[`entry_${i}_dateFrom`] = `Request #${num}: Official Business (OB) can only be applied ahead of time if the transaction type is OB alone.`;
            } else {
              errors[`entry_${i}_dateFrom`] = `Request #${num}: Dates beyond the current date are disabled in Apply ESARF. For scheduled OT ahead of time, please use Apply Pre-approved OT.`;
            }
          }
        }
      }
      if (!entry.timeFrom) errors[`entry_${i}_timeFrom`] = `Request #${num}: Time From is required.`;
      if (!entry.timeTo) errors[`entry_${i}_timeTo`] = `Request #${num}: Time To is required.`;
      const hours = getEntryTotalHours(entry);
      if (transKeys.includes('use_offset')) {
        const sourceKey = getEntryOffsetSourceKey(entry);
        if (!sourceKey) {
          errors[`entry_${i}_offsetSource`] = `Request #${num}: Please select an approved offset request as your basis.`;
        }
        const sourceCredit = sourceKey
          ? approvedOffsetCreditByKey.get(sourceKey)
          : undefined;
        const alreadyAllocated = sourceKey
          ? (allocatedBySourceId[sourceKey] || 0)
          : 0;
        const sourceRemaining = sourceCredit
          ? Math.max(0, Number(((sourceCredit.remainingAmount ?? sourceCredit.amount) - alreadyAllocated).toFixed(2)))
          : runningOffsetBalance;
        const priorBalance = sourceKey && sourceCredit ? sourceRemaining : runningOffsetBalance;

        if (effectiveOffsetBalance <= 0 && approvedOffsetCredits.length === 0) {
          errors[`entry_${i}_offsetBalance`] = `Request #${num}: You have no available offset balance (0.00 hrs).`;
        } else if (sourceKey && sourceCredit && sourceRemaining <= 0) {
          errors[`entry_${i}_offsetBalance`] = `Request #${num}: Selected offset credit has no remaining balance left.`;
        } else if (priorBalance <= 0) {
          errors[`entry_${i}_offsetBalance`] = `Request #${num}: No available offset balance remaining for this entry (already allocated to previous entries).`;
        } else if (entry.timeFrom && entry.timeTo) {
          const warning = getUseOffsetValidationWarning(hours);
          if (warning) {
            errors[`entry_${i}_offsetHours`] = `Request #${num}: ${warning}`;
          } else if (hours > priorBalance) {
            errors[`entry_${i}_offsetBalance`] = sourceKey && sourceCredit
              ? `Request #${num}: Selected duration (${hours.toFixed(2)} hrs) exceeds remaining credit on the selected offset (${priorBalance.toFixed(2)} hrs).`
              : `Request #${num}: Selected duration (${hours.toFixed(2)} hrs) exceeds available offset balance (${priorBalance.toFixed(2)} hrs).`;
          }
        }
        if (sourceKey) {
          allocatedBySourceId[sourceKey] = alreadyAllocated + hours;
        }
        runningOffsetBalance = Math.max(0, runningOffsetBalance - hours);
      }
      if (transKeys.includes('offset')) {
        if (entry.timeFrom && entry.timeTo && hours < MIN_OFFSETABLE_HOURS) {
          errors[`entry_${i}_offsetHours`] = `Request #${num}: The minimum OT for Offset hours for a regular employee is ${MIN_OFFSETABLE_HOURS.toFixed(2)} hrs (half day). This request currently has ${hours.toFixed(2)} hrs. Please select Overtime (OT) or adjust your hours.`;
        }
      }
      if (!entry.reason.trim()) errors[`entry_${i}_reason`] = `Request #${num}: Reason is required.`;

      // Photo proof requirement:
      // Regular FIO transaction requires photo proof.
      // Pre-approved OT does NOT require photo proof.
      const isScheduledOt = isScheduledOtEntry(entry);
      const needsProof = !isPreApprovedMode && !isScheduledOt && isProofRequiredForTransactions(entry.transaction);
      const entryProofs = getEntryProofs(entry);
      if (needsProof && entryProofs.length === 0) {
        errors[`entry_${i}_proof`] = `Request #${num}: At least 1 photo proof is required for Failure to Punch In/Out (FIO).`;
      }
    });


    if (editingRequest) {
      const hasRegular = entries.some((e) => !parseEntryTransactions(e.transaction).includes('use_offset'));
      const hasUseOffset = entries.some((e) => parseEntryTransactions(e.transaction).includes('use_offset'));
      if (hasRegular && hasUseOffset) {
        errors.editing_mixed = 'When editing an existing request, you cannot mix Use Offset Balance with other transaction types.';
      }
    }

    const totalUseOffsetHours = entries
      .filter((e) => parseEntryTransactions(e.transaction).includes('use_offset'))
      .reduce((sum, e) => sum + getEntryTotalHours(e), 0);
    if (totalUseOffsetHours > effectiveOffsetBalance) {
      errors.total_use_offset = `Total Use Offset Balance duration (${totalUseOffsetHours.toFixed(2)} hrs) exceeds your available offset balance (${effectiveOffsetBalance.toFixed(2)} hrs).`;
    }

    return errors;
  }

  async function saveEsarfOffline(groupsToSave?: EsarfEntry[][]) {
    try {
      setIsSubmitting(true);
      setSubmitStatus('Saving ESARF offline on this device...');

      // Save any local photo proofs to local cache first
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const entryProofs = getEntryProofs(e);
        for (let pIdx = 0; pIdx < entryProofs.length; pIdx++) {
          const proof = entryProofs[pIdx];
          const isGalleryProof = proof.source === 'gallery' || (!proof.timestamp && !proof.locationText);
          if (isGalleryProof) {
            proof.source = 'gallery';
            proof.timestamp = undefined;
            proof.locationText = undefined;
          }
          if (!proof.photoProofId) {
            try {
              const now = new Date(proof.timestamp || Date.now());
              const tsFormatted = formatProofTimestamp(now);
              const userInfo = await resolveCurrentUserInfo();
              const proofItem: PhotoProofItem = {
                id: `proof_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
                photoUri: proof.uri,
                source: isGalleryProof ? 'gallery' : (proof.source || 'photo_proof'),
                timestamp: isGalleryProof ? now.toISOString() : (proof.timestamp || now.toISOString()),
                timeDigits: isGalleryProof ? '' : tsFormatted.timeDigits,
                timePeriod: isGalleryProof ? '' : tsFormatted.timePeriod,
                dateFormatted: isGalleryProof ? '' : tsFormatted.dateFormatted,
                dayFormatted: isGalleryProof ? '' : tsFormatted.dayFormatted,
                locationText: isGalleryProof ? '' : (proof.locationText || userInfo.resolvedStore || 'Tacloban City, 6500'),
                employeeId: userInfo.resolvedEmpId || null,
                employeeName: userInfo.resolvedName,
                userEmail: userInfo.resolvedEmail || null,
                storeName: userInfo.resolvedStore,
                isWatermarked: isGalleryProof ? true : false,
                syncedToCloud: false,
              };
              await savePhotoProof(proofItem);
              proof.photoProofId = proofItem.id;
            } catch {
              // ignore
            }
          }
        }
        e.proof = entryProofs[0] || null;
        e.proofs = entryProofs;
      }

      const isEdit = Boolean(editingRequest) && !isDraftEditing;
      const targetReqId = isEdit ? (editingRequest?.request_id || (editingRequest as any)?.id) : undefined;

      const regularEntries = entries.filter(
        (e) => !parseEntryTransactions(e.transaction).includes('use_offset'),
      );
      const useOffsetEntries = entries.filter(
        (e) => parseEntryTransactions(e.transaction).includes('use_offset'),
      );
      const targetGroups = groupsToSave || (isEdit && targetReqId ? [entries] : [
        ...(regularEntries.length > 0 ? [regularEntries] : []),
        ...(useOffsetEntries.length > 0 ? [useOffsetEntries] : []),
      ]);

      for (let g = 0; g < targetGroups.length; g++) {
        const groupEntries = targetGroups[g];
        const allTransKeys = groupEntries.flatMap((e) => parseEntryTransactions(e.transaction));
        const isUseOffset = allTransKeys.includes('use_offset');
        const isOffsetEarn = allTransKeys.includes('offset');

        let primaryRequestType: RequestTypeCode = 'overtime';
        if (isUseOffset) {
          primaryRequestType = 'use_offset';
        } else if (isOffsetEarn) {
          primaryRequestType = 'offset_earn';
        }

        const transactionTypesPerEntry = groupEntries.map((e) => {
          const keys = parseEntryTransactions(e.transaction);
          const opts = transactionOptions.filter((t) => keys.includes(t.key));
          return opts.map((t) => t.backendLabel || t.shortLabel || t.label).join('/') || e.transaction;
        });
        const combinedTransactionType = Array.from(new Set(transactionTypesPerEntry)).join(', ');

        const totalHoursSum = groupEntries.reduce((sum, e) => {
          if (isFioOrObOnly(e.transaction)) {
            return sum;
          }
          const keys = parseEntryTransactions(e.transaction);
          const hrs = getEntryTotalHours(e);
          if (keys.includes('offset')) {
            return sum + calculateCreditedOffsetHours(hrs);
          }
          return sum + hrs;
        }, 0);

        const allDatesFrom = groupEntries.map((e) => e.dateFrom).filter(Boolean);
        const allDatesTo = groupEntries.map((e) => e.dateTo || e.dateFrom).filter(Boolean);
        const sortedFrom = [...allDatesFrom].sort();
        const sortedTo = [...allDatesTo].sort();

        const firstEntry = groupEntries[0];
        const lastEntry = groupEntries[groupEntries.length - 1];
        const overallDateFrom = sortedFrom[0] || firstEntry.dateFrom;
        const overallDateTo = sortedTo[sortedTo.length - 1] || lastEntry.dateTo || lastEntry.dateFrom || firstEntry.dateFrom;
        const overallTimeFrom = firstEntry.timeFrom;
        const overallTimeTo = lastEntry.timeTo || firstEntry.timeTo;

        const formatProofTags = (proofInput?: EsarfAttachment[] | EsarfAttachment | null) => {
          if (!proofInput) return '';
          const proofsList = Array.isArray(proofInput) ? proofInput : [proofInput];
          let tags = '';
          for (const proof of proofsList) {
            if (!proof) continue;
            const link = proof.driveWebViewLink || (proof.uri?.startsWith('http') ? proof.uri : proof.uri);
            if (!link) continue;
            tags += ` [Proof: ${link}]`;
            const isGallery = proof.source === 'gallery' || (!proof.timestamp && !proof.locationText);
            if (isGallery) {
              tags += ` [ProofSource: gallery]`;
            } else {
              if (proof.timestamp) tags += ` [ProofTime: ${proof.timestamp}]`;
              if (proof.locationText) tags += ` [ProofLoc: ${proof.locationText.replace(/[\[\]]/g, '').trim()}]`;
              if (proof.photoProofId) tags += ` [ProofId: ${proof.photoProofId}]`;
            }
          }
          return tags;
        };

        const cleanReasonText = (text: string, eventName?: string) => {
          if (!text) return '';
          let cleaned = text.trim();
          const match = cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)\s*.*?\([^)]*hrs?\):\s*([\s\S]*)$/i)
            || cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)\s*.*?:\s+([\s\S]*)$/i)
            || cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)[^:]*:\s*([\s\S]*)$/i);
          if (match) cleaned = match[1].trim();

          const displaced = cleaned.match(
            /^\d{2}(?::\d{2})?\s*(?:AM|PM)?\s*-\s*\d{1,2}:\d{2}\s*(?:AM|PM)?\s*(?:\([\d.]+\s*hrs?\))?:\s*([\s\S]*)$/i
          );
          if (displaced) {
            cleaned = displaced[1].trim();
          }
          cleaned = cleaned
            .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
            .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[Store:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[OffsetSourceId:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[OffsetSourceTxId:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[OffsetSource:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[OffsetSourceReason:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[Pre-?Approved(?::\s*[^\]]+)?\]\s*/gi, '')
            .trim();
          if (eventName && eventName.trim()) {
            const escaped = eventName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const repeated = new RegExp(`(?:Event:\\s*)?${escaped}\\s*(?:Event:\\s*)?${escaped}`, 'gi');
            cleaned = cleaned.replace(repeated, `Event: ${eventName.trim()}`).trim();
          }
          return cleaned;
        };

        const getOffsetSourceTags = (entry: EsarfEntry) => {
          const reqId = entry.offsetSourceRequestId?.trim();
          const txId = entry.offsetSourceTransactionId?.trim();
          if (!reqId && !txId) return '';
          const label = entry.offsetSourceLabel?.replace(/[\[\]]/g, '').trim();
          const sourceReason = entry.offsetSourceReason?.replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim();
          return `${reqId ? ` [OffsetSourceId: ${reqId}]` : ''}${txId ? ` [OffsetSourceTxId: ${txId}]` : ''}${label ? ` [OffsetSource: ${label}]` : ''}${sourceReason ? ` [OffsetSourceReason: ${sourceReason}]` : ''}`;
        };

        const getEventTag = (reasonText: string, eventName?: string) => {
          if (!eventName || !eventName.trim()) return '';
          const trimmed = eventName.trim();
          if (reasonText.toLowerCase().includes(trimmed.toLowerCase())) {
            return '';
          }
          return ` [Event: ${trimmed}]`;
        };

        let combinedReason: string;
        if (groupEntries.length === 1) {
          const fEntry = groupEntries[0];
          const keys = parseEntryTransactions(fEntry.transaction);
          const isOtOrOffset = keys.includes('ot') || keys.includes('offset') || isOvertimeTransaction(fEntry.transaction) || isOffsetTransaction(fEntry.transaction);
          const isOffset = keys.includes('offset');
          const hrs = getEntryTotalHours(fEntry);
          const actualTag = isOffset && hrs >= MIN_OFFSETABLE_HOURS ? ` [Actual: ${hrs.toFixed(2)} hrs]` : '';
          const cleanReason = cleanReasonText(fEntry.reason, fEntry.eventName);
          const eventTag = getEventTag(cleanReason, fEntry.eventName);
          const breakTag = isOtOrOffset && fEntry.breakFrom && fEntry.breakTo
            ? ` [Break: ${formatTimeDisplay(fEntry.breakFrom)} - ${formatTimeDisplay(fEntry.breakTo)}]`
            : '';
          const proofTag = formatProofTags(getEntryProofs(fEntry));
          const offsetSourceTag = keys.includes('use_offset') ? getOffsetSourceTags(fEntry) : '';
          combinedReason = `${cleanReason}${eventTag}${offsetSourceTag}${breakTag}${actualTag}${proofTag}`.trim();
        } else {
          combinedReason = groupEntries
            .map((e, idx) => {
              const keys = parseEntryTransactions(e.transaction);
              const isOtOrOffset = keys.includes('ot') || keys.includes('offset') || isOvertimeTransaction(e.transaction) || isOffsetTransaction(e.transaction);
              const opts = transactionOptions.filter((t) => keys.includes(t.key));
              const transLabel = opts.map((t) => t.backendLabel || t.shortLabel || t.label).join('/') || e.transaction;
              const dateStr = formatEsarfDateRange(e.dateFrom, e.dateTo);
              const timeFromStr = e.timeFrom ? formatTimeDisplay(e.timeFrom) : '';
              const timeToStr = e.timeTo ? formatTimeDisplay(e.timeTo) : '';
              const hrs = getEntryTotalHours(e);
              const isOffset = keys.includes('offset');
              const creditedHrs = isOffset ? calculateCreditedOffsetHours(hrs) : hrs;
              const cleanReason = cleanReasonText(e.reason, e.eventName);
              const eventTag = getEventTag(cleanReason, e.eventName);
              const offsetSourceTag = keys.includes('use_offset') ? getOffsetSourceTags(e) : '';
              const breakTag = isOtOrOffset && e.breakFrom && e.breakTo
                ? ` [Break: ${formatTimeDisplay(e.breakFrom)} - ${formatTimeDisplay(e.breakTo)}]`
                : '';
              const proofTag = formatProofTags(getEntryProofs(e));
              const actualTag = isOffset && hrs >= MIN_OFFSETABLE_HOURS ? ` [Actual: ${hrs.toFixed(2)} hrs]` : '';
              const isFioOrOb = isFioOrObOnly(e.transaction);
              const hrsDisplay = isFioOrOb ? '' : ` (${creditedHrs.toFixed(2)} hrs)`;
              return `[Entry ${idx + 1}] (${transLabel}) ${dateStr} ${timeFromStr}-${timeToStr}${hrsDisplay}: ${cleanReason}${eventTag}${offsetSourceTag}${breakTag}${actualTag}${proofTag}`;
            })
            .join('\n');
        }

        const isOfflineTarget = Boolean(isEdit && targetReqId && targetReqId.startsWith('offline_'));
        const offlineReqId = isEdit && targetReqId
          ? (isOfflineTarget ? targetReqId : (targetReqId.startsWith('offline_update_') ? targetReqId : `offline_update_${targetReqId}`))
          : `offline_esarf_${Date.now()}_${g}`;

        const isScheduledOffline = isPreApprovedMode;
        const offlineInitialStatus = isScheduledOffline ? 'Pre-Approved (Offline)' : 'Pending Sync (Offline)';
        const displayReqId = isEdit && targetReqId ? targetReqId : offlineReqId;

        const displayItem: MyRequest = {
          request_id: displayReqId,
          request_type_code: primaryRequestType,
          request_type_name: 'ESARF',
          status: editingRequest?.status || offlineInitialStatus,
          submitted_at: editingRequest?.submitted_at || new Date().toISOString(),
          final_approved_at: editingRequest?.final_approved_at ?? null,
          rejected_at: null,
          rejected_reason: null,
          date_from: overallDateFrom,
          date_to: overallDateTo,
          time_from: overallTimeFrom,
          time_to: overallTimeTo,
          break_from: (groupEntries.find((e) => e.breakFrom && e.breakTo) || groupEntries[0])?.breakFrom || null,
          break_to: (groupEntries.find((e) => e.breakFrom && e.breakTo) || groupEntries[0])?.breakTo || null,
          total_hours: totalHoursSum,
          time_schedule: schedule,
          day_off: dayOff,
          payroll_class: payrollClass,
          transaction_type: combinedTransactionType,
          leave_type: null,
          leave_category: null,
          start_date: null,
          end_date: null,
          total_days: null,
          paid_days: null,
          unpaid_days: null,
          reason: combinedReason,
          approval_summary: (() => {
            const rawWorkflow = groupEntries.find((e) => e.workflowSteps && e.workflowSteps.length > 0)?.workflowSteps || defaultWorkflowSteps;
            const groupWorkflow = isPreApprovedMode ? rawWorkflow.slice(0, 1) : rawWorkflow;
            return groupWorkflow.length > 0
              ? groupWorkflow.map((ws) => {
                const effLevel = resolveApproverLevel(ws);
                return {
                  step_order: ws.step_order,
                  required_level: effLevel,
                  position_level: ws.position_level || effLevel,
                  approver_level: ws.approver_level || effLevel,
                  level: effLevel,
                  status: ws.step_order === 1 ? 'Pending Sync (Offline)' : 'waiting',
                  acted_at: null,
                  remarks: 'Saved locally on device. Will auto-sync once online.',
                  skipped_reason: null,
                  approver_employee_id: ws.approver_employee_id || null,
                  approver_name: ws.approver_name,
                  approver_position_name: ws.approver_position_name || null,
                  approver_employee_no: ws.approver_employee_no || null,
                  is_reassigned: false,
                };
              })
              : editingRequest?.approval_summary || (isPreApprovedMode ? [
                {
                  step_order: 1,
                  required_level: 1,
                  status: 'Pending Sync (Offline)',
                  acted_at: null,
                  remarks: 'Saved locally on device. Will auto-sync to database once internet is restored.',
                  skipped_reason: null,
                  approver_name: 'Approver 1',
                  approver_employee_no: 'SYS-LOCAL',
                },
              ] : [
                {
                  step_order: 1,
                  required_level: 1,
                  status: 'Pending Sync (Offline)',
                  acted_at: null,
                  remarks: 'Saved locally on device. Will auto-sync to database once internet is restored.',
                  skipped_reason: null,
                  approver_name: 'Approver 1',
                  approver_employee_no: 'SYS-LOCAL',
                },
                {
                  step_order: 2,
                  required_level: 2,
                  status: 'waiting',
                  acted_at: null,
                  remarks: 'Pending online sync.',
                  skipped_reason: null,
                  approver_name: 'Approver 2',
                  approver_employee_no: null,
                },
              ]);
          })(),
        };

        const dutyEntry = groupEntries.find((e) => Boolean(e.dutyStoreId)) || groupEntries[0];
        const groupDutyStoreId = dutyEntry?.dutyStoreId || null;
        const groupDutyStoreName = dutyEntry?.dutyStoreName || null;
        const customApproversPayload: { step_order: number; approver_employee_id: string }[] = [];
        if (groupDutyStoreId) {
          const dutySteps = dutyEntry?.workflowSteps || [];
          for (const s of dutySteps) {
            if (isPreApprovedMode && s.step_order > 1) continue;
            if (s.approver_employee_id && !customApproversPayload.some((c) => c.step_order === s.step_order)) {
              customApproversPayload.push({
                step_order: s.step_order,
                approver_employee_id: s.approver_employee_id,
              });
            }
          }
        }

        await enqueueOfflineItem({
          id: offlineReqId,
          type: 'esarf',
          createdAt: new Date().toISOString(),
          payload: {
            isPreApproved: isScheduledOffline,
            isPreApprovedMode,
            primaryRequestType,
            overallDateFrom,
            overallDateTo,
            overallTimeFrom,
            overallTimeTo,
            breakFrom: (groupEntries.find((e) => e.breakFrom && e.breakTo) || groupEntries[0])?.breakFrom || null,
            breakTo: (groupEntries.find((e) => e.breakFrom && e.breakTo) || groupEntries[0])?.breakTo || null,
            totalHoursSum,
            combinedReason,
            schedule,
            dayOff,
            payrollClass,
            combinedTransactionType,
            storeId: groupDutyStoreId,
            storeName: groupDutyStoreName,
            customApprovers: customApproversPayload.length > 0 ? customApproversPayload : null,
            attachedProofs: groupEntries.flatMap((e) => getEntryProofs(e)).map((p) => {
              const isGallery = p.source === 'gallery' || (!p.timestamp && !p.locationText);
              return {
                photoProofId: p.photoProofId,
                uri: p.uri,
                localFileUri: (p as any).localFileUri || p.uri,
                timestamp: isGallery ? undefined : p.timestamp,
                locationText: isGallery ? undefined : p.locationText,
                driveWebViewLink: p.driveWebViewLink,
                source: (isGallery ? 'gallery' : (p.source || 'photo_proof')) as 'gallery' | 'photo_proof' | 'camera',
              };
            }),
            isEdit: isEdit && !isOfflineTarget,
            targetRequestId: isEdit && !isOfflineTarget ? targetReqId : undefined,
          },
          displayItem,
          syncAttempts: 0,
        });
      }

      if (savedDraftId) {
        await deleteEsarfDraft(draftUserKey, savedDraftId).catch(() => { });
      }
      setSubmitStatus(isEdit ? 'ESARF update saved locally on this device.' : 'ESARF saved locally on this device.');
      onToast?.({
        tone: 'success',
        title: isEdit ? 'Update Saved Offline 📱' : 'Saved Offline 📱',
        message: isEdit
          ? 'Your updated ESARF request and photos are saved safely on this device. They will automatically sync to the database once connected.'
          : 'Your ESARF request and photos are saved safely on this device. They will automatically sync to the database once connected.',
      });
      await onSubmitted?.();
    } catch (saveErr) {
      console.warn('[ApplyEsarf] Failed to save offline:', saveErr);
      onToast?.({ tone: 'error', title: 'Save Failed', message: 'Could not save offline request.' });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function executeSubmit() {
    setIsSubmitting(true);
    setSubmitStatus(`Submitting ${entries.length} request(s)...`);

    // If device is offline, immediately save offline without timeout delay
    if (!isAppOnline()) {
      await saveEsarfOffline();
      return;
    }

    const warningTimer = setTimeout(() => {
      setSubmitStatus((current) =>
        current ? `${current} (connection taking longer than expected... please wait)` : 'Submitting... (connection taking longer than expected...)',
      );
    }, 12000);

    try {
      // 0. Ensure all attached proofs have valid Google Drive links and database IDs before submitting
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const entryProofs = getEntryProofs(e);
        for (let pIdx = 0; pIdx < entryProofs.length; pIdx++) {
          const proof = entryProofs[pIdx];
          if (proof.driveWebViewLink && proof.driveWebViewLink.startsWith('http')) {
            continue;
          }

          // Check if proof has synced to cloud
          if (proof.photoProofId) {
            const details = await fetchPhotoProofDetails(null, { proofId: proof.photoProofId });
            if (details?.driveWebViewLink && details.driveWebViewLink.startsWith('http')) {
              proof.driveWebViewLink = details.driveWebViewLink;
              proof.uri = details.photoUri || proof.uri;
              continue;
            }
          }

          // Upload to Google Drive and database if missing link (e.g. from gallery or sync still pending)
          try {
            setSubmitStatus(
              entryProofs.length > 1
                ? `Syncing photo proof ${pIdx + 1} for Request #${i + 1} to Google Drive & database...`
                : `Syncing photo proof for Request #${i + 1} to Google Drive & database...`,
            );
            const isGalleryProof = proof.source === 'gallery';
            const now = new Date(proof.timestamp || Date.now());
            const tsFormatted = formatProofTimestamp(now);
            const userInfo = await resolveCurrentUserInfo();
            const proofItemToUpload: PhotoProofItem = {
              id: proof.photoProofId || `proof_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
              photoUri: proof.uri,
              source: isGalleryProof ? 'gallery' : (proof.source || 'photo_proof'),
              timestamp: isGalleryProof ? now.toISOString() : (proof.timestamp || now.toISOString()),
              timeDigits: isGalleryProof ? '' : tsFormatted.timeDigits,
              timePeriod: isGalleryProof ? '' : tsFormatted.timePeriod,
              dateFormatted: isGalleryProof ? '' : tsFormatted.dateFormatted,
              dayFormatted: isGalleryProof ? '' : tsFormatted.dayFormatted,
              locationText: isGalleryProof ? '' : (proof.locationText || userInfo.resolvedStore || 'Tacloban City, 6500'),
              employeeId: userInfo.resolvedEmpId || null,
              employeeName: userInfo.resolvedName,
              userEmail: userInfo.resolvedEmail || null,
              storeName: userInfo.resolvedStore,
              isWatermarked: isGalleryProof ? true : false,
            };

            await savePhotoProof(proofItemToUpload);

            if (proofItemToUpload.driveWebViewLink) {
              proof.driveWebViewLink = proofItemToUpload.driveWebViewLink;
              proof.uri = proofItemToUpload.photoUri || proof.uri;
              proof.photoProofId = proofItemToUpload.id;
            }
          } catch (uploadErr) {
            console.warn(`[ApplyEsarf] Upload proof ${pIdx + 1} for entry ${i + 1} exception:`, uploadErr);
          }
        }
        e.proof = entryProofs[0] || null;
        e.proofs = entryProofs;
      }

      if (editingRequest && !isDraftEditing) {
        const targetReqId = editingRequest.request_id || (editingRequest as any).id;
        if (!targetReqId) {
          throw new Error('Request ID is missing.');
        }

        if (targetReqId.startsWith('offline_')) {
          // If editing an offline-created request while online, clean up old offline queue item & local placeholder,
          // then fall through to submit directly to database
          await removeOfflineItem(targetReqId).catch(() => { });
          await removeRequestFromLocalCache(targetReqId).catch(() => { });
        } else {
          const lockInfo = await withTimeout(
            checkApproverActiveViewing(targetReqId),
            10000,
            'Checking approver status timed out. Please try again.',
          );
          if (lockInfo.isLocked) {
            const msg = `This request is currently being reviewed by your manager/approver (${lockInfo.approverName || 'Manager'}). Editing is temporarily disabled while they are viewing it to prevent data conflicts.`;
            setActiveLockInfo(lockInfo);
            setSubmitStatus(msg);
            setIsSubmitting(false);
            return;
          }

          const allTransKeys = entries.flatMap((e) => parseEntryTransactions(e.transaction));
          const isUseOffset = allTransKeys.includes('use_offset');
          const isOffsetEarn = allTransKeys.includes('offset');

          let primaryRequestType: RequestTypeCode = 'overtime';
          if (isUseOffset) {
            primaryRequestType = 'use_offset';
          } else if (isOffsetEarn) {
            primaryRequestType = 'offset_earn';
          }

          const transactionTypesPerEntry = entries.map((e) => {
            const keys = parseEntryTransactions(e.transaction);
            const opts = transactionOptions.filter((t) => keys.includes(t.key));
            return opts.map((t) => t.backendLabel || t.shortLabel || t.label).join('/') || e.transaction;
          });
          const combinedTransactionType = Array.from(new Set(transactionTypesPerEntry)).join(', ');
          const totalHoursSum = entries.reduce((sum, e) => {
            if (isFioOrObOnly(e.transaction)) {
              return sum;
            }
            const keys = parseEntryTransactions(e.transaction);
            const hrs = getEntryTotalHours(e);
            if (keys.includes('offset')) {
              return sum + calculateCreditedOffsetHours(hrs);
            }
            return sum + hrs;
          }, 0);

          const allDatesFrom = entries.map((e) => e.dateFrom).filter(Boolean);
          const allDatesTo = entries.map((e) => e.dateTo || e.dateFrom).filter(Boolean);
          const sortedFrom = [...allDatesFrom].sort();
          const sortedTo = [...allDatesTo].sort();

          const firstEntry = entries[0];
          const lastEntry = entries[entries.length - 1];
          const overallDateFrom = sortedFrom[0] || firstEntry.dateFrom;
          const overallDateTo = sortedTo[sortedTo.length - 1] || lastEntry.dateTo || lastEntry.dateFrom || firstEntry.dateFrom;
          const overallTimeFrom = firstEntry.timeFrom;
          const overallTimeTo = lastEntry.timeTo || firstEntry.timeTo;

          const cleanReasonText = (text: string, eventName?: string) => {
            if (!text) return '';
            let cleaned = text.trim();
            const match = cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)\s*.*?\([^)]*hrs?\):\s*([\s\S]*)$/i)
              || cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)\s*.*?:\s+([\s\S]*)$/i)
              || cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)[^:]*:\s*([\s\S]*)$/i);
            if (match) cleaned = match[1].trim();

            const displaced = cleaned.match(
              /^\d{2}(?::\d{2})?\s*(?:AM|PM)?\s*-\s*\d{1,2}:\d{2}\s*(?:AM|PM)?\s*(?:\([\d.]+\s*hrs?\))?:\s*([\s\S]*)$/i
            );
            if (displaced) {
              cleaned = displaced[1].trim();
            }
            cleaned = cleaned
              .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
              .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[Store:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[OffsetSourceId:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[OffsetSource:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[OffsetSourceReason:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
              .replace(/\[Pre-?Approved(?::\s*[^\]]+)?\]\s*/gi, '')
              .trim();
            if (eventName && eventName.trim()) {
              const escaped = eventName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const repeated = new RegExp(`(?:Event:\\s*)?${escaped}\\s*(?:Event:\\s*)?${escaped}`, 'gi');
              cleaned = cleaned.replace(repeated, `Event: ${eventName.trim()}`).trim();
            }
            return cleaned;
          };

          const getOffsetSourceTags = (entry: EsarfEntry) => {
            const id = entry.offsetSourceRequestId?.trim();
            if (!id) return '';
            const label = entry.offsetSourceLabel?.replace(/[\[\]]/g, '').trim();
            const sourceReason = entry.offsetSourceReason?.replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim();
            return ` [OffsetSourceId: ${id}]${label ? ` [OffsetSource: ${label}]` : ''}${sourceReason ? ` [OffsetSourceReason: ${sourceReason}]` : ''}`;
          };

          const getEventTag = (reasonText: string, eventName?: string) => {
            if (!eventName || !eventName.trim()) return '';
            const trimmed = eventName.trim();
            if (reasonText.toLowerCase().includes(trimmed.toLowerCase())) {
              return '';
            }
            return ` [Event: ${trimmed}]`;
          };

          const formatProofTags = (proofInput?: EsarfAttachment[] | EsarfAttachment | null) => {
            if (!proofInput) return '';
            const proofsList = Array.isArray(proofInput) ? proofInput : [proofInput];
            let tags = '';
            for (const proof of proofsList) {
              if (!proof) continue;
              const link = proof.driveWebViewLink || (proof.uri?.startsWith('http') ? proof.uri : '');
              if (!link) continue;
              tags += ` [Proof: ${link}]`;
              const isGallery = proof.source === 'gallery' || (!proof.timestamp && !proof.locationText);
              if (isGallery) {
                tags += ` [ProofSource: gallery]`;
              } else {
                if (proof.timestamp) tags += ` [ProofTime: ${proof.timestamp}]`;
                if (proof.locationText) {
                  const cleanLoc = proof.locationText.replace(/[\[\]]/g, '').trim();
                  if (cleanLoc) tags += ` [ProofLoc: ${cleanLoc}]`;
                }
                if (proof.photoProofId) tags += ` [ProofId: ${proof.photoProofId}]`;
              }
            }
            return tags;
          };

          let combinedReason: string;
          if (entries.length === 1) {
            const firstEntry = entries[0];
            const keys = parseEntryTransactions(firstEntry.transaction);
            const isOtOrOffset = keys.includes('ot') || keys.includes('offset') || isOvertimeTransaction(firstEntry.transaction) || isOffsetTransaction(firstEntry.transaction);
            const isOffset = keys.includes('offset');
            const hrs = getEntryTotalHours(firstEntry);
            const actualTag = isOffset && hrs >= MIN_OFFSETABLE_HOURS ? ` [Actual: ${hrs.toFixed(2)} hrs]` : '';
            const cleanReason = cleanReasonText(firstEntry.reason, firstEntry.eventName);
            const eventTag = getEventTag(cleanReason, firstEntry.eventName);
            const breakTag = isOtOrOffset && firstEntry.breakFrom && firstEntry.breakTo
              ? ` [Break: ${formatTimeDisplay(firstEntry.breakFrom)} - ${formatTimeDisplay(firstEntry.breakTo)}]`
              : '';
            const proofTag = formatProofTags(getEntryProofs(firstEntry));
            const offsetSourceTag = keys.includes('use_offset') ? getOffsetSourceTags(firstEntry) : '';
            combinedReason = `${cleanReason}${eventTag}${offsetSourceTag}${breakTag}${actualTag}${proofTag}`.trim();
          } else {
            combinedReason = entries
              .map((e, idx) => {
                const keys = parseEntryTransactions(e.transaction);
                const isOtOrOffset = keys.includes('ot') || keys.includes('offset') || isOvertimeTransaction(e.transaction) || isOffsetTransaction(e.transaction);
                const opts = transactionOptions.filter((t) => keys.includes(t.key));
                const transLabel = opts.map((t) => t.backendLabel || t.shortLabel || t.label).join('/') || e.transaction;
                const dateStr = formatEsarfDateRange(e.dateFrom, e.dateTo);
                const timeFromStr = e.timeFrom ? formatTimeDisplay(e.timeFrom) : '';
                const timeToStr = e.timeTo ? formatTimeDisplay(e.timeTo) : '';
                const hrs = getEntryTotalHours(e);
                const isOffset = keys.includes('offset');
                const creditedHrs = isOffset ? calculateCreditedOffsetHours(hrs) : hrs;
                const cleanReason = cleanReasonText(e.reason, e.eventName);
                const eventTag = getEventTag(cleanReason, e.eventName);
                const offsetSourceTag = keys.includes('use_offset') ? getOffsetSourceTags(e) : '';
                const breakTag = isOtOrOffset && e.breakFrom && e.breakTo
                  ? ` [Break: ${formatTimeDisplay(e.breakFrom)} - ${formatTimeDisplay(e.breakTo)}]`
                  : '';
                const proofTag = formatProofTags(getEntryProofs(e));
                const actualTag = isOffset && hrs >= MIN_OFFSETABLE_HOURS ? ` [Actual: ${hrs.toFixed(2)} hrs]` : '';
                const isFioOrOb = isFioOrObOnly(e.transaction);
                const hrsDisplay = isFioOrOb ? '' : ` (${creditedHrs.toFixed(2)} hrs)`;
                return `[Entry ${idx + 1}] (${transLabel}) ${dateStr} ${timeFromStr}-${timeToStr}${hrsDisplay}: ${cleanReason}${eventTag}${offsetSourceTag}${breakTag}${actualTag}${proofTag}`;
              })
              .join('\n');
          }

          const entryWithBreak = entries.find((e) => e.breakFrom && e.breakTo);
          const dutyEntry = entries.find((e) => Boolean(e.dutyStoreId)) || firstEntry;
          const editDutyStoreId = dutyEntry?.dutyStoreId || null;
          const editCustomApprovers = editDutyStoreId
            ? (dutyEntry?.workflowSteps || [])
              .filter((s) => !(isPreApprovedMode && s.step_order > 1) && Boolean(s.approver_employee_id))
              .map((s) => ({
                step_order: s.step_order,
                approver_employee_id: s.approver_employee_id!,
              }))
            : [];

          await withTimeout(
            updateMyPendingRequest({
              requestId: targetReqId,
              requestTypeCode: primaryRequestType,
              dateFrom: overallDateFrom,
              dateTo: overallDateTo,
              timeFrom: overallTimeFrom,
              timeTo: overallTimeTo,
              breakFrom: entryWithBreak?.breakFrom || firstEntry.breakFrom || null,
              breakTo: entryWithBreak?.breakTo || firstEntry.breakTo || null,
              totalHours: totalHoursSum,
              timeSchedule: schedule,
              dayOff: dayOff,
              payrollClass: payrollClass,
              transactionType: combinedTransactionType,
              reason: isPreApprovedMode && !combinedReason.includes('[PreApproved]')
                ? `${combinedReason} [PreApproved]`.trim()
                : combinedReason,
              storeId: editDutyStoreId,
              customApprovers: editCustomApprovers.length > 0 ? editCustomApprovers : null,
            }),
            25000,
            'Updating ESARF request timed out. Please check your network connection.',
          );

          const successStatus = isPreApprovedMode
            ? 'Pre-approved OT request updated.'
            : `Updated ESARF request with ${entries.length} entry(ies).`;

          setSubmitStatus(successStatus);
          onToast?.({
            tone: 'success',
            title: isPreApprovedMode
              ? 'Request Updated'
              : 'ESARF updated',
            message: successStatus,
          });
          if (savedDraftId) {
            await deleteEsarfDraft(draftUserKey, savedDraftId).catch(() => { });
          }
          invalidateRequestsCache();
          invalidateBalanceHistoryCache();
          const reqCacheKey = await getMyRequestsCacheKey();
          await removeCacheItem(reqCacheKey).catch(() => { });
          await removeCacheItem('my_requests_v1').catch(() => { });
          await onSubmitted?.();
          return;
        }
      }

      // New submission: partition entries into regular (Group A) and Use Offset (Group B)
      const isEntryUseOffset = (entry: EsarfEntry) => {
        const keys = parseEntryTransactions(entry.transaction);
        return keys.includes('use_offset');
      };

      const regularEntries = entries.filter((e) => !isEntryUseOffset(e));
      const useOffsetEntries = entries.filter((e) => isEntryUseOffset(e));

      const groupsToSubmit: EsarfEntry[][] = [];
      if (regularEntries.length > 0) {
        groupsToSubmit.push(regularEntries);
      }
      if (useOffsetEntries.length > 0) {
        groupsToSubmit.push(useOffsetEntries);
      }

      for (let g = 0; g < groupsToSubmit.length; g++) {
        if (submittedGroupIndices.current.has(g)) {
          continue;
        }

        if (g > 0) {
          // Brief pause between separate group submissions to stabilize connection pool
          await new Promise((r) => setTimeout(r, 450));
        }

        const groupEntries = groupsToSubmit[g];
        if (groupsToSubmit.length > 1) {
          setSubmitStatus(`Submitting request ${g + 1} of ${groupsToSubmit.length}...`);
        }

        const allTransKeys = groupEntries.flatMap((e) => parseEntryTransactions(e.transaction));
        const isUseOffset = allTransKeys.includes('use_offset');
        const isOffsetEarn = allTransKeys.includes('offset');

        let primaryRequestType: RequestTypeCode = 'overtime';
        if (isUseOffset) {
          primaryRequestType = 'use_offset';
        } else if (isOffsetEarn) {
          primaryRequestType = 'offset_earn';
        }

        const transactionTypesPerEntry = groupEntries.map((e) => {
          const keys = parseEntryTransactions(e.transaction);
          const opts = transactionOptions.filter((t) => keys.includes(t.key));
          return opts.map((t) => t.backendLabel || t.shortLabel || t.label).join('/') || e.transaction;
        });
        const combinedTransactionType = Array.from(new Set(transactionTypesPerEntry)).join(', ');

        const totalHoursSum = groupEntries.reduce((sum, e) => {
          if (isFioOrObOnly(e.transaction)) {
            return sum;
          }
          const keys = parseEntryTransactions(e.transaction);
          const hrs = getEntryTotalHours(e);
          if (keys.includes('offset')) {
            return sum + calculateCreditedOffsetHours(hrs);
          }
          return sum + hrs;
        }, 0);

        const allDatesFrom = groupEntries.map((e) => e.dateFrom).filter(Boolean);
        const allDatesTo = groupEntries.map((e) => e.dateTo || e.dateFrom).filter(Boolean);
        const sortedFrom = [...allDatesFrom].sort();
        const sortedTo = [...allDatesTo].sort();

        const firstEntry = groupEntries[0];
        const lastEntry = groupEntries[groupEntries.length - 1];
        const overallDateFrom = sortedFrom[0] || firstEntry.dateFrom;
        const overallDateTo = sortedTo[sortedTo.length - 1] || lastEntry.dateTo || lastEntry.dateFrom || firstEntry.dateFrom;
        const overallTimeFrom = firstEntry.timeFrom;
        const overallTimeTo = lastEntry.timeTo || firstEntry.timeTo;

        const cleanReasonText = (text: string, eventName?: string) => {
          if (!text) return '';
          let cleaned = text.trim();
          const match = cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)\s*.*?\([^)]*hrs?\):\s*([\s\S]*)$/i)
            || cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)\s*.*?:\s+([\s\S]*)$/i)
            || cleaned.match(/^\[Entry\s+\d+\]\s*\([^)]*\)[^:]*:\s*([\s\S]*)$/i);
          if (match) cleaned = match[1].trim();

          const displaced = cleaned.match(
            /^\d{2}(?::\d{2})?\s*(?:AM|PM)?\s*-\s*\d{1,2}:\d{2}\s*(?:AM|PM)?\s*(?:\([\d.]+\s*hrs?\))?:\s*([\s\S]*)$/i
          );
          if (displaced) {
            cleaned = displaced[1].trim();
          }
          cleaned = cleaned
            .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
            .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[Store:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[OffsetSourceId:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[OffsetSourceTxId:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[OffsetSource:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[OffsetSourceReason:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
            .replace(/\[Pre-?Approved(?::\s*[^\]]+)?\]\s*/gi, '')
            .trim();
          if (eventName && eventName.trim()) {
            const escaped = eventName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const repeated = new RegExp(`(?:Event:\\s*)?${escaped}\\s*(?:Event:\\s*)?${escaped}`, 'gi');
            cleaned = cleaned.replace(repeated, `Event: ${eventName.trim()}`).trim();
          }
          return cleaned;
        };

        const getOffsetSourceTags = (entry: EsarfEntry) => {
          const reqId = entry.offsetSourceRequestId?.trim();
          const txId = entry.offsetSourceTransactionId?.trim();
          if (!reqId && !txId) return '';
          const label = entry.offsetSourceLabel?.replace(/[\[\]]/g, '').trim();
          const sourceReason = entry.offsetSourceReason?.replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim();
          return `${reqId ? ` [OffsetSourceId: ${reqId}]` : ''}${txId ? ` [OffsetSourceTxId: ${txId}]` : ''}${label ? ` [OffsetSource: ${label}]` : ''}${sourceReason ? ` [OffsetSourceReason: ${sourceReason}]` : ''}`;
        };

        const getEventTag = (reasonText: string, eventName?: string) => {
          if (!eventName || !eventName.trim()) return '';
          const trimmed = eventName.trim();
          if (reasonText.toLowerCase().includes(trimmed.toLowerCase())) {
            return '';
          }
          return ` [Event: ${trimmed}]`;
        };

        const formatProofTags = (proofInput?: EsarfAttachment[] | EsarfAttachment | null) => {
          if (!proofInput) return '';
          const proofsList = Array.isArray(proofInput) ? proofInput : [proofInput];
          let tags = '';
          for (const proof of proofsList) {
            if (!proof) continue;
            const link = proof.driveWebViewLink || (proof.uri?.startsWith('http') ? proof.uri : '');
            if (!link) continue;
            tags += ` [Proof: ${link}]`;
            const isGallery = proof.source === 'gallery' || (!proof.timestamp && !proof.locationText);
            if (isGallery) {
              tags += ` [ProofSource: gallery]`;
            } else {
              if (proof.timestamp) tags += ` [ProofTime: ${proof.timestamp}]`;
              if (proof.locationText) {
                const cleanLoc = proof.locationText.replace(/[\[\]]/g, '').trim();
                if (cleanLoc) tags += ` [ProofLoc: ${cleanLoc}]`;
              }
              if (proof.photoProofId) tags += ` [ProofId: ${proof.photoProofId}]`;
            }
          }
          return tags;
        };

        let combinedReason: string;
        if (groupEntries.length === 1) {
          const firstEntry = groupEntries[0];
          const keys = parseEntryTransactions(firstEntry.transaction);
          const isOtOrOffset = keys.includes('ot') || keys.includes('offset') || isOvertimeTransaction(firstEntry.transaction) || isOffsetTransaction(firstEntry.transaction);
          const isOffset = keys.includes('offset');
          const hrs = getEntryTotalHours(firstEntry);
          const actualTag = isOffset && hrs >= MIN_OFFSETABLE_HOURS ? ` [Actual: ${hrs.toFixed(2)} hrs]` : '';
          const cleanReason = cleanReasonText(firstEntry.reason, firstEntry.eventName);
          const eventTag = getEventTag(cleanReason, firstEntry.eventName);
          const breakTag = isOtOrOffset && firstEntry.breakFrom && firstEntry.breakTo
            ? ` [Break: ${formatTimeDisplay(firstEntry.breakFrom)} - ${formatTimeDisplay(firstEntry.breakTo)}]`
            : '';
          const proofTag = formatProofTags(getEntryProofs(firstEntry));
          const offsetSourceTag = keys.includes('use_offset') ? getOffsetSourceTags(firstEntry) : '';
          combinedReason = `${cleanReason}${eventTag}${offsetSourceTag}${breakTag}${actualTag}${proofTag}`.trim();
        } else {
          combinedReason = groupEntries
            .map((e, idx) => {
              const keys = parseEntryTransactions(e.transaction);
              const isOtOrOffset = keys.includes('ot') || keys.includes('offset') || isOvertimeTransaction(e.transaction) || isOffsetTransaction(e.transaction);
              const opts = transactionOptions.filter((t) => keys.includes(t.key));
              const transLabel = opts.map((t) => t.backendLabel || t.shortLabel || t.label).join('/') || e.transaction;
              const dateStr = formatEsarfDateRange(e.dateFrom, e.dateTo);
              const timeFromStr = e.timeFrom ? formatTimeDisplay(e.timeFrom) : '';
              const timeToStr = e.timeTo ? formatTimeDisplay(e.timeTo) : '';
              const hrs = getEntryTotalHours(e);
              const isOffset = keys.includes('offset');
              const creditedHrs = isOffset ? calculateCreditedOffsetHours(hrs) : hrs;
              const cleanReason = cleanReasonText(e.reason, e.eventName);
              const eventTag = getEventTag(cleanReason, e.eventName);
              const offsetSourceTag = keys.includes('use_offset') ? getOffsetSourceTags(e) : '';
              const breakTag = isOtOrOffset && e.breakFrom && e.breakTo
                ? ` [Break: ${formatTimeDisplay(e.breakFrom)} - ${formatTimeDisplay(e.breakTo)}]`
                : '';
              const proofTag = formatProofTags(getEntryProofs(e));
              const actualTag = isOffset && hrs >= MIN_OFFSETABLE_HOURS ? ` [Actual: ${hrs.toFixed(2)} hrs]` : '';
              const isFioOrOb = isFioOrObOnly(e.transaction);
              const hrsDisplay = isFioOrOb ? '' : ` (${creditedHrs.toFixed(2)} hrs)`;
              return `[Entry ${idx + 1}] (${transLabel}) ${dateStr} ${timeFromStr}-${timeToStr}${hrsDisplay}: ${cleanReason}${eventTag}${offsetSourceTag}${breakTag}${actualTag}${proofTag}`;
            })
            .join('\n');
        }

        let res: { data: any; error: any } | null = null;
        let lastErr: any = null;

        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            if (attempt > 0) {
              setSubmitStatus(`Connection interrupted. Reconnecting (${attempt}/2)...`);
              await new Promise((r) => setTimeout(r, 1000 * attempt));
            }

            const finalReason = isPreApprovedMode ? `${combinedReason} [PreApproved]`.trim() : combinedReason;
            const finalTransactionType = combinedTransactionType || (isPreApprovedMode ? 'OT' : '');
            const firstEntryHasOtOrOffset = groupEntries[0] && (
              parseEntryTransactions(groupEntries[0].transaction).includes('ot') ||
              parseEntryTransactions(groupEntries[0].transaction).includes('offset') ||
              isOvertimeTransaction(groupEntries[0].transaction) ||
              isOffsetTransaction(groupEntries[0].transaction)
            );

            const dutyEntry = groupEntries.find((e) => Boolean(e.dutyStoreId)) || groupEntries[0];
            const groupDutyStoreId = dutyEntry?.dutyStoreId || null;
            const groupCustomApprovers = groupDutyStoreId
              ? (dutyEntry?.workflowSteps || [])
                .filter((s) => !(isPreApprovedMode && s.step_order > 1) && Boolean(s.approver_employee_id))
                .map((s) => ({
                  step_order: s.step_order,
                  approver_employee_id: s.approver_employee_id!,
                }))
              : [];

            const rpcPayload: Record<string, any> = {
              p_request_type_code: primaryRequestType,
              p_date_from: overallDateFrom,
              p_date_to: overallDateTo,
              p_time_from: overallTimeFrom,
              p_time_to: overallTimeTo,
              p_total_hours: totalHoursSum,
              p_reason: finalReason,
              p_time_schedule: schedule,
              p_day_off: dayOff,
              p_payroll_class: payrollClass,
              p_transaction_type: finalTransactionType,
              p_store_id: groupDutyStoreId,
              p_custom_approvers: groupCustomApprovers.length > 0 ? groupCustomApprovers : null,
              p_is_pre_approved: isPreApprovedMode,
              p_break_from: firstEntryHasOtOrOffset ? groupEntries[0]?.breakFrom || null : null,
              p_break_to: firstEntryHasOtOrOffset ? groupEntries[0]?.breakTo || null : null,
              p_source_offset_request_id: isUseOffset ? (groupEntries[0]?.offsetSourceRequestId || null) : null,
              p_source_offset_transaction_id: isUseOffset ? (groupEntries[0]?.offsetSourceTransactionId || null) : null,
            };

            res = await withTimeout<{ data: any; error: any }>(
              Promise.resolve(supabase.rpc('submit_time_request', rpcPayload)),
              25000,
              'ESARF submission timed out. Please check your network connection and try again.',
            );

            // If extended payload failed due to parameter mismatch, retry with standard 11 parameters
            if (res?.error) {
              const errStr = (res.error.message || '').toLowerCase();
              if (errStr.includes('function') || errStr.includes('schema') || errStr.includes('parameter')) {
                res = await withTimeout<{ data: any; error: any }>(
                  Promise.resolve(
                    supabase.rpc('submit_time_request', {
                      p_request_type_code: primaryRequestType,
                      p_date_from: overallDateFrom,
                      p_date_to: overallDateTo,
                      p_time_from: overallTimeFrom,
                      p_time_to: overallTimeTo,
                      p_total_hours: totalHoursSum,
                      p_reason: finalReason,
                      p_time_schedule: schedule,
                      p_day_off: dayOff,
                      p_payroll_class: payrollClass,
                      p_transaction_type: finalTransactionType,
                    }),
                  ),
                  25000,
                  'ESARF submission timed out. Please check your network connection and try again.',
                );
              }
            }

            if (res?.error) {
              throw new Error(res.error.message);
            }

            lastErr = null;
            break;
          } catch (err: any) {
            lastErr = err;
            const errMsg = (err?.message || String(err)).toLowerCase();
            const isTransient =
              errMsg.includes('network connection was lost') ||
              errMsg.includes('network request failed') ||
              errMsg.includes('fetch failed') ||
              errMsg.includes('timed out') ||
              errMsg.includes('timeout') ||
              errMsg.includes('aborterror') ||
              errMsg.includes('econnreset') ||
              errMsg.includes('socket');
            if (!isTransient || attempt === 2) {
              break;
            }
          }
        }

        if (lastErr) {
          throw lastErr;
        }

        submittedGroupIndices.current.add(g);
      }

      submittedGroupIndices.current.clear();

      const totalUseOffsetHours = useOffsetEntries.reduce((sum, e) => sum + getEntryTotalHours(e), 0);
      const totalEarnOffsetHours = regularEntries
        .filter((e) => parseEntryTransactions(e.transaction).includes('offset'))
        .reduce((sum, e) => sum + calculateCreditedOffsetHours(getEntryTotalHours(e)), 0);

      const offsetNotesList: string[] = [];
      if (totalUseOffsetHours > 0) {
        offsetNotesList.push(`${totalUseOffsetHours.toFixed(1)}h deducted from offset balance`);
      }
      if (totalEarnOffsetHours > 0) {
        offsetNotesList.push(`${totalEarnOffsetHours.toFixed(1)}h offset to be credited upon approval`);
      }
      const offsetDeductedNote = offsetNotesList.length > 0 ? ` (${offsetNotesList.join(', ')})` : '';

      let successTitle = 'ESARF submitted';
      let successMessage = (groupsToSubmit.length > 1
        ? `Submitted ${groupsToSubmit.length} separate ESARF requests (${regularEntries.length} regular entry(ies) and ${useOffsetEntries.length} Use Offset Balance entry(ies)${offsetDeductedNote}).`
        : `Submitted ESARF request with ${entries.length} entry(ies)${offsetDeductedNote}.`);

      if (isPreApprovedMode) {
        successTitle = 'Pre-approved OT Submitted ⏱️';
        successMessage = 'Your Pre-approved OT request has been sent to your approver. Once approved, take a screenshot of it, then apply for OT in Apply ESARF and attach the screenshot.';
      }

      setSubmitStatus(successMessage);
      onToast?.({
        tone: 'success',
        title: successTitle,
        message: isPreApprovedMode
          ? successMessage
          : `${successMessage} Sent for approval.`,
      });
      if (savedDraftId) {
        await deleteEsarfDraft(draftUserKey, savedDraftId).catch(() => { });
      }
      invalidateRequestsCache();
      invalidateBalanceHistoryCache();
      const reqCacheKey = await getMyRequestsCacheKey();
      await removeCacheItem(reqCacheKey).catch(() => { });
      await removeCacheItem('my_requests_v1').catch(() => { });
      await onSubmitted?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to submit ESARF.';
      const isNetError =
        !isAppOnline() ||
        message.toLowerCase().includes('network') ||
        message.toLowerCase().includes('timeout') ||
        message.toLowerCase().includes('timed out') ||
        message.toLowerCase().includes('fetch failed') ||
        message.toLowerCase().includes('connection');

      if (isNetError) {
        console.log('[ApplyEsarf] Network error encountered during submit. Falling back to offline queue...');
        await saveEsarfOffline();
        return;
      }

      setSubmitStatus(message);
      setSubmissionErrorModal(message);
      onToast?.({ tone: 'error', title: 'ESARF failed', message });
    } finally {
      clearTimeout(warningTimer);
      setIsSubmitting(false);
    }
  }

  async function handleSaveAsDraft() {
    if (isSubmitting || isSavingDraft) return;
    setIsSavingDraft(true);
    try {
      const saved = await saveEsarfDraft(draftUserKey, {
        id: savedDraftId || undefined,
        mode,
        schedule,
        dayOff,
        payrollClass,
        isUserCustomSchedule,
        isUserCustomDayOff,
        entries: entries.map((e) => ({
          id: e.id,
          transaction: e.transaction,
          dateFrom: e.dateFrom,
          dateTo: e.dateTo,
          timeFrom: e.timeFrom,
          timeTo: e.timeTo,
          breakFrom: e.breakFrom,
          breakTo: e.breakTo,
          reason: e.reason,
          eventName: e.eventName,
          proof: e.proof,
          proofs: e.proofs,
          workflowSteps: e.workflowSteps,
        })),
      });
      setSavedDraftId(saved.id);
      setSubmitStatus('Saved as draft. Open Requests → Drafts to finish and submit later.');
      platformAlert(
        'Saved as Draft',
        'Your request has been saved as a draft.\n\nWhere to find it:\nGo to the Requests tab → Drafts tab to continue editing, delete, or submit your request later.',
        [
          { text: 'Keep Editing', style: 'cancel' },
          {
            text: 'Go to Drafts',
            onPress: () => {
              if (onDraftSaved) {
                void onDraftSaved();
              } else {
                void onSubmitted?.();
              }
            },
          },
        ],
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save draft.';
      onToast?.({ tone: 'error', title: 'Draft Save Failed', message: msg });
    } finally {
      setIsSavingDraft(false);
    }
  }

  function submit() {
    if (isSubmitting) return;

    const nextErrors = validateForm();
    setValidationErrors(nextErrors);

    // Warning message check: photo proof requirement
    const proofErrorKey = Object.keys(nextErrors).find((k) => k.endsWith('_proof'));
    if (proofErrorKey) {
      const errorMsg = nextErrors[proofErrorKey]!;
      const match = proofErrorKey.match(/^entry_(\d+)_proof$/);
      if (match) {
        scrollToEntryCard(parseInt(match[1], 10));
      }
      platformAlert(
        'Photo Proof Required',
        `${errorMsg}\n\nPlease attach a photo proof before submitting.`,
        [{ text: 'OK' }]
      );
      setSubmitStatus(errorMsg);
      onToast?.({ tone: 'warning', title: 'Photo Proof Required', message: errorMsg });
      return;
    }

    const message = Object.values(nextErrors).find((msg): msg is string => Boolean(msg));
    if (message) {
      setSubmitStatus(message);
      onToast?.({ tone: 'error', title: 'ESARF error', message });
      return;
    }

    const isEdit = Boolean(editingRequest) && !isDraftEditing;
    const isOffline = !isAppOnline();
    const actionText = isOffline ? 'Save Offline' : isEdit ? 'Update' : 'Submit';
    const confirmTitle = isOffline
      ? (isPreApprovedMode ? 'Save Pre-approved Request Offline' : 'Save ESARF Offline')
      : isEdit
        ? (isPreApprovedMode ? 'Confirm Pre-approved Update' : 'Confirm ESARF Update')
        : (isPreApprovedMode ? 'Confirm Pre-approved Submission' : 'Confirm ESARF Submission');
    const hasRegular = entries.some((e) => !parseEntryTransactions(e.transaction).includes('use_offset'));
    const hasUseOffset = entries.some((e) => parseEntryTransactions(e.transaction).includes('use_offset'));
    const isSplit = !isEdit && hasRegular && hasUseOffset;

    const totalUseOffsetHours = entries
      .filter((e) => parseEntryTransactions(e.transaction).includes('use_offset'))
      .reduce((sum, e) => sum + getEntryTotalHours(e), 0);
    const totalEarnOffsetHours = entries
      .filter((e) => parseEntryTransactions(e.transaction).includes('offset'))
      .reduce((sum, e) => sum + calculateCreditedOffsetHours(getEntryTotalHours(e)), 0);

    let offsetNote = '';
    if (hasUseOffset && totalUseOffsetHours > 0) {
      offsetNote += `\n\n• ${totalUseOffsetHours.toFixed(2)} hr(s) will be automatically deducted from your offset balance upon submission. If the request is rejected, the deducted hours will be credited back.`;
    }
    if (totalEarnOffsetHours > 0) {
      offsetNote += `\n\n• ${totalEarnOffsetHours.toFixed(2)} hr(s) will be credited to your offset balance upon approval.`;
    }

    let preApprovedNote = '';
    if (isPreApprovedMode && !isEdit) {
      preApprovedNote =
        '\n\n📌 Important Reminder:\n' +
        '1. Once approved by your approver, take a screenshot of your Pre-approved OT request.\n' +
        '2. Go to Apply ESARF, apply for Overtime (OT), and attach the screenshot of your approved Pre-approved OT request.';
    }

    let offlineNote = '';
    if (isOffline) {
      offlineNote = '\n\n📱 Offline Mode Active: You have no internet connection. This ESARF request and attached photo proofs will be saved locally on your device and will sync automatically to the database once connected.';
    }

    const confirmMsg = (isEdit
      ? `Are you sure you want to update this ${isPreApprovedMode ? 'pre-approved OT' : 'ESARF'} request?${offsetNote}`
      : isSplit
        ? `Your request contains both regular ESARF entries and Use Offset Balance. These will be automatically split and submitted as 2 separate requests for approval.${offsetNote}${preApprovedNote}`
        : `Are you sure you want to submit this ${isPreApprovedMode ? 'pre-approved OT' : 'ESARF'} request with ${entries.length} entry(ies)?${offsetNote}${preApprovedNote}`) + offlineNote;

    platformAlert(confirmTitle, confirmMsg, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: actionText,
        onPress: () => {
          executeSubmit();
        },
      },
    ]);
  }

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <TopBar
        name={name}
        username={username}
        photoUrl={photoUrl}
        notificationCount={notificationCount}
        onBackHome={() => confirmDiscard(onBack)}
        backTitle={
          editingRequest
            ? (isDraftEditing ? 'Edit ESARF Draft' : isPreApprovedMode ? 'Edit Pre-approved OT' : 'Edit ESARF Request')
            : (isPreApprovedMode ? 'Apply Pre-approved OT' : 'Apply ESARF')
        }
        backAccessory="info"
        onBackAccessory={() => setShowSubmissionNotes(true)}
        onMessages={onAssistant ? () => confirmDiscard(onAssistant) : undefined}
        onNotifications={onNotifications ? () => confirmDiscard(onNotifications) : undefined}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
        style={styles.keyboardAvoider}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[
            styles.scroll,
            {
              paddingBottom:
                Platform.OS === 'android'
                  ? (keyboardHeight > 0 ? keyboardHeight + 140 : getSafeBottomInset(insets.bottom, 24) + 32)
                  : (keyboardHeight > 0 ? 100 : Math.max(insets.bottom, 24) + 16),
            },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={isPullRefreshing}
                onRefresh={handlePullRefresh}
                colors={[colors.brand.gold, colors.primary]}
                tintColor={colors.brand.gold}
                progressBackgroundColor="#ffffff"
              />
            ) : undefined
          }
        >
          {Platform.OS === 'android' && !isOnline && (
            <View style={styles.offlineScreenBanner}>
              <WifiOff size={16} color="#b91c1c" strokeWidth={2.4} />
              <View style={{ flex: 1 }}>
                <Text style={styles.offlineScreenBannerTitle}>Offline Mode Active</Text>
                <Text style={styles.offlineScreenBannerSub}>
                  No internet connection detected. You can still apply for ESARF and capture photo proofs. Everything is saved safely on this device and will automatically sync once connected.
                </Text>
              </View>
            </View>
          )}

          <View
            style={[
              styles.scheduleCard,
              hasSectionError(validationErrors, 'request') ? styles.scheduleCardInvalid : null,
            ]}
            onLayout={(event) => {
              sectionY.current.request = event.nativeEvent.layout.y;
            }}
          >
            <View style={styles.scheduleCardHeader}>
              <CalendarDays size={20} color={colors.primary} strokeWidth={2.2} />
              <Text style={styles.scheduleCardTitle}>Schedule and Payroll</Text>
            </View>

            <View style={styles.scheduleFieldGroup}>
              <Text style={styles.scheduleFieldLabel}>Time Schedule</Text>
              <View
                style={[
                  styles.scheduleInputBox,
                  validationErrors.schedule ? styles.inputError : null,
                ]}
              >
                <Pressable
                  style={styles.scheduleInputTouchable}
                  onPress={() => setActiveSelect('schedule')}
                >
                  <Text
                    style={[
                      styles.scheduleInputText,
                      !schedule || schedule === NO_SCHEDULE_LABEL ? styles.placeholderText : null,
                    ]}
                    numberOfLines={1}
                  >
                    {schedule || 'Select time schedule'}
                  </Text>
                </Pressable>
                <View style={styles.scheduleActionIcons}>
                  <Pressable
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    style={styles.scheduleIconButton}
                    onPress={openCustomScheduleModal}
                    accessibilityLabel="Set custom base schedule"
                  >
                    <Clock3 size={18} color={colors.primary} strokeWidth={2.2} />
                  </Pressable>
                </View>
              </View>
              {validationErrors.schedule ? (
                <Text style={styles.fieldError}>{validationErrors.schedule}</Text>
              ) : null}
            </View>

            <View style={styles.scheduleTwoColumnRow}>
              <View style={styles.scheduleColumnField}>
                <Text style={styles.scheduleFieldLabel}>Day-off</Text>
                <Pressable
                  style={[
                    styles.scheduleInputBox,
                    validationErrors.dayOff ? styles.inputError : null,
                  ]}
                  onPress={() => setActiveSelect('day_off')}
                  accessibilityRole="button"
                  accessibilityLabel={`Day-off: ${dayOff || 'Select day off'}`}
                >
                  <Text
                    style={[
                      styles.scheduleInputText,
                      !dayOff || dayOff === NO_DAY_OFF_LABEL ? styles.placeholderText : null,
                    ]}
                    numberOfLines={1}
                  >
                    {dayOff || 'Select day off'}
                  </Text>
                  <View style={styles.scheduleIconButton}>
                    <Repeat size={18} color="#64748b" strokeWidth={2} />
                  </View>
                </Pressable>
                {validationErrors.dayOff ? (
                  <Text style={styles.fieldError}>{validationErrors.dayOff}</Text>
                ) : null}
              </View>

              <View style={styles.scheduleColumnField}>
                <Text style={styles.scheduleFieldLabel}>Payroll Class</Text>
                <View
                  style={[
                    styles.scheduleInputBox,
                    validationErrors.payrollClass ? styles.inputError : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.scheduleInputText,
                      !payrollClass || payrollClass === 'Select payroll class'
                        ? styles.placeholderText
                        : null,
                    ]}
                    numberOfLines={1}
                  >
                    {payrollClass || 'Select payroll class'}
                  </Text>
                </View>
                {validationErrors.payrollClass ? (
                  <Text style={styles.fieldError}>{validationErrors.payrollClass}</Text>
                ) : null}
              </View>
            </View>
          </View>

          <View
            style={styles.entriesSectionContainer}
            onLayout={(event) => {
              entriesSectionY.current = event.nativeEvent.layout.y;
              sectionY.current.transactions = event.nativeEvent.layout.y;
              sectionY.current.datetime = event.nativeEvent.layout.y;
            }}
          >
            <View style={styles.entriesSectionHeader}>
              <Text style={styles.entriesSectionTitle}>
                {isPreApprovedMode ? 'Pre-approved OT Request/s' : 'ESARF Request/s'}
              </Text>
            </View>

            {operationsScopeLabel ? (
              <View style={styles.operationsScope}>
                <Text style={styles.operationsScopeText} numberOfLines={1}>
                  {operationsScopeLabel}
                </Text>
              </View>
            ) : null}

            {isPreApprovedMode ? (
              <View style={styles.preApprovedGuideCard}>
                <View style={styles.preApprovedGuideHeader}>
                  <Info size={16} color="#1d4ed8" strokeWidth={2.4} />
                  <Text style={styles.preApprovedGuideTitle}>Pre-approved OT Instructions</Text>
                </View>
                <View style={styles.preApprovedGuideSteps}>
                  <View style={styles.preApprovedGuideStepItem}>
                    <View style={styles.preApprovedGuideStepBadge}>
                      <Text style={styles.preApprovedGuideStepBadgeText}>1</Text>
                    </View>
                    <Text style={styles.preApprovedGuideStepText}>
                      <Text style={styles.preApprovedGuideStepBold}>Submit for Pre-Approval:</Text> Submit your Pre-approved OT request ahead of time—or for previous dates you missed—for your approver&apos;s approval.
                    </Text>
                  </View>
                  <View style={styles.preApprovedGuideStepItem}>
                    <View style={styles.preApprovedGuideStepBadge}>
                      <Text style={styles.preApprovedGuideStepBadgeText}>2</Text>
                    </View>
                    <Text style={styles.preApprovedGuideStepText}>
                      <Text style={styles.preApprovedGuideStepBold}>Screenshot Once Approved:</Text> Once approved by your approver, take a screenshot of your Pre-approved OT request.
                    </Text>
                  </View>
                  <View style={styles.preApprovedGuideStepItem}>
                    <View style={styles.preApprovedGuideStepBadge}>
                      <Text style={styles.preApprovedGuideStepBadgeText}>3</Text>
                    </View>
                    <Text style={styles.preApprovedGuideStepText}>
                      <Text style={styles.preApprovedGuideStepBold}>Apply for OT in Apply ESARF:</Text> Go to <Text style={styles.preApprovedGuideStepBold}>Apply ESARF</Text>, apply for <Text style={styles.preApprovedGuideStepBold}>Overtime (OT)</Text>, and attach the screenshot of your Pre-approved OT request.
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}

            {requestInfoNotice ? (
              <View
                style={[
                  styles.scheduleNotice,
                  scheduleContextError || payrollContextError ? styles.scheduleNoticeError : null,
                ]}
              >
                <Text
                  style={[
                    styles.scheduleNoticeText,
                    scheduleContextError || payrollContextError ? styles.scheduleNoticeTextError : null,
                  ]}
                >
                  {requestInfoNotice}
                </Text>
              </View>
            ) : null}

            {entries.map((entry, index) => {
              const actualIndex = index;
              const badgeNumber = actualIndex + 1;
              const entryTransKeys = parseEntryTransactions(entry.transaction);
              const isUseOffset = entryTransKeys.includes('use_offset');
              const isOffsetEarn = entryTransKeys.includes('offset');
              const hasOtOrOffsetTransaction =
                entryTransKeys.includes('ot') ||
                entryTransKeys.includes('offset') ||
                isOvertimeTransaction(entry.transaction) ||
                isOffsetTransaction(entry.transaction);
              const selectedOptions = transactionOptions.filter((t) => entryTransKeys.includes(t.key));
              const transactionLabelText = selectedOptions.length
                ? selectedOptions.map((t) => t.shortLabel || t.label).join(', ')
                : 'Select transaction';
              const dateDisplayText = isUseOffset && entry.dateFrom
                ? formatEsarfDateRange(entry.dateFrom, entry.dateFrom)
                : formatEsarfDateRange(entry.dateFrom, entry.dateTo);
              const hours = getEntryTotalHours(entry);
              const entryOtHours = getEntryOffsetOvertimeHours(entry);
              const creditedOffsetHours = calculateCreditedOffsetHours(entryOtHours);
              const offsetInfo = useOffsetBreakdowns[actualIndex];
              const hideTotalHours = isFioOrObOnly(entry.transaction);

              return (
                <View
                  key={entry.id}
                  style={styles.entryCard}
                  onLayout={(event) => {
                    const y = event.nativeEvent.layout.y;
                    entryCardLayouts.current[actualIndex] = y;
                    if (pendingScrollToIndex.current === actualIndex) {
                      pendingScrollToIndex.current = null;
                      const secY = entriesSectionY.current || sectionY.current.transactions || 0;
                      scrollRef.current?.scrollTo({
                        y: Math.max(0, secY + y - 16),
                        animated: true,
                      });
                    }
                  }}
                >
                  <View style={styles.entryCardHeader}>
                    <View style={styles.entryBadge}>
                      <Text style={styles.entryBadgeText}>{badgeNumber}</Text>
                    </View>
                    <Text style={styles.entryCardTitle}>
                      {isPreApprovedMode ? 'Pre-approved OT Information' : 'ESARF Request Information'}
                    </Text>
                    {entries.length > 1 ? (
                      <Pressable
                        style={styles.deleteEntryButton}
                        onPress={() => removeEntry(actualIndex)}
                        hitSlop={6}
                      >
                        <Trash2 size={16} color="#ef4444" strokeWidth={2.2} />
                      </Pressable>
                    ) : null}
                  </View>

                  {/* Event or Activity Linker OR Approved Offset Request Selector (Apply ESARF only) */}
                  {!isPreApprovedMode ? (
                    isUseOffset ? (
                      <View style={styles.eventRowWrap}>
                        {getEntryOffsetSourceKey(entry) && entry.offsetSourceLabel ? (
                          <View style={styles.selectedOffsetCard}>
                            <View style={styles.selectedOffsetIconWrap}>
                              <CheckCircle2 size={16} color="#047857" strokeWidth={2.4} />
                            </View>
                            <View style={styles.selectedEventDetails}>
                              <Text style={styles.selectedOffsetTag}>SELECTED APPROVED OFFSET REQUEST</Text>
                              <Text style={styles.selectedEventTitle} numberOfLines={1}>
                                {entry.offsetSourceLabel}
                              </Text>
                              {entry.offsetSourceReason ? (
                                <Text style={styles.selectedOffsetSub} numberOfLines={2}>
                                  Reason: “{entry.offsetSourceReason}”
                                </Text>
                              ) : null}
                              <Text style={styles.selectedOffsetSub}>
                                {(() => {
                                  const src = approvedOffsetCreditByKey.get(getEntryOffsetSourceKey(entry));
                                  const avail = offsetInfo?.priorBalance ?? src?.remainingAmount ?? src?.amount ?? 0;
                                  return `${avail.toFixed(1)}h available on this request • Tap X to change`;
                                })()}
                              </Text>
                            </View>
                            <Pressable
                              style={styles.selectedOffsetClearBtn}
                              onPress={() => handleClearOffsetRequest(actualIndex)}
                              hitSlop={8}
                            >
                              <X size={16} color="#047857" strokeWidth={2.4} />
                            </Pressable>
                          </View>
                        ) : (
                          <Pressable
                            style={[
                              styles.selectEventTriggerBtn,
                              validationErrors[`entry_${actualIndex}_offsetSource`] ? styles.inputError : null,
                            ]}
                            onPress={() => {
                              setOffsetSearchQuery('');
                              setActiveOffsetModalIndex(actualIndex);
                              setLoadingOffsetRequests(true);
                              fetchOffsetHistory(undefined, employeeId || undefined, true)
                                .then((items) => {
                                  if (items) setAvailableOffsetRequests(items);
                                })
                                .catch(() => { })
                                .finally(() => setLoadingOffsetRequests(false));
                            }}
                          >
                            <View style={styles.selectEventTriggerLeft}>
                              <Clock3 size={16} color="#047857" strokeWidth={2.2} />
                              <Text style={[styles.selectEventTriggerText, styles.selectOffsetTriggerText]}>
                                Select Approved Offset Request <Text style={styles.offsetRequiredTag}>(Required)</Text>
                              </Text>
                            </View>
                            <ChevronDown size={15} color="#94a3b8" strokeWidth={2.2} />
                          </Pressable>
                        )}
                        {validationErrors[`entry_${actualIndex}_offsetSource`] ? (
                          <Text style={styles.fieldError}>
                            {validationErrors[`entry_${actualIndex}_offsetSource`]}
                          </Text>
                        ) : null}
                      </View>
                    ) : (
                      <View style={styles.eventRowWrap}>
                        {entry.eventName ? (
                          <View style={styles.selectedEventCard}>
                            <View style={styles.selectedEventIconWrap}>
                              <Sparkles size={16} color="#d97706" strokeWidth={2.4} />
                            </View>
                            <View style={styles.selectedEventDetails}>
                              <Text style={styles.selectedEventTag}>LINKED EVENT / ACTIVITY</Text>
                              <Text style={styles.selectedEventTitle} numberOfLines={1}>
                                {entry.eventName}
                              </Text>
                              <Text style={styles.selectedEventSub}>
                                Auto-populated date & time • Still editable
                              </Text>
                            </View>
                            <Pressable
                              style={styles.selectedEventClearBtn}
                              onPress={() => handleClearEvent(actualIndex)}
                              hitSlop={8}
                            >
                              <X size={16} color="#64748b" strokeWidth={2.4} />
                            </Pressable>
                          </View>
                        ) : (
                          <Pressable
                            style={styles.selectEventTriggerBtn}
                            onPress={() => {
                              setEventSearchQuery('');
                              setActiveEventModalIndex(actualIndex);
                              if (availableEvents.length === 0) {
                                loadCachedEventsActivities()
                                  .then((cached) => {
                                    if (cached.length > 0) setAvailableEvents(cached);
                                  })
                                  .catch(() => { });
                              }
                            }}
                          >
                            <View style={styles.selectEventTriggerLeft}>
                              <CalendarDays size={16} color={colors.primary} strokeWidth={2.2} />
                              <Text style={styles.selectEventTriggerText}>
                                Select Event or Activity <Text style={styles.selectEventTriggerOptional}>(Optional)</Text>
                              </Text>
                            </View>
                            <ChevronDown size={15} color="#94a3b8" strokeWidth={2.2} />
                          </Pressable>
                        )}
                      </View>
                    )
                  ) : null}

                  {/* Row 1: Transaction Type & Date From-To */}
                  <View style={styles.underlineRow}>
                    <View style={styles.underlineField}>
                      <Pressable
                        style={[
                          styles.underlineBox,
                          validationErrors[`entry_${actualIndex}_transaction`] ? styles.inputError : null,
                        ]}
                        onPress={() => setActiveTransactionSelectIndex(actualIndex)}
                      >
                        <Text
                          style={[
                            styles.underlineText,
                            !selectedOptions.length ? styles.underlineTextPlaceholder : null,
                          ]}
                          numberOfLines={1}
                        >
                          {transactionLabelText}
                        </Text>
                        <ChevronDown size={16} color="#64748b" strokeWidth={2.4} />
                      </Pressable>
                      <Text style={styles.underlineLabel}>Transaction Type</Text>
                      {validationErrors[`entry_${actualIndex}_transaction`] ? (
                        <Text style={styles.fieldError}>{validationErrors[`entry_${actualIndex}_transaction`]}</Text>
                      ) : null}
                    </View>

                    <View style={styles.underlineField}>
                      <Pressable
                        style={[
                          styles.underlineBox,
                          validationErrors[`entry_${actualIndex}_dateFrom`] ||
                            validationErrors[`entry_${actualIndex}_dateTo`]
                            ? styles.inputError
                            : null,
                        ]}
                        onPress={() => setActiveDateChoiceIndex(actualIndex)}
                      >
                        <Text
                          style={[
                            styles.underlineText,
                            !entry.dateFrom ? styles.underlineTextPlaceholder : null,
                          ]}
                          numberOfLines={1}
                        >
                          {dateDisplayText}
                        </Text>
                        <CalendarDays size={16} color="#64748b" strokeWidth={2} />
                      </Pressable>
                      <Text style={styles.underlineLabel}>Date From-To</Text>
                      {validationErrors[`entry_${actualIndex}_dateFrom`] ||
                        validationErrors[`entry_${actualIndex}_dateTo`] ? (
                        <Text style={styles.fieldError}>
                          {validationErrors[`entry_${actualIndex}_dateFrom`] ||
                            validationErrors[`entry_${actualIndex}_dateTo`]}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {/* Row 2: Total No of Hours / Offset Balance, Time From, Time To */}
                  <View style={styles.underlineRow}>
                    {!hideTotalHours ? (
                      <View style={styles.underlineField}>
                        <View
                          style={[
                            styles.underlineBox,
                            (isUseOffset && ((offsetBalance ?? 0) <= 0 || offsetInfo?.isExceeded || offsetInfo?.hasZeroBalance || (entry.timeFrom && entry.timeTo && !isValidUseOffsetHours(hours)))) ||
                              (isOffsetEarn && entry.timeFrom && entry.timeTo && hours < MIN_OFFSETABLE_HOURS)
                              ? styles.inputError
                              : null,
                          ]}
                        >
                          <Text
                            style={[
                              styles.underlineText,
                              (isUseOffset && ((offsetBalance ?? 0) <= 0 || offsetInfo?.isExceeded || offsetInfo?.hasZeroBalance || (entry.timeFrom && entry.timeTo && !isValidUseOffsetHours(hours)))) ||
                                (isOffsetEarn && entry.timeFrom && entry.timeTo && hours < MIN_OFFSETABLE_HOURS)
                                ? { color: '#dc2626', fontWeight: '800' }
                                : null,
                            ]}
                          >
                            {isUseOffset
                              ? (offsetInfo?.priorBalance ?? (offsetBalance ?? 0)).toFixed(2)
                              : isOffsetEarn && entry.timeFrom && entry.timeTo && hours >= MIN_OFFSETABLE_HOURS
                                ? calculateCreditedOffsetHours(hours).toFixed(2)
                                : (hours ?? 0).toFixed(2)}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.underlineLabel,
                            (isUseOffset && ((offsetBalance ?? 0) <= 0 || offsetInfo?.isExceeded || offsetInfo?.hasZeroBalance || (entry.timeFrom && entry.timeTo && !isValidUseOffsetHours(hours)))) ||
                              (isOffsetEarn && entry.timeFrom && entry.timeTo && hours < MIN_OFFSETABLE_HOURS)
                              ? { color: '#dc2626' }
                              : null,
                          ]}
                        >
                          {isUseOffset
                            ? 'Offset Balance'
                            : isOffsetEarn && entry.timeFrom && entry.timeTo && hours >= MIN_OFFSETABLE_HOURS
                              ? 'Credited Hours'
                              : 'Total No of Hours'}
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.underlineField}>
                      <Pressable
                        style={[
                          styles.underlineBox,
                          validationErrors[`entry_${actualIndex}_timeFrom`] ||
                            (isUseOffset && (offsetInfo?.isExceeded || offsetInfo?.hasZeroBalance))
                            ? styles.inputError
                            : null,
                        ]}
                        onPress={() => setActiveScrollableTimePicker({ index: actualIndex, field: 'time_from' })}
                      >
                        <Text
                          style={[
                            styles.underlineText,
                            !entry.timeFrom ? styles.underlineTextPlaceholder : null,
                          ]}
                          numberOfLines={1}
                        >
                          {entry.timeFrom ? formatTimeDisplay(entry.timeFrom) : '--:-- --'}
                        </Text>
                        <Clock3 size={16} color="#64748b" strokeWidth={2} />
                      </Pressable>
                      <Text style={styles.underlineLabel}>Time From</Text>
                      {validationErrors[`entry_${actualIndex}_timeFrom`] ? (
                        <Text style={styles.fieldError}>{validationErrors[`entry_${actualIndex}_timeFrom`]}</Text>
                      ) : null}
                    </View>

                    <View style={styles.underlineField}>
                      <Pressable
                        style={[
                          styles.underlineBox,
                          validationErrors[`entry_${actualIndex}_timeTo`] ||
                            (isUseOffset && (offsetInfo?.isExceeded || offsetInfo?.hasZeroBalance))
                            ? styles.inputError
                            : null,
                        ]}
                        onPress={() => setActiveScrollableTimePicker({ index: actualIndex, field: 'time_to' })}
                      >
                        <Text
                          style={[
                            styles.underlineText,
                            !entry.timeTo ? styles.underlineTextPlaceholder : null,
                          ]}
                          numberOfLines={1}
                        >
                          {entry.timeTo ? formatTimeDisplay(entry.timeTo) : '--:-- --'}
                        </Text>
                        <Clock3 size={16} color="#64748b" strokeWidth={2} />
                      </Pressable>
                      <Text style={styles.underlineLabel}>Time To</Text>
                      {validationErrors[`entry_${actualIndex}_timeTo`] ? (
                        <Text style={styles.fieldError}>{validationErrors[`entry_${actualIndex}_timeTo`]}</Text>
                      ) : null}
                    </View>
                  </View>

                  {/* Quick presets for Use Offset: Half Day (4 hrs) / Whole Day (8 hrs) */}
                  {isUseOffset ? (
                    <View style={styles.useOffsetPresetRow}>
                      <Pressable
                        style={[
                          styles.useOffsetPresetBtn,
                          hours === 4 ? styles.useOffsetPresetBtnActive : null,
                        ]}
                        onPress={() => {
                          updateEntry(actualIndex, {
                            timeFrom: '09:00 AM',
                            timeTo: '02:00 PM',
                          });
                          setValidationErrors((current) => ({
                            ...current,
                            [`entry_${actualIndex}_timeFrom`]: undefined,
                            [`entry_${actualIndex}_timeTo`]: undefined,
                            [`entry_${actualIndex}_offsetHours`]: undefined,
                            [`entry_${actualIndex}_offsetBalance`]: undefined,
                          }));
                        }}
                      >
                        <Text
                          style={[
                            styles.useOffsetPresetBtnText,
                            hours === 4 ? styles.useOffsetPresetBtnTextActive : null,
                          ]}
                        >
                          Half Day (4 hrs)
                        </Text>
                      </Pressable>
                      <Pressable
                        style={[
                          styles.useOffsetPresetBtn,
                          hours === 8 ? styles.useOffsetPresetBtnActive : null,
                        ]}
                        onPress={() => {
                          updateEntry(actualIndex, {
                            timeFrom: '09:00 AM',
                            timeTo: '06:00 PM',
                          });
                          setValidationErrors((current) => ({
                            ...current,
                            [`entry_${actualIndex}_timeFrom`]: undefined,
                            [`entry_${actualIndex}_timeTo`]: undefined,
                            [`entry_${actualIndex}_offsetHours`]: undefined,
                            [`entry_${actualIndex}_offsetBalance`]: undefined,
                          }));
                        }}
                      >
                        <Text
                          style={[
                            styles.useOffsetPresetBtnText,
                            hours === 8 ? styles.useOffsetPresetBtnTextActive : null,
                          ]}
                        >
                          Whole Day (8 hrs)
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {/* Inline Offset Feedback: Use Offset, Offset Earn Warning (<4 hrs), Offset Encouragement (>=4 hrs) */}
                  {isUseOffset ? (
                    <View style={styles.offsetFeedbackWrap}>
                      {!getEntryOffsetSourceKey(entry) ? (
                        <View style={styles.offsetInfoBadge}>
                          <Info size={13} color="#0369a1" strokeWidth={2.4} />
                          <Text style={styles.offsetInfoBadgeText}>
                            Select an approved offset request above so approvers can see your offset credit basis.
                          </Text>
                        </View>
                      ) : (offsetBalance ?? 0) <= 0 && approvedOffsetCredits.length === 0 ? (
                        <View style={styles.offsetWarningBadge}>
                          <AlertTriangle size={13} color="#ef4444" strokeWidth={2.4} />
                          <Text style={styles.offsetWarningBadgeText}>
                            No offset balance available (0.00 hrs).
                          </Text>
                        </View>
                      ) : offsetInfo?.hasZeroBalance ? (
                        <View style={styles.offsetWarningBadge}>
                          <AlertTriangle size={13} color="#ef4444" strokeWidth={2.4} />
                          <Text style={styles.offsetWarningBadgeText}>
                            No remaining credit on the selected offset request (already used or allocated).
                          </Text>
                        </View>
                      ) : entry.timeFrom && entry.timeTo && hours < 4 ? (
                        <View style={styles.offsetWarningCard}>
                          <View style={styles.offsetWarningCardHeader}>
                            <AlertTriangle size={14} color="#dc2626" strokeWidth={2.4} />
                            <Text style={styles.offsetWarningCardTitle}>Minimum Use Offset Balance Not Met</Text>
                          </View>
                          <Text style={styles.offsetWarningCardText}>
                            The minimum Use Offset Balance duration is 4.00 hrs (half day). This request currently has {hours.toFixed(2)} hrs.
                          </Text>
                        </View>
                      ) : entry.timeFrom && entry.timeTo && hours > 8 ? (
                        <View style={styles.offsetWarningCard}>
                          <View style={styles.offsetWarningCardHeader}>
                            <AlertTriangle size={14} color="#dc2626" strokeWidth={2.4} />
                            <Text style={styles.offsetWarningCardTitle}>Exceeds Total Working Hours</Text>
                          </View>
                          <Text style={styles.offsetWarningCardText}>
                            Use Offset Balance duration cannot exceed 8.00 hrs (whole day / total working hours). This request currently has {hours.toFixed(2)} hrs.
                          </Text>
                        </View>
                      ) : entry.timeFrom && entry.timeTo && !isValidUseOffsetHours(hours) ? (
                        <View style={styles.offsetWarningCard}>
                          <View style={styles.offsetWarningCardHeader}>
                            <AlertTriangle size={14} color="#dc2626" strokeWidth={2.4} />
                            <Text style={styles.offsetWarningCardTitle}>Invalid Use Offset Balance Duration</Text>
                          </View>
                          <Text style={styles.offsetWarningCardText}>
                            Use Offset Balance must be set to 4.00 hrs (half day) or 8.00 hrs (whole day). This request currently has {hours.toFixed(2)} hrs.
                          </Text>
                        </View>
                      ) : entry.timeFrom && entry.timeTo && offsetInfo?.isExceeded ? (
                        <View style={styles.offsetWarningBadge}>
                          <AlertTriangle size={13} color="#ef4444" strokeWidth={2.4} />
                          <Text style={styles.offsetWarningBadgeText}>
                            Selected duration ({hours.toFixed(2)} hrs) exceeds remaining credit on selected offset request by {(hours - (offsetInfo?.priorBalance ?? 0)).toFixed(2)} hrs ({(offsetInfo?.priorBalance ?? 0).toFixed(2)} hrs remaining).
                          </Text>
                        </View>
                      ) : entry.timeFrom && entry.timeTo && isValidUseOffsetHours(hours) ? (
                        <View style={styles.offsetSuccessBadge}>
                          <Check size={13} color="#16a34a" strokeWidth={2.4} />
                          <Text style={styles.offsetSuccessBadgeText}>
                            Using {hours.toFixed(2)} hrs ({hours === 4 ? 'Half Day' : 'Whole Day'}) • {(offsetInfo?.balanceRemaining ?? 0).toFixed(2)} hrs remaining on this request
                          </Text>
                        </View>
                      ) : null}
                      {validationErrors[`entry_${actualIndex}_offsetHours`] ? (
                        <Text style={styles.fieldError}>
                          {validationErrors[`entry_${actualIndex}_offsetHours`]}
                        </Text>
                      ) : null}
                      {validationErrors[`entry_${actualIndex}_offsetBalance`] ? (
                        <Text style={styles.fieldError}>
                          {validationErrors[`entry_${actualIndex}_offsetBalance`]}
                        </Text>
                      ) : null}
                    </View>
                  ) : isOffsetEarn ? (
                    <View style={styles.offsetFeedbackWrap}>
                      {entry.timeFrom && entry.timeTo && hours < MIN_OFFSETABLE_HOURS ? (
                        <View style={styles.offsetWarningCard}>
                          <View style={styles.offsetWarningCardHeader}>
                            <AlertTriangle size={14} color="#dc2626" strokeWidth={2.4} />
                            <Text style={styles.offsetWarningCardTitle}>Minimum OT for Offset Hours Not Met</Text>
                          </View>
                          <Text style={styles.offsetWarningCardText}>
                            The minimum OT for Offset hours for a regular employee is {MIN_OFFSETABLE_HOURS.toFixed(2)} hours (half day). This request currently has {hours.toFixed(2)} hrs.
                          </Text>
                          {!entryTransKeys.includes('ot') && isOtAllowed(payrollClass) ? (
                            <Pressable
                              style={styles.offsetQuickSwitchBtn}
                              onPress={() => {
                                const proofAllowed = isProofAllowedForTransactions('ot');
                                updateEntry(actualIndex, {
                                  transaction: 'ot',
                                  ...(!proofAllowed ? { proof: null } : {}),
                                });
                                setValidationErrors((current) => ({
                                  ...current,
                                  [`entry_${actualIndex}_transaction`]: undefined,
                                  [`entry_${actualIndex}_offsetHours`]: undefined,
                                  ...(!isProofRequiredForTransactions('ot')
                                    ? { [`entry_${actualIndex}_proof`]: undefined }
                                    : {}),
                                }));
                              }}
                            >
                              <Text style={styles.offsetQuickSwitchBtnText}>Switch to Overtime (OT) instead</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : entry.timeFrom && entry.timeTo && hours >= MIN_OFFSETABLE_HOURS ? (
                        <View style={styles.offsetSuccessBadge}>
                          <Check size={13} color="#16a34a" strokeWidth={2.4} />
                          <Text style={styles.offsetSuccessBadgeText}>
                            {hours < WHOLE_DAY_OFFSET_HOURS
                              ? `4.00 hrs will be credited (Half Day) • Overtime: ${hours.toFixed(2)} hrs${hours > MIN_OFFSETABLE_HOURS ? ' (excess beyond 4 hrs is not credited)' : ''}`
                              : `8.00 hrs will be credited (Whole Day) • Overtime: ${hours.toFixed(2)} hrs${hours > WHOLE_DAY_OFFSET_HOURS ? ' (capped at 8 hrs max)' : ''}`}
                          </Text>
                        </View>
                      ) : null}
                      {validationErrors[`entry_${actualIndex}_offsetHours`] ? (
                        <Text style={styles.fieldError}>
                          {validationErrors[`entry_${actualIndex}_offsetHours`]}
                        </Text>
                      ) : null}
                    </View>
                  ) : !isPreApprovedMode && !hideTotalHours && entry.timeFrom && entry.timeTo && entryOtHours >= MIN_OFFSETABLE_HOURS && !entryTransKeys.includes('offset') && !entryTransKeys.includes('use_offset') && !entryTransKeys.includes('ut') && isOffsetAllowed(payrollClass) ? (
                    <View style={styles.offsetFeedbackWrap}>
                      <View style={styles.offsetEncouragementCard}>
                        <View style={styles.offsetEncouragementCardHeader}>
                          <Check size={14} color="#15803d" strokeWidth={2.4} />
                          <Text style={styles.offsetEncouragementCardTitle}>
                            Eligible for Offset
                          </Text>
                        </View>
                        <Text style={styles.offsetEncouragementCardText}>
                          You have {entryOtHours.toFixed(2)} overtime hours. {creditedOffsetHours.toFixed(2)} hrs ({creditedOffsetHours >= WHOLE_DAY_OFFSET_HOURS ? 'whole day' : 'half day'}) will be credited if you select Offset in Transaction Type.
                        </Text>
                        <Pressable
                          style={styles.offsetAddBtn}
                          onPress={() => {
                            const newKeys = Array.from(new Set([...entryTransKeys.filter((k) => k !== 'ot'), 'offset'])).join(',');
                            const proofAllowed = isProofAllowedForTransactions(newKeys);
                            updateEntry(actualIndex, {
                              transaction: newKeys,
                              ...(!proofAllowed ? { proof: null } : {}),
                            });
                            setValidationErrors((current) => ({
                              ...current,
                              [`entry_${actualIndex}_transaction`]: undefined,
                              [`entry_${actualIndex}_offsetHours`]: undefined,
                              ...(!isProofRequiredForTransactions(newKeys)
                                ? { [`entry_${actualIndex}_proof`]: undefined }
                                : {}),
                            }));
                          }}
                        >
                          <Plus size={13} color="#ffffff" strokeWidth={3} />
                          <Text style={styles.offsetAddBtnText}>Select Offset</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {/* Break Time (Optional, Apply ESARF only) - Show "Add Break Time" button before revealing the Break Time card */}
                  {!isPreApprovedMode && hasOtOrOffsetTransaction ? (
                    entry.showBreakTime || entry.breakFrom || entry.breakTo ? (
                      <View style={styles.breakTimeCard}>
                        <View style={styles.breakTimeCardHeader}>
                          <View style={styles.breakTimeCardTitleRow}>
                            <Coffee size={15} color="#1e293b" strokeWidth={2.4} />
                            <Text style={styles.breakTimeCardTitle}>Break Time</Text>
                            <View style={styles.breakTimeOptionalBadge}>
                              <Text style={styles.breakTimeOptionalBadgeText}>Optional</Text>
                            </View>
                          </View>
                          <Pressable
                            style={styles.breakTimeClearBtn}
                            onPress={() => {
                              updateEntry(actualIndex, { breakFrom: '', breakTo: '', showBreakTime: false });
                            }}
                            hitSlop={6}
                          >
                            <X size={12} color="#64748b" strokeWidth={2.4} />
                            <Text style={styles.breakTimeClearBtnText}>
                              {entry.breakFrom || entry.breakTo ? 'Clear' : 'Remove'}
                            </Text>
                          </Pressable>
                        </View>

                        <Text style={styles.breakTimeCardSubtitle}>
                          Set break time only outside of your time schedule.
                        </Text>

                        <View style={styles.breakTimeInputsRow}>
                          <View style={styles.breakTimeField}>
                            <Pressable
                              style={styles.breakTimeBox}
                              onPress={() =>
                                setActiveScrollableTimePicker({ index: actualIndex, field: 'break_from' })
                              }
                            >
                              <Text
                                style={[
                                  styles.breakTimeBoxText,
                                  !entry.breakFrom ? styles.breakTimeBoxPlaceholder : null,
                                ]}
                                numberOfLines={1}
                              >
                                {entry.breakFrom ? formatTimeDisplay(entry.breakFrom) : '--:-- --'}
                              </Text>
                              <Clock3 size={15} color="#64748b" strokeWidth={2} />
                            </Pressable>
                            <Text style={styles.breakTimeFieldLabel}>Time From</Text>
                          </View>

                          <View style={styles.breakTimeField}>
                            <Pressable
                              style={styles.breakTimeBox}
                              onPress={() =>
                                setActiveScrollableTimePicker({ index: actualIndex, field: 'break_to' })
                              }
                            >
                              <Text
                                style={[
                                  styles.breakTimeBoxText,
                                  !entry.breakTo ? styles.breakTimeBoxPlaceholder : null,
                                ]}
                                numberOfLines={1}
                              >
                                {entry.breakTo ? formatTimeDisplay(entry.breakTo) : '--:-- --'}
                              </Text>
                              <Clock3 size={15} color="#64748b" strokeWidth={2} />
                            </Pressable>
                            <Text style={styles.breakTimeFieldLabel}>Time To</Text>
                          </View>
                        </View>

                        {entry.breakFrom && entry.breakTo ? (
                          <View style={styles.breakTimeDeductionBanner}>
                            <Check size={12} color="#334155" strokeWidth={2.4} />
                            <Text style={styles.breakTimeDeductionBannerText}>
                              {(() => {
                                const bMins = computeBreakMinutes(entry.breakFrom, entry.breakTo);
                                const bHours = (bMins / 60).toFixed(2);
                                const typeLabel = isOffsetEarn && !entryTransKeys.includes('ot') ? 'Offset' : 'OT';
                                return `${bHours} hr break will be deducted from total ${typeLabel} hours`;
                              })()}
                            </Text>
                          </View>
                        ) : (entry.breakFrom || entry.breakTo) ? (
                          <Text style={styles.breakTimeIncompleteHint}>
                            Please select both Time From and Time To to apply the break deduction.
                          </Text>
                        ) : null}
                      </View>
                    ) : (
                      <Pressable
                        style={styles.addBreakTimeBtn}
                        onPress={() => updateEntry(actualIndex, { showBreakTime: true })}
                      >
                        <View style={styles.addBreakTimeBtnLeft}>
                          <Coffee size={15} color="#334155" strokeWidth={2.3} />
                          <Text style={styles.addBreakTimeBtnText}>
                            Add Break Time <Text style={styles.addBreakTimeBtnOptional}>(Optional)</Text>
                          </Text>
                        </View>
                        <Plus size={15} color="#475569" strokeWidth={2.4} />
                      </Pressable>
                    )
                  ) : null}

                  {/* Row 3: Reason Text Area */}
                  <View
                    style={styles.reasonFieldWrap}
                    onLayout={(event) => {
                      reasonLayouts.current[actualIndex] = event.nativeEvent.layout.y;
                    }}
                  >
                    <Text style={styles.reasonFieldLabel}>Reason</Text>
                    <TextInput
                      value={entry.reason}
                      onChangeText={(text) => {
                        updateEntry(actualIndex, { reason: text });
                        setValidationErrors((current) => ({
                          ...current,
                          [`entry_${actualIndex}_reason`]: undefined,
                        }));
                      }}
                      placeholder="Enter reason for this request..."
                      placeholderTextColor="#94a3b8"
                      multiline
                      numberOfLines={3}
                      textAlignVertical="top"
                      style={[
                        styles.reasonTextArea,
                        validationErrors[`entry_${actualIndex}_reason`] ? styles.inputError : null,
                      ]}
                      onFocus={() => {
                        focusedReasonIndex.current = actualIndex;
                        scrollToReasonInput(actualIndex);
                      }}
                      onBlur={() => {
                        if (focusedReasonIndex.current === actualIndex) {
                          focusedReasonIndex.current = null;
                        }
                      }}
                    />
                    {validationErrors[`entry_${actualIndex}_reason`] ? (
                      <Text style={styles.reasonFieldError}>{validationErrors[`entry_${actualIndex}_reason`]}</Text>
                    ) : null}
                  </View>

                  {/* Approval Workflow Timeline (Positioned below Reason field) */}
                  {(() => {
                    const allSteps = (entry.workflowSteps && entry.workflowSteps.length > 0)
                      ? entry.workflowSteps
                      : defaultWorkflowSteps;
                    const displaySteps = isPreApprovedMode ? allSteps.slice(0, 1) : allSteps;

                    if (displaySteps.length === 0 && !entry.isLoadingWorkflow && !isLoadingDefaultWorkflow) {
                      return null;
                    }

                    return (
                      <View style={styles.entryTimelineSubPanel}>
                        <View style={styles.entryTimelineHeaderRow}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Users size={14} color="#64748b" strokeWidth={2.2} />
                            <Text style={styles.entryTimelineHeaderTitle}>Approval Timeline</Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            {(entry.isLoadingWorkflow || isLoadingDefaultWorkflow) ? (
                              <ActivityIndicator size="small" color="#1e40af" />
                            ) : null}
                            {isOperationsDepartment && !entry.dutyStoreId ? (
                              <Pressable
                                style={styles.storeDutyBtn}
                                onPress={() => setStoreDutyEntryIndex(actualIndex)}
                                hitSlop={6}
                              >
                                <Store size={11} color="#475569" strokeWidth={2.3} />
                                <Text style={styles.storeDutyBtnText} numberOfLines={1}>
                                  Select Store Duty
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>

                        {isOperationsDepartment && entry.dutyStoreName ? (
                          <View style={styles.storeDutyRow}>
                            <View style={styles.selectedStoreDutyPill}>
                              <Store size={12} color="#1d4ed8" strokeWidth={2.3} />
                              <Text style={styles.selectedStoreDutyText} numberOfLines={1}>
                                {`Store Duty: ${entry.dutyStoreName}`}
                              </Text>
                            </View>
                            <Pressable
                              style={styles.storeDutyClearBtn}
                              onPress={() => handleClearStoreDuty(actualIndex)}
                              hitSlop={6}
                              accessibilityLabel="Reset to default approvers"
                            >
                              <X size={12} color="#64748b" strokeWidth={2.5} />
                            </Pressable>
                          </View>
                        ) : null}

                        <View style={styles.entryStepperContainer}>
                          {displaySteps.length > 1 ? <View style={styles.entryStepperLineTrack} /> : null}

                          <View style={styles.entryStepperColumnsRow}>
                            {displaySteps.map((step, sIdx) => {
                              const isPending = sIdx === 0;
                              const dotColor = isPending ? '#eab308' : '#cbd5e1';
                              const effectiveLevel = resolveApproverLevel(step);
                              const approverUpper = formatApproverDisplayName(
                                step.approver_name,
                                step.approver_position_name || step.role_name,
                                effectiveLevel,
                              );
                              const levelLabel = `L${effectiveLevel}`;
                              const positionLabel = (step.approver_position_name || step.role_name || '').trim();
                              const subtitleLabel = positionLabel ? `${levelLabel} • ${positionLabel}` : levelLabel;

                              return (
                                <View key={step.step_order || sIdx} style={styles.entryStepperColumn}>
                                  <View style={[styles.entryStepperDot, { backgroundColor: dotColor }]} />
                                  <Text style={styles.entryStepTitleText} numberOfLines={2}>
                                    {approverUpper}
                                  </Text>
                                  <Text style={styles.entryStepSubtitleText} numberOfLines={2}>
                                    {subtitleLabel}
                                  </Text>
                                </View>
                              );
                            })}
                          </View>
                        </View>
                      </View>
                    );
                  })()}

                  {/* Photo Proof / Gallery Attachment Section */}
                  {(() => {
                    if (isPreApprovedMode) {
                      return null;
                    }

                    const isAllowed = isProofAllowedForTransactions(entry.transaction);
                    if (!isAllowed) return null;

                    const requiresProof = isProofRequiredForTransactions(entry.transaction);
                    const attachedProofs = getEntryProofs(entry);
                    const hasProof = attachedProofs.length > 0;
                    const proofError = validationErrors[`entry_${actualIndex}_proof`];

                    return (
                      <View style={[styles.proofCardSection, proofError ? styles.proofCardSectionError : null]}>
                        <View style={styles.proofSectionHeaderRow}>
                          <View style={styles.proofHeaderTitleRow}>
                            <Camera size={16} color={hasProof ? '#15803d' : '#2563eb'} strokeWidth={2.2} style={{ marginTop: 2 }} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <View style={styles.proofTitleCountRow}>
                                <Text style={styles.proofSectionTitle}>
                                  Photo Proof
                                </Text>
                                <Text style={styles.proofSectionCount}>
                                  ({attachedProofs.length}/5)
                                </Text>
                              </View>
                              <Text style={styles.proofSectionSubtitle} numberOfLines={2}>
                                Attach up to 5 Photo Proofs{requiresProof ? ' • 1 required' : ''}
                              </Text>
                            </View>
                          </View>
                          {hasProof ? (
                            <View style={[styles.proofReqBadge, styles.proofReqBadgeSuccess]}>
                              <Check size={11} color="#15803d" strokeWidth={2.8} />
                              <Text style={[styles.proofReqBadgeText, styles.proofReqBadgeTextSuccess]}>
                                {attachedProofs.length === 1 ? '1 Attached' : `${attachedProofs.length} Attached`}
                              </Text>
                            </View>
                          ) : requiresProof ? (
                            <View style={[styles.proofReqBadge, styles.proofReqBadgeRequired]}>
                              <Text style={[styles.proofReqBadgeText, styles.proofReqBadgeTextRequired]}>
                                1 Required
                              </Text>
                            </View>
                          ) : (
                            <View style={[styles.proofReqBadge, styles.proofReqBadgeOptional]}>
                              <Text style={[styles.proofReqBadgeText, styles.proofReqBadgeTextOptional]}>
                                Optional
                              </Text>
                            </View>
                          )}
                        </View>

                        {hasProof ? (
                          <View style={styles.proofsAttachedList}>
                            {attachedProofs.map((prf, pIdx) => (
                              <View key={prf.photoProofId || `${prf.uri}_${pIdx}`} style={styles.proofAttachedCard}>
                                <Pressable
                                  style={styles.proofThumbnailBox}
                                  onPress={() => setPreviewProof(prf)}
                                  hitSlop={6}
                                >
                                  {Platform.OS === 'web' ? (
                                    React.createElement('img', {
                                      src: getDirectProofImageUrl(prf.uri),
                                      referrerPolicy: 'no-referrer',
                                      style: { width: '100%', height: '100%', objectFit: 'cover' },
                                    })
                                  ) : (
                                    <Image source={{ uri: getDirectProofImageUrl(prf.uri) }} style={styles.proofThumbnailImage} resizeMode="cover" />
                                  )}
                                  <View style={styles.proofThumbnailOverlay}>
                                    <Eye size={12} color="#ffffff" strokeWidth={2.2} />
                                  </View>
                                </Pressable>

                                <View style={styles.proofMetaInfo}>
                                  <View style={styles.proofSourceRow}>
                                    <View
                                      style={[
                                        styles.proofSourceBadge,
                                        prf.source === 'photo_proof'
                                          ? styles.proofSourceBadgeLog
                                          : prf.source === 'gallery'
                                            ? styles.proofSourceBadgeGallery
                                            : styles.proofSourceBadgeCamera,
                                      ]}
                                    >
                                      <Text style={styles.proofSourceBadgeText}>
                                        {prf.source === 'photo_proof'
                                          ? 'Photo Proof Log'
                                          : prf.source === 'gallery'
                                            ? 'Gallery Upload'
                                            : 'Camera Photo'}
                                      </Text>
                                    </View>
                                    <Text style={styles.proofIndexCounterBadge}>
                                      Photo {pIdx + 1} of {attachedProofs.length}
                                    </Text>
                                  </View>

                                  <Text style={styles.proofMetaName} numberOfLines={1}>
                                    {prf.name || (prf.source === 'gallery' ? `Gallery Photo ${pIdx + 1}` : `Attached Proof Photo ${pIdx + 1}`)}
                                  </Text>

                                  {prf.source !== 'gallery' && prf.locationText ? (
                                    <View style={styles.proofLocationRow}>
                                      <MapPin size={11} color="#64748b" strokeWidth={2} />
                                      <Text style={styles.proofLocationText} numberOfLines={1}>
                                        {prf.locationText}
                                      </Text>
                                    </View>
                                  ) : null}
                                </View>

                                <View style={styles.proofItemActions}>
                                  <Pressable
                                    style={styles.proofActionButton}
                                    onPress={() => setPreviewProof(prf)}
                                    hitSlop={6}
                                    accessibilityLabel="View proof"
                                  >
                                    <Eye size={16} color="#2563eb" strokeWidth={2.2} />
                                  </Pressable>
                                  <Pressable
                                    style={[styles.proofActionButton, styles.proofRemoveBtn]}
                                    onPress={() => removeProofForEntry(actualIndex, pIdx)}
                                    hitSlop={6}
                                    accessibilityLabel="Remove proof"
                                  >
                                    <Trash2 size={15} color="#ef4444" strokeWidth={2.2} />
                                  </Pressable>
                                </View>
                              </View>
                            ))}

                            {attachedProofs.length < 5 ? (
                              <View style={styles.addAnotherProofRow}>
                                <Pressable
                                  style={({ pressed }) => [
                                    styles.addAnotherProofBtn,
                                    pressed ? styles.proofButtonPressed : null,
                                  ]}
                                  onPress={() => openProofPickerModal(actualIndex)}
                                >
                                  <Plus size={14} color="#2563eb" strokeWidth={2.4} />
                                  <Text style={styles.addAnotherProofBtnText}>
                                    Add Another Photo ({attachedProofs.length}/5)
                                  </Text>
                                </Pressable>
                              </View>
                            ) : null}
                          </View>
                        ) : (
                          <View style={styles.proofActionsRow}>
                            <Pressable
                              style={({ pressed }) => [
                                styles.proofButtonPrimary,
                                pressed ? styles.proofButtonPressed : null,
                              ]}
                              onPress={() => openProofPickerModal(actualIndex)}
                            >
                              <Camera size={15} color="#ffffff" strokeWidth={2.2} />
                              <Text style={styles.proofButtonPrimaryText}>
                                {requiresProof ? 'Attach Photo Proof (1 Required)' : 'Attach Photo Proof (Optional)'}
                              </Text>
                            </Pressable>
                          </View>
                        )}

                        {proofError ? (
                          <View style={styles.proofErrorBanner}>
                            <AlertTriangle size={13} color="#ef4444" strokeWidth={2.4} />
                            <Text style={styles.proofErrorBannerText}>{proofError}</Text>
                          </View>
                        ) : null}
                      </View>
                    );
                  })()}
                </View>
              );
            })}

            {/* Add Entry Button placed directly below the entry card(s) */}
            <Pressable
              style={({ pressed }) => [
                styles.addEntryBelowButton,
                pressed ? styles.addEntryBelowButtonPressed : null,
              ]}
              onPress={addEntry}
              hitSlop={6}
              accessibilityLabel="Add another request entry"
            >
              <View style={styles.addEntryBelowIcon}>
                <Plus size={16} color="#0f172a" strokeWidth={3} />
              </View>
              <Text style={styles.addEntryBelowText}>Add Another Request</Text>
            </Pressable>
          </View>

          {
            !isOnline && (
              <View style={styles.offlineNoticeCard}>
                <WifiOff size={15} color="#b91c1c" strokeWidth={2.4} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.offlineNoticeTitle}>Ready to Save Offline</Text>
                  <Text style={styles.offlineNoticeDesc}>
                    Your request and photo proofs will be safely saved on this device. Once internet or mobile data is detected, they will automatically sync to the database.
                  </Text>
                </View>
              </View>
            )
          }

          {
            (!editingRequest || isDraftEditing) ? (
              <Pressable
                disabled={isSubmitting || isSavingDraft}
                style={[
                  styles.saveDraftButton,
                  (isSubmitting || isSavingDraft) ? styles.submitButtonDisabled : null,
                ]}
                onPress={() => void handleSaveAsDraft()}
              >
                <Text style={styles.saveDraftText}>
                  {isSavingDraft ? 'Saving Draft...' : 'Save as Draft'}
                </Text>
              </Pressable>
            ) : null
          }

          <View style={styles.actions}>
            <Pressable style={styles.cancelButton} onPress={() => confirmDiscard(onBack)}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={isSubmitting}
              style={[
                styles.submitButton,
                isSubmitting ? styles.submitButtonDisabled : null,
                !isOnline ? styles.submitButtonOffline : null,
              ]}
              onPress={submit}
            >
              <Text style={styles.submitText}>
                {isSubmitting
                  ? 'Saving...'
                  : !isOnline
                    ? 'Save Offline (Auto-Sync)'
                    : 'Submit Request'}
              </Text>
            </Pressable>
          </View>
          {
            submissionErrorModal ? (() => {
              const errorInfo = getFriendlyErrorMessage(submissionErrorModal);
              return (
                <Modal
                  transparent
                  animationType="fade"
                  visible={Boolean(submissionErrorModal)}
                  onRequestClose={() => setSubmissionErrorModal(null)}
                >
                  <View style={styles.errorModalBackdrop}>
                    <View style={styles.errorModalCard}>
                      <View style={styles.errorModalIconContainer}>
                        <AlertTriangle size={32} color="#ef4444" strokeWidth={2.4} />
                      </View>

                      <Text style={styles.errorModalTitle}>{errorInfo.title}</Text>

                      <Text style={styles.errorModalMessage}>{errorInfo.message}</Text>

                      <View style={styles.errorModalActions}>
                        <Pressable
                          style={styles.errorModalDismissBtn}
                          onPress={() => {
                            setSubmissionErrorModal(null);
                          }}
                        >
                          <Text style={styles.errorModalDismissText}>Close</Text>
                        </Pressable>

                        {errorInfo.isRetryable ? (
                          <Pressable
                            style={styles.errorModalReloadBtn}
                            onPress={() => {
                              setSubmissionErrorModal(null);
                              executeSubmit();
                            }}
                          >
                            <RotateCcw size={15} color="#0f172a" />
                            <Text style={styles.errorModalReloadText}>Retry</Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            style={styles.errorModalReloadBtn}
                            onPress={() => {
                              setSubmissionErrorModal(null);
                              setIsSubmitting(false);
                              setSubmitStatus('');
                              if (Platform.OS === 'web' && typeof window !== 'undefined') {
                                window.location.reload();
                              }
                            }}
                          >
                            <RotateCcw size={15} color="#0f172a" />
                            <Text style={styles.errorModalReloadText}>Reset / Reload</Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  </View>
                </Modal>
              );
            })() : null
          }

          {/* Photo Proof Selection Modal */}
          {
            activeProofPickerIndex !== null ? (() => {
              const currentEntry = entries[activeProofPickerIndex];
              const requiresProof = isProofRequiredForTransactions(currentEntry?.transaction);
              const attachedProofs = getEntryProofs(currentEntry);
              const attachedCount = attachedProofs.length;
              const remainingSlots = Math.max(0, 5 - attachedCount);

              return (
                <Modal
                  visible={activeProofPickerIndex !== null}
                  transparent
                  animationType="slide"
                  onRequestClose={() => setActiveProofPickerIndex(null)}
                >
                  <View style={styles.proofPickerModalBackdrop}>
                    <View style={styles.proofPickerModalCard}>
                      <View style={styles.proofPickerModalHeader}>
                        <View>
                          <Text style={styles.proofPickerModalTitle}>
                            Attach up to 5 Photo Proofs
                          </Text>
                          <Text style={styles.proofPickerModalSubtitle}>
                            Request #{activeProofPickerIndex + 1}
                            {currentEntry?.transaction
                              ? ` • ${transactionOptions
                                .filter((t) => parseEntryTransactions(currentEntry?.transaction).includes(t.key))
                                .map((t) => t.shortLabel || t.label)
                                .join(', ')}`
                              : ''}
                            {requiresProof ? ' • 1 required, 4 optional' : ' • Optional'}
                            {attachedCount > 0 ? ` (${attachedCount}/5 attached)` : ''}
                          </Text>
                        </View>
                        <Pressable
                          style={styles.proofPickerCloseBtn}
                          onPress={() => setActiveProofPickerIndex(null)}
                          hitSlop={8}
                        >
                          <X size={20} color="#0f172a" strokeWidth={2.4} />
                        </Pressable>
                      </View>

                      {isUploadingGalleryProof ? (
                        <View style={styles.galleryUploadLoadingContainer}>
                          <ActivityIndicator size="large" color="#7e22ce" />
                          <Text style={styles.galleryUploadLoadingTitle}>Uploading Photo Proof</Text>
                          <Text style={styles.galleryUploadLoadingDesc}>
                            {galleryUploadStatus || 'Uploading to Google Drive & saving to database...'}
                          </Text>
                        </View>
                      ) : (
                        <>
                          <ScrollView style={styles.proofPickerScroll} contentContainerStyle={styles.proofPickerScrollContent}>
                            {/* Quick action: Gallery */}
                            <Text style={styles.proofPickerSectionHeading}>Upload Pictures From Gallery</Text>
                            <View style={styles.proofPickerQuickRow}>
                              <Pressable
                                style={({ pressed }) => [
                                  styles.proofPickerQuickCard,
                                  pressed ? styles.proofPickerQuickCardPressed : null,
                                  remainingSlots === 0 ? { opacity: 0.5 } : null,
                                ]}
                                onPress={() => {
                                  if (remainingSlots === 0) {
                                    platformAlert('Limit Reached', 'You have already attached 5 photos. Remove one to upload another.');
                                    return;
                                  }
                                  pickFromGallery(activeProofPickerIndex);
                                }}
                              >
                                <View style={[styles.proofPickerQuickIconWrap, { backgroundColor: '#f3e8ff' }]}>
                                  <ImageIcon size={22} color="#7e22ce" strokeWidth={2.2} />
                                </View>
                                <View style={{ flex: 1 }}>
                                  <Text style={styles.proofPickerQuickTitle}>
                                    Upload from Gallery {remainingSlots > 0 ? `(${remainingSlots} remaining)` : '(Max 5 reached)'}
                                  </Text>
                                  <Text style={styles.proofPickerQuickDesc}>
                                    {remainingSlots > 0 ? `Select up to ${remainingSlots} photo(s) from device gallery` : '5 of 5 photos selected'}
                                  </Text>
                                </View>
                              </Pressable>
                            </View>

                            {/* Photo Proof Log */}
                            <View style={styles.proofPickerDividerRow}>
                              <View style={styles.proofPickerDividerLine} />
                              <Text style={styles.proofPickerDividerText}>OR CHOOSE FROM PHOTO PROOFS LOG</Text>
                              <View style={styles.proofPickerDividerLine} />
                            </View>

                            {isLoadingPhotoProofs ? (
                              <View style={styles.proofPickerLoadingWrap}>
                                <Text style={styles.proofPickerLoadingText}>Loading your photo proofs...</Text>
                              </View>
                            ) : photoProofsList.length === 0 ? (
                              <View style={styles.proofPickerEmptyWrap}>
                                <Images size={38} color="#94a3b8" strokeWidth={1.6} />
                                <Text style={styles.proofPickerEmptyTitle}>No Photo Proofs Found</Text>
                                <Text style={styles.proofPickerEmptyText}>
                                  You haven't captured any photo proofs in your Photo Log yet. Use the Gallery option above.
                                </Text>
                              </View>
                            ) : (
                              <View style={styles.proofPickerList}>
                                {photoProofsList.map((item) => {
                                  const isSelected = attachedProofs.some(
                                    (p) => (p.photoProofId && p.photoProofId === item.id) || p.uri === item.photoUri,
                                  );
                                  return (
                                    <Pressable
                                      key={item.id}
                                      style={({ pressed }) => [
                                        styles.proofPickerItemCard,
                                        isSelected ? styles.proofPickerItemCardSelected : null,
                                        pressed ? styles.proofPickerItemCardPressed : null,
                                      ]}
                                      onPress={() => selectPhotoProofForEntry(item)}
                                    >
                                      {Platform.OS === 'web' ? (
                                        React.createElement('img', {
                                          src: getDirectProofImageUrl(item.photoUri),
                                          referrerPolicy: 'no-referrer',
                                          style: { width: 48, height: 48, borderRadius: 8, objectFit: 'cover' },
                                        })
                                      ) : (
                                        <Image
                                          source={{ uri: getDirectProofImageUrl(item.photoUri) }}
                                          style={styles.proofPickerItemThumb}
                                          resizeMode="cover"
                                        />
                                      )}
                                      <View style={styles.proofPickerItemInfo}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                          <Text style={styles.proofPickerItemTime}>
                                            {item.source === 'gallery' || (!item.timeDigits && !item.locationText)
                                              ? (item.dateFormatted ? `Gallery Photo • ${item.dateFormatted}` : 'Gallery Photo')
                                              : `${item.dateFormatted} • ${item.timeDigits} ${item.timePeriod}`}
                                          </Text>
                                          {!item.syncedToCloud && !item.driveFileId ? (
                                            <View style={styles.proofPickerOfflineBadge}>
                                              <WifiOff size={9} color="#92400e" strokeWidth={2.4} />
                                              <Text style={styles.proofPickerOfflineBadgeText}>OFFLINE</Text>
                                            </View>
                                          ) : null}
                                        </View>
                                        {item.source !== 'gallery' && item.locationText ? (
                                          <Text style={styles.proofPickerItemLocation} numberOfLines={2}>
                                            {item.locationText}
                                          </Text>
                                        ) : null}
                                      </View>
                                      <View style={[styles.proofPickerItemSelectBtn, isSelected ? styles.proofPickerItemSelectBtnSelected : null]}>
                                        <Check size={16} color={isSelected ? '#ffffff' : '#2563eb'} strokeWidth={isSelected ? 3 : 2.4} />
                                      </View>
                                    </Pressable>
                                  );
                                })}
                              </View>
                            )}
                          </ScrollView>

                          {/* Bottom action bar */}
                          <View style={[styles.proofPickerBottomBar, { paddingBottom: Math.max(16, getSafeBottomInset(insets.bottom, 0) + 10) }]}>
                            <Pressable
                              style={styles.proofPickerDoneBtn}
                              onPress={() => setActiveProofPickerIndex(null)}
                            >
                              <Check size={16} color="#ffffff" strokeWidth={2.4} />
                              <Text style={styles.proofPickerDoneBtnText}>
                                {attachedCount > 0 ? `Done (${attachedCount}/5 Photos Selected)` : 'Done'}
                              </Text>
                            </Pressable>
                          </View>
                        </>
                      )}
                    </View>
                  </View>
                </Modal>
              );
            })() : null
          }

          {/* Fullscreen Proof Preview Modal */}
          {
            previewProof ? (
              <Modal
                visible={Boolean(previewProof)}
                transparent
                animationType="fade"
                onRequestClose={() => setPreviewProof(null)}
              >
                <View style={styles.proofPreviewBackdrop}>
                  <View style={styles.proofPreviewCard}>
                    <View style={styles.proofPreviewHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.proofPreviewTitle} numberOfLines={1}>
                          {previewProof.source === 'gallery' ? (previewProof.name || 'Gallery Photo') : (previewProof.name || 'Photo Proof Preview')}
                        </Text>
                        {previewProof.source !== 'gallery' && previewProof.locationText ? (
                          <Text style={styles.proofPreviewSubtitle} numberOfLines={1}>
                            {previewProof.locationText}
                          </Text>
                        ) : null}
                      </View>
                      <Pressable
                        style={styles.proofPreviewCloseBtn}
                        onPress={() => setPreviewProof(null)}
                        hitSlop={8}
                      >
                        <X size={20} color="#64748b" strokeWidth={2.4} />
                      </Pressable>
                    </View>

                    <View style={{ position: 'relative', width: '100%', height: 380, backgroundColor: '#020617', overflow: 'hidden' }}>
                      {Platform.OS === 'web' ? (
                        React.createElement('img', {
                          src: getDirectProofImageUrl(previewProof.uri),
                          referrerPolicy: 'no-referrer',
                          style: { width: '100%', height: 380, objectFit: 'contain' },
                        })
                      ) : (
                        <Image source={{ uri: getDirectProofImageUrl(previewProof.uri) }} style={styles.proofPreviewImage} resizeMode="contain" />
                      )}

                      {previewProof.source !== 'gallery' && (previewProof.timestamp || previewProof.locationText) ? (() => {
                        const ts = previewProof.timestamp
                          ? formatProofTimestamp(new Date(previewProof.timestamp))
                          : null;
                        return (
                          <>
                            <View style={styles.proofPreviewWatermarkGradient} pointerEvents="none" />
                            <View style={styles.proofPreviewWatermarkContainer} pointerEvents="none">
                              {ts ? (
                                <View style={styles.proofPreviewWatermarkTimeRow}>
                                  <Text style={styles.proofPreviewWatermarkTime}>
                                    {ts.timeDigits}
                                    <Text style={styles.proofPreviewWatermarkPeriod}> {ts.timePeriod}</Text>
                                  </Text>
                                  <View style={styles.proofPreviewWatermarkDivider} />
                                  <View style={styles.proofPreviewWatermarkDateCol}>
                                    <Text style={styles.proofPreviewWatermarkDate}>{ts.dateFormatted}</Text>
                                    <Text style={styles.proofPreviewWatermarkDay}>{ts.dayFormatted}</Text>
                                  </View>
                                </View>
                              ) : null}
                              {previewProof.locationText ? (
                                <View style={styles.proofPreviewWatermarkLocationRow}>
                                  <Text style={styles.proofPreviewWatermarkLocation} numberOfLines={3}>
                                    {previewProof.locationText}
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                          </>
                        );
                      })() : null}
                    </View>

                    <View style={styles.proofPreviewFooter}>
                      {previewProof.driveWebViewLink || previewProof.uri.startsWith('http') ? (
                        <Pressable
                          style={styles.proofPreviewExternalBtn}
                          onPress={() => Linking.openURL(previewProof.driveWebViewLink || previewProof.uri)}
                        >
                          <ExternalLink size={14} color="#ffffff" strokeWidth={2.2} />
                          <Text style={styles.proofPreviewExternalBtnText}>Open External Link</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        style={styles.proofPreviewDismissBtn}
                        onPress={() => setPreviewProof(null)}
                      >
                        <Text style={styles.proofPreviewDismissBtnText}>Close</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              </Modal>
            ) : null
          }

          {
            activeEntryPicker ? (
              <UniversalDateTimePicker
                value={pickerValue()}
                mode={activeEntryPicker.kind.startsWith('date') ? 'date' : 'time'}
                display="default"
                is24Hour={false}
                onChange={handlePickerChange}
                onClose={() => setActiveEntryPicker(null)}
              />
            ) : null
          }

          {
            selectSheet ? (
              <Modal transparent animationType="fade" visible onRequestClose={() => setActiveSelect(null)}>
                <View style={styles.modalBackdrop}>
                  <Pressable style={styles.modalDismissArea} onPress={() => setActiveSelect(null)} />
                  <View style={styles.optionSheet}>
                    <View style={styles.sheetHandle} />
                    <Text style={styles.sheetTitle}>{selectSheet.title}</Text>
                    {activeSelect === 'day_off' ? (
                      <>
                        <View style={styles.dayOffHeaderRow}>
                          <Text style={styles.sheetSubtitle}>Choose one or more day-off days.</Text>
                          {parseDayOffList(dayOff).length > 0 ? (
                            <Pressable
                              hitSlop={8}
                              onPress={() => {
                                setDayOff(NO_DAY_OFF_LABEL);
                                setIsUserCustomDayOff(true);
                                setValidationErrors((current) => ({ ...current, dayOff: undefined }));
                              }}
                            >
                              <Text style={styles.clearDayOffText}>Clear all</Text>
                            </Pressable>
                          ) : null}
                        </View>
                        {selectSheet.options.map((option) => {
                          const selectedDays = parseDayOffList(dayOff);
                          const isSelected = selectedDays.includes(option);
                          return (
                            <Pressable
                              key={option}
                              style={[
                                styles.dayOffOptionRow,
                                isSelected ? styles.dayOffOptionRowActive : null,
                              ]}
                              onPress={() => toggleDayOff(option)}
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked: isSelected }}
                            >
                              <View style={[styles.checkbox, isSelected ? styles.checkboxActive : null]}>
                                {isSelected ? <Check size={14} color="#0f172a" strokeWidth={3} /> : null}
                              </View>
                              <Text style={[styles.optionText, isSelected ? styles.optionTextActive : null]}>
                                {option} • {DAY_FULL_NAMES[option] || option}
                              </Text>
                            </Pressable>
                          );
                        })}
                        <Pressable style={styles.dayOffDoneButton} onPress={() => setActiveSelect(null)}>
                          <Text style={styles.submitText}>Done</Text>
                        </Pressable>
                      </>
                    ) : (
                      <>
                        {selectSheet.options.map((option) => {
                          const selected = option === selectSheet.value;
                          const isCustom = option === 'Custom schedule...';
                          return (
                            <Pressable
                              key={option}
                              style={[
                                styles.optionRow,
                                selected ? styles.optionRowActive : null,
                                isCustom ? styles.customOptionRow : null,
                              ]}
                              onPress={() => chooseSelectOption(option)}
                            >
                              {isCustom ? (
                                <View style={styles.customOptionWrap}>
                                  <Clock3 size={16} color={colors.primary} strokeWidth={2.2} />
                                  <Text style={[styles.optionText, styles.customOptionText]}>{option}</Text>
                                </View>
                              ) : (
                                <Text style={[styles.optionText, selected ? styles.optionTextActive : null]}>{option}</Text>
                              )}
                              {selected ? <Check size={18} color={colors.brand.goldStrong} strokeWidth={3} /> : null}
                            </Pressable>
                          );
                        })}
                        <Pressable style={styles.sheetCancelButton} onPress={() => setActiveSelect(null)}>
                          <Text style={styles.cancelText}>Cancel</Text>
                        </Pressable>
                      </>
                    )}
                  </View>
                </View>
              </Modal>
            ) : null
          }

          {
            isCustomScheduleOpen ? (
              <Modal transparent animationType="fade" visible onRequestClose={() => setIsCustomScheduleOpen(false)}>
                <View style={styles.modalBackdrop}>
                  <Pressable style={styles.modalDismissArea} onPress={() => setIsCustomScheduleOpen(false)} />
                  <View style={styles.customScheduleModalPanel}>
                    <View style={styles.sheetHandle} />
                    <View style={styles.customScheduleHeader}>
                      <View style={styles.customScheduleIconBadge}>
                        <Clock3 size={18} color="#0f172a" strokeWidth={2.5} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.customScheduleTitle}>Custom Base Schedule</Text>
                        <Text style={styles.customScheduleSubtitle}>
                          Tap Shift Start or Shift End to choose working hours.
                        </Text>
                      </View>
                    </View>

                    <View style={styles.customTimeRow}>
                      <Pressable
                        style={[
                          styles.customTimeColCard,
                          customTimePickerKind === 'start' ? styles.customTimeColCardActive : null,
                        ]}
                        onPress={() => openCustomTimePicker('start')}
                        accessibilityRole="button"
                        accessibilityLabel={`Shift Start: ${formatTimeDisplay(customStartTime)}. Tap to set time.`}
                      >
                        <Text
                          style={[
                            styles.customTimeLabel,
                            customTimePickerKind === 'start' ? styles.customTimeLabelActive : null,
                          ]}
                        >
                          Shift Start
                        </Text>
                        <View style={styles.customTimeBoxInner}>
                          <Text style={styles.customTimeText}>
                            {formatTimeDisplay(customStartTime)}
                          </Text>
                          <Clock3
                            size={16}
                            color={customTimePickerKind === 'start' ? colors.brand.goldStrong : colors.primary}
                            strokeWidth={2.2}
                          />
                        </View>
                      </Pressable>

                      <Pressable
                        style={[
                          styles.customTimeColCard,
                          customTimePickerKind === 'end' ? styles.customTimeColCardActive : null,
                        ]}
                        onPress={() => openCustomTimePicker('end')}
                        accessibilityRole="button"
                        accessibilityLabel={`Shift End: ${formatTimeDisplay(customEndTime)}. Tap to set time.`}
                      >
                        <Text
                          style={[
                            styles.customTimeLabel,
                            customTimePickerKind === 'end' ? styles.customTimeLabelActive : null,
                          ]}
                        >
                          Shift End
                        </Text>
                        <View style={styles.customTimeBoxInner}>
                          <Text style={styles.customTimeText}>
                            {formatTimeDisplay(customEndTime)}
                          </Text>
                          <Clock3
                            size={16}
                            color={customTimePickerKind === 'end' ? colors.brand.goldStrong : colors.primary}
                            strokeWidth={2.2}
                          />
                        </View>
                      </Pressable>
                    </View>

                    {customTimePickerKind ? (
                      <View style={styles.inlineTimePickerContainer}>
                        <View style={styles.inlineTimePickerHeaderRow}>
                          <Text style={styles.inlineTimePickerHeader}>
                            Selecting {customTimePickerKind === 'start' ? 'Shift Start Time' : 'Shift End Time'}:
                          </Text>
                          <Pressable
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            onPress={() => openCustomTimePicker(customTimePickerKind)}
                            style={styles.openCustomTimePickerButton}
                          >
                            <Clock3 size={13} color={colors.primary} strokeWidth={2.2} />
                            <Text style={styles.openCustomTimePickerText}>Custom time</Text>
                          </Pressable>
                        </View>

                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={styles.timePresetsScrollView}
                          contentContainerStyle={styles.timePresetsScroll}
                        >
                          <Pressable
                            style={[
                              styles.presetTimePill,
                              !(customTimePickerKind === 'start'
                                ? ['06:00', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00', '12:00']
                                : ['15:00', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '20:00', '21:00']
                              ).includes(customTimePickerKind === 'start' ? customStartTime : customEndTime)
                                ? styles.presetTimePillActive
                                : null,
                            ]}
                            onPress={() => openCustomTimePicker(customTimePickerKind)}
                          >
                            <View style={styles.customPresetPillWrap}>
                              <Clock3
                                size={12}
                                color={
                                  !(customTimePickerKind === 'start'
                                    ? ['06:00', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00', '12:00']
                                    : ['15:00', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '20:00', '21:00']
                                  ).includes(customTimePickerKind === 'start' ? customStartTime : customEndTime)
                                    ? '#0f172a'
                                    : colors.primary
                                }
                                strokeWidth={2.2}
                              />
                              <Text
                                style={[
                                  styles.presetTimeText,
                                  !(customTimePickerKind === 'start'
                                    ? ['06:00', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00', '12:00']
                                    : ['15:00', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '20:00', '21:00']
                                  ).includes(customTimePickerKind === 'start' ? customStartTime : customEndTime)
                                    ? styles.presetTimeTextActive
                                    : null,
                                ]}
                              >
                                {!(customTimePickerKind === 'start'
                                  ? ['06:00', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00', '12:00']
                                  : ['15:00', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '20:00', '21:00']
                                ).includes(customTimePickerKind === 'start' ? customStartTime : customEndTime)
                                  ? formatTimeDisplay(customTimePickerKind === 'start' ? customStartTime : customEndTime)
                                  : 'Custom...'}
                              </Text>
                            </View>
                          </Pressable>

                          {(customTimePickerKind === 'start'
                            ? ['06:00', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '11:00', '12:00']
                            : ['15:00', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '20:00', '21:00']
                          ).map((timeVal) => {
                            const activeVal = customTimePickerKind === 'start' ? customStartTime : customEndTime;
                            const isSelected = activeVal === timeVal;
                            return (
                              <Pressable
                                key={timeVal}
                                style={[styles.presetTimePill, isSelected ? styles.presetTimePillActive : null]}
                                onPress={() => {
                                  if (customTimePickerKind === 'start') {
                                    setCustomStartTime(timeVal);
                                  } else {
                                    setCustomEndTime(timeVal);
                                  }
                                }}
                              >
                                <Text style={[styles.presetTimeText, isSelected ? styles.presetTimeTextActive : null]}>
                                  {formatTimeDisplay(timeVal)}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      </View>
                    ) : null}

                    <View style={styles.customSchedulePreviewBox}>
                      <Text style={styles.customSchedulePreviewLabel}>Preview Base Schedule</Text>
                      <Text style={styles.customSchedulePreviewValue}>
                        {getCustomSchedulePreview(customStartTime, customEndTime)}
                      </Text>
                    </View>

                    <View style={styles.customScheduleActions}>
                      <Pressable
                        style={styles.cancelButton}
                        onPress={() => {
                          setCustomScheduleTimePicker(null);
                          setIsCustomScheduleOpen(false);
                        }}
                      >
                        <Text style={styles.cancelText}>Cancel</Text>
                      </Pressable>
                      <Pressable style={styles.submitButton} onPress={confirmCustomSchedule}>
                        <Text style={styles.submitText}>Apply Schedule</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>

                <ScrollableTimePickerModal
                  visible={customScheduleTimePicker !== null}
                  title={customScheduleTimePicker === 'start' ? 'Select Shift Start Time' : 'Select Shift End Time'}
                  initialTime={customScheduleTimePicker === 'start' ? customStartTime : customEndTime}
                  onConfirm={(time24) => {
                    if (customScheduleTimePicker === 'start') {
                      setCustomStartTime(time24);
                    } else if (customScheduleTimePicker === 'end') {
                      setCustomEndTime(time24);
                    }
                    setCustomScheduleTimePicker(null);
                  }}
                  onCancel={() => setCustomScheduleTimePicker(null)}
                />
              </Modal>
            ) : null
          }

          {
            activeTransactionSelectIndex !== null ? (
              <Modal transparent animationType="fade" visible onRequestClose={() => setActiveTransactionSelectIndex(null)}>
                <View style={styles.modalBackdrop}>
                  <Pressable style={styles.modalDismissArea} onPress={() => setActiveTransactionSelectIndex(null)} />
                  <View style={[styles.optionSheet, { paddingBottom: getSafeBottomInset(insets.bottom, spacing.md) }]}>
                    <View style={styles.sheetHandle} />
                    <Text style={styles.sheetTitle}>
                      {isPreApprovedMode ? 'Select Transaction Type' : 'Select Transaction Type(s)'}
                    </Text>
                    <Text style={styles.transactionModalSubtitle}>
                      {isPreApprovedMode
                        ? 'Overtime (OT) is the transaction type for pre-approved OT requests.'
                        : 'Choose one or more transaction types for this request entry.'}
                    </Text>
                    {(isPreApprovedMode
                      ? transactionOptions.filter((option) => option.key === 'ot')
                      : transactionOptions
                    ).map((option) => {
                      const currentTransStr = entries[activeTransactionSelectIndex]?.transaction || '';
                      const currentSelectedKeys = parseEntryTransactions(currentTransStr);
                      const selected = currentSelectedKeys.includes(option.key);
                      const isOtDisabled = option.key === 'ot' && !isOtAllowed(payrollClass);
                      const isOffsetDisabled = option.key === 'offset' && !isOffsetAllowed(payrollClass);
                      const isConflictDisabled = !selected && isTransactionDisabled(option.key, currentSelectedKeys);
                      const disabled = isOtDisabled || isOffsetDisabled || isConflictDisabled;
                      const activeEntryHours = getEntryTotalHours(entries[activeTransactionSelectIndex]);
                      const activeEntryOtHours = getEntryOffsetOvertimeHours(entries[activeTransactionSelectIndex]);
                      const activeEntryCreditedHours = calculateCreditedOffsetHours(activeEntryOtHours);

                      return (
                        <Pressable
                          key={option.key}
                          disabled={disabled}
                          style={[
                            styles.transactionOptionRow,
                            selected ? styles.transactionOptionRowActive : null,
                            disabled ? styles.transactionOptionDisabled : null,
                          ]}
                          onPress={() => {
                            let newKeys: string[];
                            if (isPreApprovedMode) {
                              newKeys = selected ? [] : [option.key];
                            } else if (selected) {
                              newKeys = currentSelectedKeys.filter((k) => k !== option.key);
                            } else {
                              newKeys = [...currentSelectedKeys, option.key];
                            }
                            const newTransStr = newKeys.join(',');
                            const proofAllowed = !isPreApprovedMode && isProofAllowedForTransactions(newTransStr);
                            const proofRequired = !isPreApprovedMode && isProofRequiredForTransactions(newTransStr);
                            const isNowUseOffset = newKeys.includes('use_offset');
                            const isNowObAlone = isObAloneTransaction(newTransStr);
                            const hasNowOtOrOffset =
                              newKeys.includes('ot') ||
                              newKeys.includes('offset') ||
                              isOvertimeTransaction(newTransStr) ||
                              isOffsetTransaction(newTransStr);
                            const activeEntry = entries[activeTransactionSelectIndex];
                            const todayStr = formatDateInput(new Date());
                            const hasFutureDate = Boolean(
                              activeEntry &&
                              ((activeEntry.dateFrom && activeEntry.dateFrom > todayStr) ||
                                (activeEntry.dateTo && activeEntry.dateTo > todayStr))
                            );
                            const futureNotAllowed = !isPreApprovedMode && hasFutureDate && !isNowUseOffset && !isNowObAlone;

                            updateEntry(activeTransactionSelectIndex, {
                              transaction: newTransStr,
                              ...(!proofAllowed ? { proof: null } : {}),
                              ...(isNowUseOffset && activeEntry?.dateFrom ? { dateTo: activeEntry.dateFrom } : {}),
                              ...(isNowUseOffset ? { eventId: undefined, eventName: undefined } : { offsetSourceRequestId: undefined, offsetSourceTransactionId: undefined, offsetSourceLabel: undefined, offsetSourceReason: undefined }),
                              ...(!hasNowOtOrOffset ? { breakFrom: '', breakTo: '', showBreakTime: false } : {}),
                            });
                            setValidationErrors((current) => ({
                              ...current,
                              [`entry_${activeTransactionSelectIndex}_transaction`]: undefined,
                              [`entry_${activeTransactionSelectIndex}_dateFrom`]: futureNotAllowed
                                ? (newKeys.includes('ob')
                                  ? `Request #${activeTransactionSelectIndex + 1}: Official Business (OB) can only be applied ahead of time if the transaction type is OB alone.`
                                  : `Request #${activeTransactionSelectIndex + 1}: Dates beyond the current date are disabled in Apply ESARF. For scheduled OT ahead of time, please use Apply Pre-approved OT.`)
                                : undefined,
                              [`entry_${activeTransactionSelectIndex}_offsetHours`]: undefined,
                              [`entry_${activeTransactionSelectIndex}_offsetBalance`]: undefined,
                              [`entry_${activeTransactionSelectIndex}_offsetSource`]: undefined,
                              [`entry_${activeTransactionSelectIndex}_dateTo`]: undefined,
                              ...(!proofRequired
                                ? { [`entry_${activeTransactionSelectIndex}_proof`]: undefined }
                                : {}),
                            }));
                          }}
                        >
                          <View style={[styles.checkbox, selected ? styles.checkboxActive : null]}>
                            {selected ? <Check size={14} color="#0f172a" strokeWidth={3} /> : null}
                          </View>
                          <View style={styles.transactionOptionTextCol}>
                            <Text
                              style={[
                                styles.transactionOptionLabel,
                                selected ? styles.transactionOptionLabelActive : null,
                                disabled ? styles.transactionOptionLabelDisabled : null,
                              ]}
                            >
                              {option.label}
                            </Text>
                            {option.key === 'offset' && !disabled && activeEntryOtHours >= MIN_OFFSETABLE_HOURS && !selected ? (
                              <Text style={styles.transactionOptionHintText}>
                                Eligible ({activeEntryCreditedHours.toFixed(2)} hrs {activeEntryCreditedHours >= WHOLE_DAY_OFFSET_HOURS ? 'whole day' : 'half day'} credited) • Tap to credit to offset balance
                              </Text>
                            ) : option.key === 'offset' && !disabled && activeEntryOtHours > 0 && activeEntryOtHours < MIN_OFFSETABLE_HOURS && !selected ? (
                              <Text style={styles.transactionOptionWarningText}>
                                Minimum {MIN_OFFSETABLE_HOURS.toFixed(2)} hrs overtime required (current OT: {activeEntryOtHours.toFixed(2)} hrs)
                              </Text>
                            ) : option.key === 'offset' && !disabled && entries[activeTransactionSelectIndex]?.timeFrom && entries[activeTransactionSelectIndex]?.timeTo && activeEntryOtHours === 0 && !selected ? (
                              <Text style={styles.transactionOptionWarningText}>
                                No overtime outside schedule (minimum {MIN_OFFSETABLE_HOURS.toFixed(2)} hrs OT required)
                              </Text>
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}
                    <Pressable
                      style={styles.transactionDoneButton}
                      onPress={() => setActiveTransactionSelectIndex(null)}
                    >
                      <Text style={styles.submitText}>Done</Text>
                    </Pressable>
                  </View>
                </View>
              </Modal>
            ) : null
          }

          {
            activeDateChoiceIndex !== null ? (
              (() => {
                const currentEntry = entries[activeDateChoiceIndex];
                const entryTransKeys = parseEntryTransactions(currentEntry?.transaction);
                const isEntryUseOffset = entryTransKeys.includes('use_offset');
                const isEntryObAlone = isObAloneTransaction(currentEntry?.transaction);
                const allowFutureDates = isPreApprovedMode || isEntryUseOffset || isEntryObAlone || entryTransKeys.length === 0;
                const todayStr = formatDateInput(new Date());
                return (
                  <DateRangePickerModal
                    key={`esarf-date-range-${activeDateChoiceIndex}-${currentEntry?.id || activeDateChoiceIndex}`}
                    visible
                    allowFutureDates={allowFutureDates}
                    initialStartDate={currentEntry?.dateFrom || ''}
                    initialEndDate={isEntryUseOffset ? currentEntry?.dateFrom || '' : currentEntry?.dateTo || ''}
                    maxRangeDays={isEntryUseOffset ? 1 : 2}
                    onApply={(startYMD, endYMD) => {
                      const idx = activeDateChoiceIndex;
                      const finalEnd = isEntryUseOffset ? startYMD : endYMD;
                      updateEntry(idx, { dateFrom: startYMD, dateTo: finalEnd });
                      const isFuture = (startYMD && startYMD > todayStr) || (finalEnd && finalEnd > todayStr);
                      const futureNotAllowed = !isPreApprovedMode && isFuture && entryTransKeys.length > 0 && !isEntryUseOffset && !isEntryObAlone;

                      setValidationErrors((current) => ({
                        ...current,
                        [`entry_${idx}_dateFrom`]: futureNotAllowed
                          ? (entryTransKeys.includes('ob')
                            ? `Request #${idx + 1}: Official Business (OB) can only be applied ahead of time if the transaction type is OB alone.`
                            : `Request #${idx + 1}: Dates beyond the current date are disabled in Apply ESARF. For scheduled OT ahead of time, please use Apply Pre-approved OT.`)
                          : undefined,
                        [`entry_${idx}_dateTo`]: undefined,
                        [`entry_${idx}_offsetHours`]: undefined,
                        [`entry_${idx}_offsetBalance`]: undefined,
                      }));
                      setActiveDateChoiceIndex(null);
                    }}
                    onClose={() => setActiveDateChoiceIndex(null)}
                  />
                );
              })()
            ) : null
          }

          {
            activeScrollableTimePicker !== null ? (
              <ScrollableTimePickerModal
                visible
                title={
                  activeScrollableTimePicker.field === 'time_from'
                    ? 'Set Time From'
                    : activeScrollableTimePicker.field === 'time_to'
                      ? 'Set Time To'
                      : activeScrollableTimePicker.field === 'break_from'
                        ? 'Set Break Time From'
                        : 'Set Break Time To'
                }
                initialTime={
                  activeScrollableTimePicker.field === 'time_from'
                    ? entries[activeScrollableTimePicker.index]?.timeFrom || '09:00'
                    : activeScrollableTimePicker.field === 'time_to'
                      ? entries[activeScrollableTimePicker.index]?.timeTo || '18:00'
                      : activeScrollableTimePicker.field === 'break_from'
                        ? entries[activeScrollableTimePicker.index]?.breakFrom ||
                        entries[activeScrollableTimePicker.index]?.timeFrom ||
                        '18:00'
                        : entries[activeScrollableTimePicker.index]?.breakTo ||
                        entries[activeScrollableTimePicker.index]?.breakFrom ||
                        '19:00'
                }
                onConfirm={(time24) => {
                  const idx = activeScrollableTimePicker.index;
                  if (activeScrollableTimePicker.field === 'time_from') {
                    updateEntry(idx, { timeFrom: time24 });
                  } else if (activeScrollableTimePicker.field === 'time_to') {
                    updateEntry(idx, { timeTo: time24 });
                  } else if (activeScrollableTimePicker.field === 'break_from') {
                    updateEntry(idx, { breakFrom: time24 });
                  } else {
                    updateEntry(idx, { breakTo: time24 });
                  }
                  setValidationErrors((current) => ({
                    ...current,
                    [`entry_${idx}_timeFrom`]: undefined,
                    [`entry_${idx}_timeTo`]: undefined,
                    [`entry_${idx}_offsetHours`]: undefined,
                  }));
                  setActiveScrollableTimePicker(null);
                }}
                onCancel={() => setActiveScrollableTimePicker(null)}
              />
            ) : null
          }

          <Modal
            transparent
            animationType="fade"
            visible={showSubmissionNotes}
            onRequestClose={() => setShowSubmissionNotes(false)}
          >
            <View style={styles.notesBackdrop}>
              <View style={styles.notesPanel}>
                <View style={styles.notesHeader}>
                  <View style={styles.notesHeaderText}>
                    <Text style={styles.notesTitle}>Submission Notes</Text>
                    <Text style={styles.notesSubtitle}>
                      {isPreApprovedMode ? 'Review before sending your Pre-approved OT request.' : 'Review before sending your ESARF.'}
                    </Text>
                  </View>
                  <Pressable style={styles.notesCloseButton} onPress={() => setShowSubmissionNotes(false)}>
                    <X size={18} color={colors.text} strokeWidth={2.7} />
                  </Pressable>
                </View>

                <ScrollView style={styles.notesListScroll} showsVerticalScrollIndicator={false}>
                  <View style={styles.notesList}>
                    {(isPreApprovedMode ? preApprovedSubmissionNotes : submissionNotes).map((note, index, list) => (
                      <View key={note.title} style={styles.timelineNoteRow}>
                        <View style={styles.timelineMarkerColumn}>
                          <View style={styles.timelineDot} />
                          {index < list.length - 1 ? <View style={styles.timelineLine} /> : null}
                        </View>
                        <View style={styles.timelineNoteContent}>
                          <Text style={styles.timelineNoteTitle}>{note.title}</Text>
                          <Text style={styles.timelineNoteText}>{note.description}</Text>
                        </View>
                      </View>
                    ))}
                    <View style={styles.deadlineNote}>
                      <CalendarDays size={16} color="#b45309" strokeWidth={2.7} />
                      <Text style={styles.deadlineNoteText}>
                        {isPreApprovedMode ? (
                          <>
                            After approval, file your actual OT in Apply ESARF with the screenshot attached on or before the{' '}
                            <Text style={styles.deadlineStrong}>5th</Text> and{' '}
                            <Text style={styles.deadlineStrong}>20th</Text> for payroll inclusion.
                          </>
                        ) : (
                          <>
                            Submit approved ESARF forms on or before the <Text style={styles.deadlineStrong}>5th</Text> and{' '}
                            <Text style={styles.deadlineStrong}>20th</Text> for payroll inclusion.
                          </>
                        )}
                      </Text>
                    </View>
                  </View>
                </ScrollView>
              </View>
            </View>
          </Modal>

          {/* Event Selection Modal (Apply ESARF only) */}
          {
            !isPreApprovedMode ? (
              <Modal
                visible={activeEventModalIndex !== null}
                transparent
                animationType="slide"
                onRequestClose={() => setActiveEventModalIndex(null)}
              >
                <View style={styles.eventModalOverlay}>
                  <Pressable
                    style={styles.eventModalBackdrop}
                    onPress={() => setActiveEventModalIndex(null)}
                  />
                  <View
                    style={[
                      styles.eventModalSheet,
                      { paddingBottom: Math.max(getSafeBottomInset(insets.bottom, 0), 16) },
                    ]}
                  >
                    <View style={styles.eventModalHandle} />
                    <View style={styles.eventModalHeader}>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={styles.eventModalTitle}>Select Event or Activity</Text>
                          {!network.isOnline && (
                            <View style={styles.eventOfflineBadge}>
                              <Text style={styles.eventOfflineBadgeText}>OFFLINE</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.eventModalSubtitle}>
                          {isPreApprovedMode
                            ? 'Select an upcoming or past event or activity for your Pre-approved OT.'
                            : 'Select an event or activity that you attended.'}
                        </Text>
                      </View>
                      <Pressable
                        style={styles.eventModalClose}
                        onPress={() => setActiveEventModalIndex(null)}
                        hitSlop={8}
                      >
                        <X size={20} color="#64748b" strokeWidth={2.4} />
                      </Pressable>
                    </View>

                    {/* Search Filter */}
                    <View style={styles.eventSearchBox}>
                      <Search size={16} color="#94a3b8" strokeWidth={2.2} />
                      <TextInput
                        style={styles.eventSearchInput}
                        placeholder="Search events or activities..."
                        placeholderTextColor="#94a3b8"
                        value={eventSearchQuery}
                        onChangeText={setEventSearchQuery}
                      />
                      {eventSearchQuery ? (
                        <Pressable onPress={() => setEventSearchQuery('')} hitSlop={6}>
                          <X size={15} color="#94a3b8" />
                        </Pressable>
                      ) : null}
                    </View>

                    {/* Event List */}
                    <ScrollView
                      style={styles.eventListScroll}
                      showsVerticalScrollIndicator={false}
                      keyboardShouldPersistTaps="handled"
                    >
                      {(() => {
                        const query = eventSearchQuery.trim().toLowerCase();
                        const filtered = availableEvents.filter((ev) => {
                          if (!query) return true;
                          return (
                            ev.title.toLowerCase().includes(query) ||
                            (ev.description || '').toLowerCase().includes(query) ||
                            (ev.location || '').toLowerCase().includes(query)
                          );
                        });

                        if (filtered.length === 0) {
                          return (
                            <View style={styles.eventEmptyState}>
                              <CalendarDays size={36} color="#cbd5e1" strokeWidth={1.8} />
                              <Text style={styles.eventEmptyTitle}>
                                {availableEvents.length === 0
                                  ? 'No Active Events or Activities'
                                  : 'No matching events found'}
                              </Text>
                              <Text style={styles.eventEmptySub}>
                                {availableEvents.length === 0
                                  ? (!network.isOnline
                                    ? 'No cached events found. Connect to internet once to cache active events.'
                                    : 'Events added by admin in the portal will appear here.')
                                  : 'Try searching with different keywords.'}
                              </Text>
                            </View>
                          );
                        }

                        const currentEntry = activeEventModalIndex !== null ? entries[activeEventModalIndex] : undefined;
                        const isEntryObAlone = isObAloneTransaction(currentEntry?.transaction);

                        // Sort: selectable events first, followed by disabled events
                        const sorted = [...filtered].sort((a, b) => {
                          const aClickable = isPreApprovedMode || isEntryObAlone ? true : isEventPassedOrDone(a);
                          const bClickable = isPreApprovedMode || isEntryObAlone ? true : isEventPassedOrDone(b);
                          if (aClickable && !bClickable) return -1;
                          if (!aClickable && bClickable) return 1;
                          return 0;
                        });

                        return sorted.map((ev) => {
                          const isEvent = ev.type?.toLowerCase() === 'event';
                          const isPassed = isEventPassedOrDone(ev);
                          const isClickable = isPreApprovedMode || isEntryObAlone ? true : isPassed;
                          const statusTagLabel = isPassed ? 'ALREADY ENDED' : 'UPCOMING';

                          return (
                            <Pressable
                              key={ev.id}
                              style={({ pressed }) => [
                                styles.eventCardItem,
                                !isClickable ? styles.eventCardItemDisabled : null,
                                pressed && isClickable ? styles.eventCardItemPressed : null,
                              ]}
                              onPress={() => {
                                if (!isClickable) {
                                  const title = 'Event Not Yet Ended';
                                  const message = 'In Apply ESARF, you cannot select events or activities ahead of time. You can only select events that have already passed or ended (unless the transaction type is OB alone). For upcoming events, please use Apply Pre-approved OT.';
                                  if (onToast) {
                                    onToast({ tone: 'warning', title, message });
                                  } else {
                                    platformAlert(title, message);
                                  }
                                  return;
                                }
                                if (activeEventModalIndex !== null) {
                                  handleSelectEvent(activeEventModalIndex, ev);
                                }
                              }}
                            >
                              <View style={styles.eventCardHeaderRow}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                                  <View
                                    style={[
                                      styles.eventTypeTag,
                                      isEvent
                                        ? styles.eventTypeTagEvent
                                        : styles.eventTypeTagActivity,
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.eventTypeText,
                                        isEvent
                                          ? styles.eventTypeTextEvent
                                          : styles.eventTypeTextActivity,
                                      ]}
                                    >
                                      {ev.type?.toUpperCase() || 'EVENT'}
                                    </Text>
                                  </View>
                                  {!isClickable ? (
                                    <View style={styles.eventStatusPillDisabled}>
                                      <Lock size={10} color="#64748b" strokeWidth={2.4} />
                                      <Text style={styles.eventStatusTextDisabled}>
                                        {statusTagLabel}
                                      </Text>
                                    </View>
                                  ) : null}
                                </View>
                                <View style={styles.eventHoursPill}>
                                  <Clock3 size={11} color={colors.brand.ink} strokeWidth={2.4} />
                                  <Text style={styles.eventHoursText}>
                                    {Number(ev.total_hours).toFixed(1)} hrs
                                  </Text>
                                </View>
                              </View>
                              <Text style={[styles.eventCardTitle, !isClickable ? styles.eventCardTitleDisabled : null]}>
                                {ev.title}
                              </Text>
                              {ev.description ? (
                                <Text style={[styles.eventCardDesc, !isClickable ? styles.eventCardDescDisabled : null]} numberOfLines={2}>
                                  {ev.description}
                                </Text>
                              ) : null}
                              <View style={styles.eventCardMetaRow}>
                                <View style={styles.eventCardMetaItem}>
                                  <CalendarDays size={13} color={!isClickable ? '#94a3b8' : '#64748b'} strokeWidth={2} />
                                  <Text style={[styles.eventCardMetaText, !isClickable ? styles.eventCardMetaTextDisabled : null]}>
                                    {ev.event_date}{ev.end_date && ev.end_date !== ev.event_date ? ` to ${ev.end_date}` : ''}
                                  </Text>
                                </View>
                                <View style={styles.eventCardMetaItem}>
                                  <Clock3 size={13} color={!isClickable ? '#94a3b8' : '#64748b'} strokeWidth={2} />
                                  <Text style={[styles.eventCardMetaText, !isClickable ? styles.eventCardMetaTextDisabled : null]}>
                                    {ev.time_from} - {ev.time_to}
                                  </Text>
                                </View>
                                {ev.location ? (
                                  <View style={styles.eventCardMetaItem}>
                                    <MapPin size={13} color={!isClickable ? '#94a3b8' : '#64748b'} strokeWidth={2} />
                                    <Text style={[styles.eventCardMetaText, !isClickable ? styles.eventCardMetaTextDisabled : null]} numberOfLines={1}>
                                      {ev.location}
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                            </Pressable>
                          );
                        });
                      })()}
                    </ScrollView>
                  </View>
                </View>
              </Modal>
            ) : null
          }

          {/* Approved Offset Request Selection Modal (for Use Offset Balance) */}
          {!isPreApprovedMode ? (
            <Modal
              visible={activeOffsetModalIndex !== null}
              transparent
              animationType="slide"
              onRequestClose={() => setActiveOffsetModalIndex(null)}
            >
              <View style={styles.eventModalOverlay}>
                <Pressable
                  style={styles.eventModalBackdrop}
                  onPress={() => setActiveOffsetModalIndex(null)}
                />
                <View
                  style={[
                    styles.eventModalSheet,
                    { paddingBottom: Math.max(getSafeBottomInset(insets.bottom, 0), 16) },
                  ]}
                >
                  <View style={styles.eventModalHandle} />
                  <View style={styles.eventModalHeader}>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={styles.eventModalTitle}>Select Approved Offset Request</Text>
                        {!network.isOnline && (
                          <View style={styles.eventOfflineBadge}>
                            <Text style={styles.eventOfflineBadgeText}>OFFLINE</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.eventModalSubtitle}>
                        Choose an approved offset request as your basis for Use Offset Balance.
                      </Text>
                    </View>
                    <Pressable
                      style={styles.eventModalClose}
                      onPress={() => setActiveOffsetModalIndex(null)}
                      hitSlop={8}
                    >
                      <X size={20} color="#64748b" strokeWidth={2.4} />
                    </Pressable>
                  </View>

                  <View style={styles.eventSearchBox}>
                    <Search size={16} color="#94a3b8" strokeWidth={2.2} />
                    <TextInput
                      style={styles.eventSearchInput}
                      placeholder="Search by reason, date, or type..."
                      placeholderTextColor="#94a3b8"
                      value={offsetSearchQuery}
                      onChangeText={setOffsetSearchQuery}
                    />
                    {offsetSearchQuery ? (
                      <Pressable onPress={() => setOffsetSearchQuery('')} hitSlop={6}>
                        <X size={15} color="#94a3b8" />
                      </Pressable>
                    ) : null}
                  </View>

                  <ScrollView
                    style={styles.eventListScroll}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                  >
                    {loadingOffsetRequests && approvedOffsetCredits.length === 0 ? (
                      <View style={styles.eventEmptyState}>
                        <ActivityIndicator size="small" color="#047857" />
                        <Text style={styles.eventEmptySub}>Loading approved offset requests...</Text>
                      </View>
                    ) : (() => {
                      const query = offsetSearchQuery.trim().toLowerCase();
                      const filtered = approvedOffsetCredits.filter((item) => {
                        if (!query) return true;
                        return (
                          (item.title || '').toLowerCase().includes(query) ||
                          (item.subtitle || '').toLowerCase().includes(query) ||
                          (item.reason || '').toLowerCase().includes(query) ||
                          (item.dateFrom || '').toLowerCase().includes(query) ||
                          (item.date || '').toLowerCase().includes(query)
                        );
                      });

                      if (filtered.length === 0) {
                        return (
                          <View style={styles.eventEmptyState}>
                            <Clock3 size={36} color="#cbd5e1" strokeWidth={1.8} />
                            <Text style={styles.eventEmptyTitle}>
                              {approvedOffsetCredits.length === 0
                                ? 'No Available Approved Offset Requests'
                                : 'No matching offset requests found'}
                            </Text>
                            <Text style={styles.eventEmptySub}>
                              {approvedOffsetCredits.length === 0
                                ? 'Only approved offset requests with remaining unused hours appear here.'
                                : 'Try searching with different keywords.'}
                            </Text>
                          </View>
                        );
                      }

                      const currentEntry = activeOffsetModalIndex !== null ? entries[activeOffsetModalIndex] : undefined;

                      return filtered.map((item) => {
                        const itemKey = getOffsetItemKey(item);
                        const allocatedElsewhere = entries.reduce((sum, e, idx) => {
                          if (idx === activeOffsetModalIndex) return sum;
                          if (!parseEntryTransactions(e.transaction).includes('use_offset')) return sum;
                          if (getEntryOffsetSourceKey(e) !== itemKey) return sum;
                          return sum + getEntryTotalHours(e);
                        }, 0);
                        const baseRemaining = item.remainingAmount ?? item.amount;
                        const effectiveRemaining = Math.max(0, Number((baseRemaining - allocatedElsewhere).toFixed(2)));
                        const isSelectable = effectiveRemaining > 0;
                        const isSelected = getEntryOffsetSourceKey(currentEntry) === itemKey;

                        const remainingRatio = item.amount > 0
                          ? Math.min(1, Math.max(0, effectiveRemaining / item.amount))
                          : 0;
                        const remainingColor = remainingRatio <= 0
                          ? '#ef4444'
                          : remainingRatio < 1
                            ? '#eab308'
                            : '#22c55e';
                        const expiryColor = !item.remainingDays || item.remainingDays <= 7
                          ? '#dc2626'
                          : item.remainingDays <= 30
                            ? '#d97706'
                            : '#15803d';
                        const expiryTint = !item.remainingDays || item.remainingDays <= 7
                          ? '#fef2f2'
                          : item.remainingDays <= 30
                            ? '#fffbeb'
                            : '#f0fdf4';

                        const formattedDate = (() => {
                          try {
                            const d = new Date(item.date);
                            if (Number.isNaN(d.getTime())) return item.date;
                            return new Intl.DateTimeFormat('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                            }).format(d);
                          } catch {
                            return item.date;
                          }
                        })();

                        const formattedExpiryDate = (() => {
                          if (!item.expiresAt) return '';
                          const d = new Date(item.expiresAt);
                          if (Number.isNaN(d.getTime())) return '';
                          return new Intl.DateTimeFormat('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          }).format(d);
                        })();

                        const cleanNote = (item.reason || '')
                          .replace(/\[Actual:\s*[\d.]+\s*hrs?\]\s*/gi, '')
                          .replace(/\[Proof:\s*[^\]]+\]\s*/gi, '')
                          .replace(/\[ProofTime:\s*[^\]]+\]\s*/gi, '')
                          .replace(/\[ProofLoc:\s*[^\]]+\]\s*/gi, '')
                          .replace(/\[ProofId:\s*[^\]]+\]\s*/gi, '')
                          .replace(/\[ProofSource:\s*[^\]]+\]\s*/gi, '')
                          .replace(/\[Store:\s*[^\]]+\]\s*/gi, '')
                          .replace(/\[Event:\s*[^\]]+\]\s*/gi, '')
                          .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
                          .replace(/\[Pre-?Approved(?::\s*[^\]]+)?\]\s*/gi, '')
                          .trim();
                        const isReasonExpanded = expandedOffsetReasonIds.has(item.id);
                        const isLongReason = cleanNote.length > 90;

                        const statusLower = (item.status || 'approved').toLowerCase().trim();
                        const statusLabel = statusLower.toUpperCase();

                        return (
                          <Pressable
                            key={item.id}
                            style={({ pressed }) => [
                              styles.offsetTxCard,
                              isSelected ? styles.offsetTxCardSelected : null,
                              !isSelectable ? styles.eventCardItemDisabled : null,
                              pressed && isSelectable ? styles.eventCardItemPressed : null,
                            ]}
                            onPress={() => {
                              if (!isSelectable) {
                                onToast?.({
                                  tone: 'warning',
                                  title: 'No Remaining Hours',
                                  message: 'All remaining hours on this approved offset request are already allocated to another entry.',
                                });
                                return;
                              }
                              if (activeOffsetModalIndex !== null) {
                                handleSelectOffsetRequest(activeOffsetModalIndex, item);
                              }
                            }}
                          >
                            {/* Top Row: Icon + Title + Amount */}
                            <View style={styles.offsetTxTopRow}>
                              <View style={styles.offsetTxLeftGroup}>
                                <View style={styles.offsetTxIconBadge}>
                                  <Plus size={14} color="#16a34a" strokeWidth={2.5} />
                                </View>
                                <View style={{ flex: 1 }}>
                                  <Text style={styles.offsetTxTitle} numberOfLines={1}>
                                    {item.title || 'Offset Earned'}
                                  </Text>
                                  <Text style={styles.offsetTxSubtitle} numberOfLines={1}>
                                    {item.subtitle || 'ESARF Offset Credit'}
                                  </Text>
                                </View>
                              </View>
                              <View style={{ alignItems: 'flex-end', marginLeft: 8 }}>
                                <Text style={styles.offsetTxAmount}>
                                  +{item.amount.toFixed(1)}h
                                </Text>
                              </View>
                            </View>

                            {/* Reason Box */}
                            {cleanNote ? (
                              <View style={styles.offsetReasonBox}>
                                <Text
                                  style={styles.offsetReasonText}
                                  numberOfLines={isLongReason && !isReasonExpanded ? 2 : undefined}
                                >
                                  “{cleanNote}”
                                </Text>
                                {isLongReason ? (
                                  <Pressable
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      setExpandedOffsetReasonIds((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(item.id)) next.delete(item.id);
                                        else next.add(item.id);
                                        return next;
                                      });
                                    }}
                                    hitSlop={6}
                                  >
                                    <Text style={styles.offsetReasonToggle}>
                                      {isReasonExpanded ? 'Show less' : 'Tap to expand'}
                                    </Text>
                                  </Pressable>
                                ) : null}
                              </View>
                            ) : null}

                            {/* Remaining & Expiry Box (matching Offset Balance History) */}
                            <View style={[styles.offsetExpiryBox, { backgroundColor: expiryTint, borderColor: `${expiryColor}33` }]}>
                              <View style={styles.offsetExpiryHeader}>
                                <CalendarDays size={13} color={expiryColor} strokeWidth={2.2} />
                                <Text style={[styles.offsetExpiryRemaining, { color: remainingColor }]}>
                                  {effectiveRemaining > 0
                                    ? `${effectiveRemaining.toFixed(1)}h remaining`
                                    : 'Credit fully allocated'}
                                  {allocatedElsewhere > 0 ? ` (${allocatedElsewhere.toFixed(1)}h used in other entry)` : ''}
                                </Text>
                              </View>
                              {formattedExpiryDate ? (
                                <Text style={[styles.offsetExpiryText, { color: expiryColor }]}>
                                  {item.remainingDays && item.remainingDays > 0
                                    ? `Expires on ${formattedExpiryDate} (${item.remainingDays} days left)`
                                    : `Expires on ${formattedExpiryDate}`}
                                </Text>
                              ) : null}
                              <View style={styles.offsetExpiryTrack}>
                                <View
                                  style={[
                                    styles.offsetExpiryFill,
                                    {
                                      width: `${Math.round((remainingRatio <= 0 ? 1 : remainingRatio) * 100)}%`,
                                      backgroundColor: remainingColor,
                                    },
                                  ]}
                                />
                              </View>
                            </View>

                            {/* Footer Row: Date & Status Pill */}
                            <View style={styles.offsetTxFooterRow}>
                              <Text style={styles.offsetTxDate}>{formattedDate}</Text>
                              <View style={styles.offsetStatusApproved}>
                                <CheckCircle2 size={11} color="#047857" strokeWidth={2.4} />
                                <Text style={styles.offsetStatusTextApproved}>{statusLabel}</Text>
                              </View>
                            </View>
                          </Pressable>
                        );
                      });
                    })()}
                  </ScrollView>
                </View>
              </View>
            </Modal>
          ) : null}

          <StoreDutyModal
            visible={storeDutyEntryIndex !== null}
            selectedStoreId={
              storeDutyEntryIndex !== null ? entries[storeDutyEntryIndex]?.dutyStoreId || null : null
            }
            userCompanyName={profileCompanyName}
            userStoreName={profileStoreName}
            isOnline={isOnline}
            subtitle={
              storeDutyEntryIndex !== null
                ? `Request #${storeDutyEntryIndex + 1} • Select the store where you had your duty.`
                : undefined
            }
            onSelectStore={handleSelectStoreDuty}
            onClearStore={() => handleClearStoreDuty()}
            onClose={() => setStoreDutyEntryIndex(null)}
          />

        </ScrollView>
      </KeyboardAvoidingView>
      <ActiveReviewLockModal
        visible={Boolean(activeLockInfo)}
        approverName={activeLockInfo?.approverName}
        approverPosition={activeLockInfo?.approverPosition}
        onClose={() => setActiveLockInfo(null)}
      />
    </View>
  );
}

const preApprovedSubmissionNotes = [
  {
    title: 'Flexible Date Filing',
    description: 'Pre-approved OT can be filed ahead of time for today or a future date, as well as for previous dates if you forgot to apply beforehand.',
  },
  {
    title: 'Overtime (OT) Only',
    description: 'Only Overtime (OT) is available in Apply Pre-approved OT. Photo proof is not required when submitting a Pre-approved OT request.',
  },
  {
    title: 'Approver Pre-Approval',
    description: 'Your request is routed to your immediate approver/manager for pre-approval. Once an approver approves or is actively viewing it, editing is locked.',
  },
  {
    title: 'Screenshot Once Approved',
    description: 'After your Pre-approved OT request is approved, open it in the Requests tab and take a screenshot of the approved request.',
  },
  {
    title: 'File Actual OT in Apply ESARF',
    description: 'Once you have rendered the overtime, go to Apply ESARF, file Overtime (OT) with your actual worked hours, and attach the approved Pre-approved OT screenshot.',
  },
  {
    title: 'Overnight & Lunch Break',
    description: 'Overnight overtime crossing midnight must be recorded under its shift start date. 12:00 PM to 1:00 PM is designated lunch break time and is excluded from worked hours.',
  },
];

const submissionNotes = [
  {
    title: 'Transaction Types',
    description: 'Select the appropriate transaction type: Undertime (UT), Overtime (OT), Failure to In/Out (FIO), Official Business (OB), OT for Offset, or Use Offset Balance.',
  },
  {
    title: 'Failure to In/Out (FIO)',
    description: 'Record only the specific punch missed (time-in or time-out). Do not file FIO for punches that were already registered on the biometric system.',
  },
  {
    title: 'Overtime & Overnight Shifts',
    description: 'Overnight overtime crossing midnight must be recorded under its shift start date or actual working hours. Managerial overtime follows company policy.',
  },
  {
    title: 'OT for Offset & Use Offset Balance',
    description:
      'The minimum offsetable hours is 4.00 hours (half day, 4.00 hrs credited) or 8.00 hours (whole day, 8.00 hrs credited). If duration exceeds 4 hours (e.g. 5, 6, 7 hrs), only 4.00 hrs will be credited. If duration exceeds 8 hours (e.g. 9+ hrs), only 8.00 hrs will be credited. When using offset, ensure your current balance is sufficient to cover the requested duration.',
  },
  {
    title: 'Regular Schedule & Lunch Break',
    description: 'Official working hours for a regular schedule are 8.00 hours. 12:00 PM to 1:00 PM is designated lunch break time and is not counted towards worked hours.',
  },
  {
    title: 'Automatic Split',
    description: 'If regular entries and Use Offset Balance entries are combined in one form, the system automatically splits them into separate requests for approval routing.',
  },
  {
    title: 'Approval & Lock Protection',
    description: 'All entries require review and approval from your supervisor. Requests are temporarily locked from editing while an approver is actively viewing them.',
  },
];

function getSelectSheet(
  activeSelect: 'schedule' | 'day_off' | 'payroll_class' | null,
  schedule: string,
  dayOff: string,
  payrollClass: string,
) {
  if (activeSelect === 'schedule') {
    return { title: 'Select schedule', value: schedule, options: [...scheduleOptions, 'Custom schedule...'] };
  }
  if (activeSelect === 'day_off') {
    return { title: 'Select day off', value: dayOff, options: dayOffOptions };
  }
  if (activeSelect === 'payroll_class') {
    return { title: 'Select payroll class', value: payrollClass, options: payrollClassOptions };
  }
  return null;
}

function parseScheduleToTimes(scheduleText: string): { startTime: string; endTime: string } {
  const DEFAULT_START = '09:00';
  const DEFAULT_END = '18:00';
  if (!scheduleText || scheduleText === NO_SCHEDULE_LABEL) {
    return { startTime: DEFAULT_START, endTime: DEFAULT_END };
  }
  const parts = scheduleText.split('-');
  if (parts.length !== 2) {
    return { startTime: DEFAULT_START, endTime: DEFAULT_END };
  }
  const startMin = parse12HourToken(parts[0]);
  const endMin = parse12HourToken(parts[1]);
  if (startMin === null || endMin === null) {
    return { startTime: DEFAULT_START, endTime: DEFAULT_END };
  }
  const startH = String(Math.floor(startMin / 60)).padStart(2, '0');
  const startM = String(startMin % 60).padStart(2, '0');
  const endH = String(Math.floor((endMin % (24 * 60)) / 60)).padStart(2, '0');
  const endM = String(endMin % 60).padStart(2, '0');
  return { startTime: `${startH}:${startM}`, endTime: `${endH}:${endM}` };
}

function getCustomSchedulePreview(startTime: string, endTime: string): string {
  const formattedStart = formatTimeDisplay(startTime);
  const formattedEnd = formatTimeDisplay(endTime);
  return normalizeSchedule(`${formattedStart} - ${formattedEnd}`);
}

function parseEntryTransactions(transactionStr?: string | null): string[] {
  if (!transactionStr) return [];
  return transactionStr.split(',').map((s) => s.trim()).filter(Boolean);
}

function parseTransactionStringToKeys(rawStr?: string | null, requestTypeCode?: string | null): string {
  if (!rawStr || !rawStr.trim()) {
    if (requestTypeCode === 'offset_earn') return 'offset';
    if (requestTypeCode === 'use_offset') return 'use_offset';
    if (requestTypeCode === 'overtime') return 'ot';
    return '';
  }

  const parts = rawStr.split(/[,/]+/).map((s) => s.trim()).filter(Boolean);
  const matchedKeys: string[] = [];

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (
      lower === 'use_offset' ||
      lower === 'use offset' ||
      lower.includes('use offset') ||
      lower.includes('use offset balance')
    ) {
      if (!matchedKeys.includes('use_offset')) matchedKeys.push('use_offset');
    } else if (lower.includes('ot for offset') || lower.includes('offset')) {
      if (!matchedKeys.includes('offset')) matchedKeys.push('offset');
    } else if (lower.includes('undertime') || lower === 'ut' || lower.includes('(ut)')) {
      if (!matchedKeys.includes('ut')) matchedKeys.push('ut');
    } else if (lower.includes('overtime') || lower === 'ot' || lower.includes('(ot)')) {
      if (!matchedKeys.includes('ot')) matchedKeys.push('ot');
    } else if (lower.includes('failure') || lower.includes('punch') || lower === 'fio' || lower.includes('(fio)')) {
      if (!matchedKeys.includes('fio')) matchedKeys.push('fio');
    } else if (lower.includes('official') || lower.includes('business') || lower === 'ob' || lower.includes('(ob)')) {
      if (!matchedKeys.includes('ob')) matchedKeys.push('ob');
    }
  }

  if (matchedKeys.length > 0) {
    return matchedKeys.join(',');
  }

  if (requestTypeCode === 'offset_earn') return 'offset';
  if (requestTypeCode === 'use_offset') return 'use_offset';
  if (requestTypeCode === 'overtime') return 'ot';

  return rawStr;
}

function getConflictingTransactions(key: string) {
  return exclusiveTransactionGroups
    .filter((group) => group.includes(key))
    .flat()
    .filter((item) => item !== key);
}

function isTransactionDisabled(key: string, selectedKeys: string[]) {
  return selectedKeys.some((selectedKey) => getConflictingTransactions(selectedKey).includes(key));
}

export function isOvertimeAllowedForPayroll(
  payrollClass: string,
  options?: { dateHired?: string | null; employeeType?: string | null },
): boolean {
  const normalized = payrollClass.trim().toLowerCase();
  if (normalized === 'managerial') {
    return false;
  }
  if (normalized === 'admin') {
    if (options?.dateHired) {
      const reached = hasReachedSixMonths(options.dateHired);
      return !reached;
    }
    if (options?.employeeType) {
      const normType = options.employeeType.trim().toLowerCase();
      if (normType === 'probationary' || normType === 'trainee') {
        return true;
      }
      if (normType === 'regular') {
        return false;
      }
    }
    return false;
  }
  return true;
}

export function getOvertimeDisabledMessage(payrollClass: string): string {
  const normalized = payrollClass.trim().toLowerCase();
  if (normalized === 'admin') {
    return 'Overtime is disabled for Admin employees with 6 months or more of service.';
  }
  return 'Overtime is disabled for Managerial class.';
}

export function isOffsetAllowedForPayroll(
  _payrollClass: string,
  _options?: { dateHired?: string | null; employeeType?: string | null },
): boolean {
  // Rank and File employees may earn Offset regardless of tenure or
  // employee type. The eligibility restriction here applies only to OT.
  return true;
}

export function getOffsetDisabledMessage(payrollClass: string): string {
  const normalized = payrollClass.trim().toLowerCase();
  if (normalized === 'rank and file') {
    return 'Offset is disabled for Rank and File employees with 6 months or more of service.';
  }
  return 'Offset is disabled for this payroll class.';
}

function validateForm({
  schedule,
  dayOff,
  payrollClass,
  transactions,
  dateFrom,
  dateTo,
  timeFrom,
  timeTo,
  totalHours,
  offsetBalance,
  reason,
  scheduleContextError,
}: {
  schedule: string;
  dayOff: string;
  payrollClass: string;
  transactions: string[];
  dateFrom: string;
  dateTo: string;
  timeFrom: string;
  timeTo: string;
  totalHours: number;
  offsetBalance: number;
  reason: string;
  scheduleContextError: string;
}) {
  const errors: Partial<Record<ValidationKey, string>> = {};

  if (scheduleContextError) {
    errors.schedule = scheduleContextError;
  }
  if (!isValidScheduleValue(schedule)) errors.schedule = 'Schedule is required.';
  if (!isValidDayOffValue(dayOff)) errors.dayOff = 'Day off is required.';
  if (!payrollClassOptions.includes(payrollClass)) errors.payrollClass = 'Payroll class is required.';
  if (!isOvertimeAllowedForPayroll(payrollClass) && transactions.includes('ot')) {
    errors.transactions = getOvertimeDisabledMessage(payrollClass);
  }
  if (!isOffsetAllowedForPayroll(payrollClass) && transactions.includes('offset')) {
    errors.transactions = getOffsetDisabledMessage(payrollClass);
  }
  if (!transactions.length) errors.transactions = 'Select at least one transaction.';
  if (!dateFrom) errors.dateFrom = 'Date From is required.';
  if (!dateTo) errors.dateTo = 'Date To is required.';
  if (dateFrom && dateTo) {
    const diff = getDaysBetweenYMD(dateFrom, dateTo);
    if (diff < 0) {
      errors.dateTo = 'Date To cannot be earlier than Date From';
    } else if (transactions.includes('use_offset')) {
      if (diff > 0) {
        errors.dateTo = 'Each Use Offset Balance entry applies to a single day (4.00 hrs or 8.00 hrs). To apply for consecutive dates, add another request.';
      }
    } else if (diff > 1) {
      errors.dateTo = 'Date range can only be for a single day or two consecutive days.';
    }
  }
  if (!timeFrom) errors.timeFrom = 'Time From is required.';
  if (!timeTo) errors.timeTo = 'Time To is required.';
  if (transactions.includes('use_offset')) {
    const warning = getUseOffsetValidationWarning(totalHours);
    if (warning) {
      errors.totalHours = warning;
    } else if (totalHours > offsetBalance) {
      errors.totalHours = `Use Offset Balance cannot exceed your ${offsetBalance.toFixed(2)} hour offset balance.`;
    }
  }
  if (transactions.includes('offset') && totalHours < MIN_OFFSETABLE_HOURS) {
    errors.totalHours = `The minimum OT for Offset hours for a regular employee is ${MIN_OFFSETABLE_HOURS.toFixed(2)} hours (half day, currently ${totalHours.toFixed(2)} hrs).`;
  }
  if (!reason.trim()) errors.reason = 'Reason is required.';

  return errors;
}

function getValidationErrorMessage(errors: Partial<Record<ValidationKey, string>>) {
  return (
    errors.schedule ||
    errors.dayOff ||
    errors.payrollClass ||
    errors.transactions ||
    errors.dateFrom ||
    errors.dateTo ||
    errors.timeFrom ||
    errors.timeTo ||
    errors.totalHours ||
    errors.reason ||
    'Please complete all required fields.'
  );
}

function isValidScheduleValue(value: string) {
  return value === NO_SCHEDULE_LABEL || Boolean(parseScheduleLabel(value));
}

function isValidDayOffValue(value: string) {
  if (!value || value === NO_DAY_OFF_LABEL) {
    return value === NO_DAY_OFF_LABEL;
  }
  return parseDayOffList(value).length > 0 || dayOffOptions.includes(value);
}

function normalizeDepartmentName(value?: string | null) {
  return value?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
}

function formatOperationsScopeLabel(departmentName?: string | null, storeName?: string | null) {
  const department = departmentName?.trim().replace(/\s+/g, ' ') || 'Operations';
  const store = storeName?.trim().replace(/\s+/g, ' ');
  return [department, store].filter(Boolean).join(' | ').toUpperCase();
}

function getWeekdayShortLabel(dateValue: string) {
  const [year, month, day] = dateValue.split('-').map(Number);
  if (!year || !month || !day) {
    return NO_DAY_OFF_LABEL;
  }
  return new Date(year, month - 1, day).toLocaleDateString('en-US', { weekday: 'short' });
}

function formatFlexibleScheduleLabel(fromTime?: string | null, toTime?: string | null) {
  if (!fromTime || !toTime) {
    return NO_SCHEDULE_LABEL;
  }
  return `${formatTimeDisplay(fromTime)} - ${formatTimeDisplay(toTime)}`;
}

function parseScheduleLabel(value: string) {
  return value.trim().match(/^\d{1,2}(?::\d{2})?\s?(AM|PM)\s-\s\d{1,2}(?::\d{2})?\s?(AM|PM)$/i);
}

function normalizeSchedule(value?: string | null): string {
  if (!value) return NO_SCHEDULE_LABEL;
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'no schedule' || lower === 'no_schedule' || lower === '') {
    return NO_SCHEDULE_LABEL;
  }
  const match = trimmed.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*-\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (match) {
    const startHour = match[1];
    const startMin = match[2] || '00';
    const startAmPm = match[3].toUpperCase();
    const endHour = match[4];
    const endMin = match[5] || '00';
    const endAmPm = match[6].toUpperCase();
    return `${startHour}:${startMin}${startAmPm} - ${endHour}:${endMin}${endAmPm}`;
  }
  return trimmed;
}

function normalizeDayOff(value?: string | null): string {
  if (!value) return NO_DAY_OFF_LABEL;
  const trimmed = value.trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'NO DAY OFF' || upper === 'NO_DAY_OFF' || upper === '' || upper === 'NONE') {
    return NO_DAY_OFF_LABEL;
  }
  const parsed = parseDayOffList(trimmed);
  if (parsed.length > 0) {
    return parsed.join(', ');
  }
  return trimmed;
}

function getScheduleContextError({
  dateFrom,
  schedule,
  dayOff,
  isOperationsDepartment,
}: {
  dateFrom: string;
  schedule: string;
  dayOff: string;
  isOperationsDepartment: boolean;
}) {
  if (!dateFrom) {
    return '';
  }

  const hasSchedule = schedule !== NO_SCHEDULE_LABEL && isValidScheduleValue(schedule);
  const hasDayOff = dayOff !== NO_DAY_OFF_LABEL && isValidDayOffValue(dayOff);
  if (hasSchedule || hasDayOff) {
    return '';
  }

  return isOperationsDepartment
    ? 'No schedule found for this date.'
    : 'No schedule found on your profile.';
}

function getFirstInvalidSection(errors: Partial<Record<ValidationKey, string>>): SectionKey | null {
  if (errors.transactions) return 'transactions';
  if (errors.schedule || errors.dayOff || errors.payrollClass) {
    return 'request';
  }
  if (
    errors.dateFrom ||
    errors.dateTo ||
    errors.timeFrom ||
    errors.timeTo ||
    errors.totalHours ||
    errors.reason
  ) {
    return 'datetime';
  }
  return null;
}

function hasSectionError(errors: Partial<Record<ValidationKey, string>>, section: SectionKey) {
  return getFirstInvalidSection(
    section === 'request'
      ? { schedule: errors.schedule, dayOff: errors.dayOff, payrollClass: errors.payrollClass }
      : section === 'transactions'
        ? { transactions: errors.transactions }
        : {
          dateFrom: errors.dateFrom,
          dateTo: errors.dateTo,
          timeFrom: errors.timeFrom,
          timeTo: errors.timeTo,
          totalHours: errors.totalHours,
          reason: errors.reason,
        },
  ) !== null;
}

function Section({
  number,
  title,
  icon,
  children,
  invalid = false,
  onLayoutY,
}: {
  number: string;
  title: string;
  icon: ReactNode;
  children: ReactNode;
  invalid?: boolean;
  onLayoutY?: (y: number) => void;
}) {
  return (
    <View
      style={[styles.section, invalid ? styles.sectionInvalid : null]}
      onLayout={(event) => onLayoutY?.(event.nativeEvent.layout.y)}
    >
      <View style={styles.sectionHeader}>
        <View style={styles.sectionNumber}>
          <Text style={styles.sectionNumberText}>{number}</Text>
        </View>
        <View style={styles.sectionTitleWrap}>
          {icon}
          <Text style={styles.sectionTitle}>{title}</Text>
        </View>
      </View>
      {children}
    </View>
  );
}

function FieldLabel({ label }: { label: string }) {
  return <Text style={styles.fieldLabel}>{label}</Text>;
}


function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  icon,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  icon?: ReactNode;
  keyboardType?: 'default' | 'decimal-pad';
}) {
  return (
    <View style={styles.textFieldWrap}>
      <FieldLabel label={label} />
      <View style={styles.inputShell}>
        {icon}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#94a3b8"
          keyboardType={keyboardType}
          style={styles.textInput}
        />
        {icon ? <ChevronDown size={16} color="#94a3b8" strokeWidth={2.4} /> : null}
      </View>
    </View>
  );
}

function PickerButton({
  label,
  value,
  placeholder,
  onPress,
  disabled = false,
  webValue,
  onWebChange,
  type = 'date',
  error,
}: {
  label: string;
  value: string;
  placeholder: string;
  onPress: () => void;
  disabled?: boolean;
  webValue?: string;
  onWebChange?: (value: string) => void;
  type?: 'date' | 'time';
  error?: string;
}) {
  const useWebNativeDate = Platform.OS === 'web' && onWebChange && !disabled;

  return (
    <View style={styles.textFieldWrap}>
      <FieldLabel label={label} />
      <Pressable disabled={disabled} style={[styles.selectButton, disabled ? styles.selectButtonDisabled : null, error ? styles.inputError : null]} onPress={useWebNativeDate ? undefined : onPress}>
        <Text style={[styles.selectButtonText, disabled ? styles.selectButtonTextDisabled : null, !value ? styles.placeholderText : null]}>{value || placeholder}</Text>
        {disabled ? null : <ChevronDown size={16} color={error ? colors.semantic.danger : '#94a3b8'} strokeWidth={2.4} />}
        {useWebNativeDate ? <WebNativeDateInput value={webValue ?? ''} label={label} onChange={onWebChange} type={type} /> : null}
      </Pressable>
      {error ? <Text style={styles.fieldError}>{error}</Text> : null}
    </View>
  );
}

function formatDateDisplay(value: string) {
  if (!value) {
    return '';
  }
  const [year, month, day] = value.split('-');
  if (!year || !month || !day) {
    return value;
  }
  return `${month}/${day}/${year}`;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    maxWidth: '100%',
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  keyboardAvoider: {
    flex: 1,
    width: '100%',
    maxWidth: '100%',
  },
  scroll: {
    flexGrow: 1,
    width: '100%',
    maxWidth: '100%',
    padding: spacing.md,
    paddingBottom: spacing.xl,
  },
  header: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
  },
  notesButton: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 21,
    lineHeight: 26,
    color: colors.text,
    fontWeight: fontWeights.heavy,
  },
  section: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    marginBottom: spacing.md,
  },
  scheduleCard: {
    width: '100%',
    maxWidth: '100%',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  scheduleCardInvalid: {
    borderColor: colors.semantic.danger,
  },
  scheduleCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: spacing.md,
  },
  scheduleCardTitle: {
    color: '#0f172a',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: fontWeights.heavy,
  },
  scheduleFieldGroup: {
    marginBottom: spacing.md,
  },
  scheduleFieldLabel: {
    color: '#0f172a',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.heavy,
    marginBottom: 6,
  },
  scheduleInputBox: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    gap: 8,
  },
  scheduleInputText: {
    flex: 1,
    color: '#334155',
    fontSize: 14,
    fontWeight: fontWeights.bold,
  },
  scheduleIconButton: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scheduleTwoColumnRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  scheduleColumnField: {
    flex: 1,
  },
  entriesSectionContainer: {
    marginBottom: spacing.md,
  },
  entriesSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
    paddingHorizontal: 2,
  },
  entriesSectionTitle: {
    color: '#0f172a',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: fontWeights.heavy,
  },
  addEntryButton: {
    width: 32,
    height: 32,
    borderRadius: 6,
    backgroundColor: '#eab308',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addEntryBelowButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#eab308',
    backgroundColor: 'rgba(234, 179, 8, 0.08)',
    marginTop: 4,
    marginBottom: spacing.sm,
  },
  addEntryBelowButtonPressed: {
    backgroundColor: 'rgba(234, 179, 8, 0.18)',
    transform: [{ scale: 0.99 }],
  },
  addEntryBelowIcon: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#eab308',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addEntryBelowText: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  entryCard: {
    width: '100%',
    maxWidth: '100%',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  entryCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: spacing.md,
  },
  entryBadge: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#eab308',
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryBadgeText: {
    color: '#0f172a',
    fontSize: 13,
    fontWeight: fontWeights.heavy,
  },
  entryCardTitle: {
    flex: 1,
    color: '#0f172a',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: fontWeights.heavy,
  },
  deleteEntryButton: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: '#fef2f2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  underlineRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.md,
    width: '100%',
    maxWidth: '100%',
  },
  underlineField: {
    flex: 1,
    minWidth: 0,
  },
  underlineFieldFull: {
    marginBottom: spacing.md,
    width: '100%',
    maxWidth: '100%',
  },
  underlineBox: {
    borderBottomWidth: 1.5,
    borderBottomColor: '#cbd5e1',
    paddingVertical: 6,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  useOffsetPresetRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: -4,
    marginBottom: spacing.md,
  },
  useOffsetPresetBtn: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  useOffsetPresetBtnActive: {
    backgroundColor: '#eff6ff',
    borderColor: '#93c5fd',
  },
  useOffsetPresetBtnText: {
    fontSize: 12,
    fontWeight: fontWeights.medium,
    color: '#475569',
  },
  useOffsetPresetBtnTextActive: {
    color: '#1d4ed8',
    fontWeight: fontWeights.bold,
  },
  underlineText: {
    flex: 1,
    color: '#0f172a',
    fontSize: 14,
    fontWeight: fontWeights.bold,
  },
  underlineTextPlaceholder: {
    color: '#94a3b8',
    fontWeight: 'normal',
  },
  underlineLabel: {
    color: '#334155',
    fontSize: 11,
    lineHeight: 16,
    fontWeight: fontWeights.heavy,
    marginTop: 4,
  },
  addBreakTimeBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderStyle: 'dashed',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 6,
    marginBottom: 8,
  },
  addBreakTimeBtnLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  addBreakTimeBtnText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#1e293b',
  },
  addBreakTimeBtnOptional: {
    fontSize: 12,
    fontWeight: fontWeights.medium,
    color: '#64748b',
  },
  breakTimeCard: {
    width: '100%',
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 12,
    marginTop: 6,
    marginBottom: 8,
  },
  breakTimeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  breakTimeCardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  breakTimeCardTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  breakTimeOptionalBadge: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  breakTimeOptionalBadgeText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#64748b',
  },
  breakTimeClearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  breakTimeClearBtnText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#64748b',
  },
  breakTimeCardSubtitle: {
    fontSize: 11,
    color: '#64748b',
    marginBottom: 10,
    lineHeight: 15,
  },
  breakTimeInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  breakTimeField: {
    flex: 1,
  },
  breakTimeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 40,
  },
  breakTimeBoxText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  breakTimeBoxPlaceholder: {
    color: '#94a3b8',
    fontWeight: 'normal',
  },
  breakTimeFieldLabel: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#64748b',
    marginTop: 3,
  },
  breakTimeDeductionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: '#f1f5f9',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  breakTimeDeductionBannerText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#334155',
  },
  breakTimeIncompleteHint: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 6,
    fontStyle: 'italic',
  },
  reasonFieldWrap: {
    width: '100%',
    maxWidth: '100%',
    marginTop: 2,
    marginBottom: spacing.xs,
  },
  reasonFieldLabel: {
    color: '#334155',
    fontSize: 11,
    lineHeight: 16,
    fontWeight: fontWeights.heavy,
    marginBottom: 4,
  },
  reasonTextArea: {
    width: '100%',
    maxWidth: '100%',
    minHeight: 74,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
    color: '#0f172a',
    fontSize: Platform.OS === 'web' ? 16 : 14,
    lineHeight: Platform.OS === 'web' ? 22 : 20,
    fontWeight: 'normal',
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: 'top',
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none', outlineWidth: 0 } as any) : {}),
  },
  underlineTextInput: {
    borderBottomWidth: 1.5,
    borderBottomColor: '#cbd5e1',
    paddingVertical: 4,
    minHeight: 38,
    color: '#0f172a',
    fontSize: 14,
    fontWeight: fontWeights.bold,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none', outlineWidth: 0 } as any) : {}),
  },
  sectionInvalid: {
    borderColor: 'rgba(220, 38, 38, 0.42)',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: spacing.lg,
  },
  sectionNumber: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: colors.brand.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionNumberText: {
    color: colors.brand.ink,
    fontSize: 13,
    fontWeight: fontWeights.heavy,
  },
  sectionTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: fontWeights.heavy,
  },
  fieldLabel: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.bold,
    marginBottom: 8,
  },
  helperText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: spacing.md,
  },
  operationsScope: {
    minHeight: 34,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#fde68a',
    backgroundColor: '#fffbeb',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  operationsScopeText: {
    color: colors.brand.ink,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.heavy,
  },
  scheduleNotice: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    backgroundColor: '#eff6ff',
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    marginBottom: spacing.md,
  },
  scheduleNoticeError: {
    borderColor: '#fecaca',
    backgroundColor: '#fef2f2',
  },
  scheduleNoticeText: {
    color: colors.primary,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.bold,
  },
  scheduleNoticeTextError: {
    color: colors.semantic.danger,
  },
  transactionGrid: {
    gap: 10,
  },
  transactionOption: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#f8fafc',
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  transactionOptionActive: {
    borderColor: 'rgba(234, 179, 8, 0.55)',
    backgroundColor: '#fffbeb',
  },
  transactionOptionDisabled: {
    opacity: 0.45,
    backgroundColor: '#f1f5f9',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  checkboxActive: {
    backgroundColor: colors.brand.gold,
    borderColor: colors.brand.goldStrong,
  },
  transactionLabel: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: fontWeights.bold,
  },
  transactionLabelActive: {
    color: '#92400e',
  },
  transactionLabelDisabled: {
    color: '#94a3b8',
  },
  twoColumn: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: 2,
  },
  textFieldWrap: {
    flex: 1,
  },
  selectButton: {
    position: 'relative',
    minHeight: 48,
    borderRadius: radius.md,
    borderColor: colors.border,
    borderWidth: 1,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  selectButtonText: {
    flex: 1,
    color: colors.text,
    fontSize: 15,
    fontWeight: fontWeights.bold,
  },
  selectButtonDisabled: {
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
  },
  selectButtonTextDisabled: {
    color: '#475569',
  },
  placeholderText: {
    color: '#94a3b8',
  },
  inputError: {
    borderColor: colors.semantic.danger,
    backgroundColor: '#fff7f7',
  },
  fieldError: {
    color: colors.semantic.danger,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: fontWeights.bold,
    marginTop: 6,
    marginBottom: spacing.sm,
  },
  reasonFieldError: {
    color: colors.semantic.danger,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: fontWeights.bold,
    marginTop: 8,
    marginBottom: spacing.xs,
  },
  inputShell: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    marginBottom: spacing.sm,
  },
  textInput: {
    flex: 1,
    color: colors.text,
    fontSize: Platform.OS === 'web' ? 16 : 15,
    paddingVertical: 0,
    minWidth: 0,
  },
  reasonInput: {
    minHeight: 112,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.md,
    marginBottom: spacing.sm,
    color: colors.text,
    fontSize: Platform.OS === 'web' ? 16 : 15,
    lineHeight: Platform.OS === 'web' ? 22 : 21,
    textAlignVertical: 'top',
  },
  disabledInput: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#f1f5f9',
    justifyContent: 'center',
    paddingHorizontal: 12,
    marginBottom: spacing.md,
  },
  disabledInputText: {
    color: colors.muted,
    fontSize: 15,
    fontWeight: fontWeights.bold,
  },
  offsetBalancePanel: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    backgroundColor: '#eff6ff',
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  offsetBalancePanelInvalid: {
    borderColor: 'rgba(220, 38, 38, 0.42)',
    backgroundColor: '#fff7f7',
  },
  offsetBalanceLabel: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: fontWeights.bold,
    textTransform: 'uppercase',
  },
  offsetBalanceValue: {
    color: colors.text,
    fontSize: 20,
    lineHeight: 25,
    fontWeight: fontWeights.heavy,
    marginTop: 2,
  },
  offsetBalanceHint: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
    marginTop: 3,
  },
  saveDraftButton: {
    marginTop: spacing.md,
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveDraftText: {
    color: colors.primary,
    fontSize: 14,
    fontWeight: fontWeights.heavy,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  cancelButton: {
    flex: 1,
    minHeight: 50,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: fontWeights.heavy,
  },
  submitButton: {
    flex: 1,
    minHeight: 50,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitButtonDisabled: {
    opacity: 0.68,
  },
  submitText: {
    color: colors.surface,
    fontSize: 14,
    fontWeight: fontWeights.heavy,
  },
  submitStatus: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.bold,
    marginTop: spacing.sm,
  },
  submitStatusContainer: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  submitStatusText: {
    flex: 1,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.bold,
  },
  submitStatusWarning: {
    color: '#d97706',
  },
  submitStatusError: {
    color: '#dc2626',
  },
  reloadFallbackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#f1f5f9',
    borderColor: '#cbd5e1',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.sm,
  },
  reloadFallbackText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.35)',
    justifyContent: 'flex-end',
  },
  modalDismissArea: {
    flex: 1,
  },
  iosPickerPanel: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  iosPickerActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  iosPickerCancel: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iosPickerDone: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#cbd5e1',
    marginBottom: spacing.sm,
  },
  sheetTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: fontWeights.heavy,
    marginBottom: spacing.sm,
  },
  optionRow: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    marginBottom: 6,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#eef2f7',
  },
  optionRowActive: {
    backgroundColor: '#fffbeb',
    borderColor: 'rgba(234, 179, 8, 0.4)',
  },
  optionText: {
    flex: 1,
    color: colors.text,
    fontSize: 15,
    fontWeight: fontWeights.bold,
  },
  optionTextActive: {
    color: '#92400e',
  },
  dayOffHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  sheetSubtitle: {
    fontSize: 13,
    color: colors.muted,
  },
  clearDayOffText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: colors.primary,
  },
  dayOffOptionRow: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    marginBottom: 6,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#eef2f7',
  },
  dayOffOptionRowActive: {
    backgroundColor: '#fffbeb',
    borderColor: 'rgba(234, 179, 8, 0.4)',
  },
  dayOffDoneButton: {
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  sheetCancelButton: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xs,
  },
  notesBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.md,
  },
  notesPanel: {
    width: '100%',
    maxWidth: 430,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  notesHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  notesHeaderText: {
    flex: 1,
    minWidth: 0,
  },
  notesTitle: {
    color: colors.text,
    fontSize: 20,
    lineHeight: 25,
    fontWeight: fontWeights.heavy,
  },
  notesSubtitle: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 20,
    marginTop: 2,
  },
  notesCloseButton: {
    width: 34,
    height: 34,
    flexShrink: 0,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notesListScroll: {
    maxHeight: 480,
  },
  notesList: {
    gap: 0,
    paddingTop: 4,
  },
  timelineNoteContent: {
    flex: 1,
    paddingBottom: 14,
  },
  timelineNoteTitle: {
    color: '#0f172a',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.heavy,
    marginBottom: 2,
  },
  timelineNoteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    minHeight: 38,
  },
  timelineMarkerColumn: {
    width: 18,
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  timelineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
    marginTop: 5,
  },
  timelineLine: {
    flex: 1,
    width: 1,
    backgroundColor: '#bfdbfe',
    marginTop: 3,
  },
  timelineNoteText: {
    flex: 1,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
    paddingBottom: 13,
  },
  deadlineNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fde68a',
    backgroundColor: '#fffbeb',
    padding: spacing.md,
    marginTop: spacing.sm,
  },
  deadlineNoteText: {
    flex: 1,
    color: '#b45309',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
  },
  deadlineStrong: {
    fontWeight: fontWeights.heavy,
  },
  composerBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15, 23, 42, 0.16)',
  },
  composerDismissArea: {
    flex: 1,
  },
  reasonComposer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  reasonComposerInput: {
    flex: 1,
    maxHeight: 120,
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#f8fafc',
    color: colors.text,
    fontSize: 15,
    lineHeight: 21,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  reasonComposerDone: {
    minHeight: 46,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  reasonComposerDoneText: {
    color: colors.surface,
    fontSize: 14,
    fontWeight: fontWeights.heavy,
  },
  scheduleInputTouchable: {
    flex: 1,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  scheduleActionIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  customOptionRow: {
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
  },
  customOptionWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  customOptionText: {
    color: colors.primary,
  },
  customScheduleModalPanel: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
  },
  customScheduleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: spacing.md,
  },
  customScheduleIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#eab308',
    alignItems: 'center',
    justifyContent: 'center',
  },
  customScheduleTitle: {
    color: colors.text,
    fontSize: 17,
    fontWeight: fontWeights.heavy,
  },
  customScheduleSubtitle: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 1,
  },
  customTimeRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  customTimeCol: {
    flex: 1,
  },
  customTimeLabel: {
    color: '#0f172a',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.heavy,
    marginBottom: 6,
  },
  customTimeBox: {
    position: 'relative',
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#f8fafc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
  },
  customTimeText: {
    fontSize: 15,
    fontWeight: fontWeights.bold,
    color: colors.text,
  },
  customTimeColCard: {
    flex: 1,
    minHeight: 64,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
    padding: 10,
    justifyContent: 'center',
  },
  customTimeColCardActive: {
    borderColor: '#eab308',
    backgroundColor: '#fffbeb',
  },
  customTimeLabelActive: {
    color: '#92400e',
  },
  customTimeBoxInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inlineTimePickerContainer: {
    backgroundColor: '#f8fafc',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingVertical: 12,
    marginBottom: spacing.md,
    overflow: 'hidden',
    width: '100%',
  },
  inlineTimePickerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    marginBottom: 6,
    width: '100%',
  },
  inlineTimePickerHeader: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: '#475569',
  },
  openCustomTimePickerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 6,
  },
  openCustomTimePickerText: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: colors.primary,
  },
  customPresetPillWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  webTimePickerRow: {
    marginBottom: 10,
    alignItems: 'center',
  },
  timePresetsScrollView: {
    width: '100%',
  },
  timePresetsScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  presetTimePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: colors.surface,
  },
  presetTimePillActive: {
    borderColor: '#eab308',
    backgroundColor: '#eab308',
  },
  presetTimeText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#334155',
  },
  presetTimeTextActive: {
    color: '#0f172a',
  },
  customSchedulePreviewBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#fde68a',
    backgroundColor: '#fffbeb',
    padding: spacing.md,
    marginBottom: spacing.md,
    alignItems: 'center',
  },
  customSchedulePreviewLabel: {
    color: '#b45309',
    fontSize: 11,
    lineHeight: 15,
    fontWeight: fontWeights.heavy,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  customSchedulePreviewValue: {
    color: '#92400e',
    fontSize: 20,
    lineHeight: 25,
    fontWeight: fontWeights.heavy,
    marginTop: 2,
  },
  customScheduleActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  transactionModalSubtitle: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: spacing.md,
  },
  transactionOptionRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    marginBottom: 8,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#eef2f7',
  },
  transactionOptionRowActive: {
    backgroundColor: '#fffbeb',
    borderColor: 'rgba(234, 179, 8, 0.4)',
  },
  transactionOptionTextCol: {
    flex: 1,
    justifyContent: 'center',
  },
  transactionOptionLabel: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: fontWeights.bold,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  transactionOptionLabelActive: {
    color: '#92400e',
  },
  transactionOptionLabelDisabled: {
    color: '#94a3b8',
  },
  transactionOptionCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  transactionDoneButton: {
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.md,
  },
  errorModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 9999,
  },
  errorModalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    elevation: 20,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  errorModalIconContainer: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fee2e2',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  errorModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0f172a',
    marginBottom: 8,
    textAlign: 'center',
  },
  errorModalMessage: {
    fontSize: 14,
    color: '#475569',
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
    fontWeight: '500',
  },
  errorModalActions: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  errorModalDismissBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorModalDismissText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  errorModalReloadBtn: {
    flex: 1.3,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#eab308',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
    shadowColor: '#eab308',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 3,
  },
  errorModalReloadText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0f172a',
  },
  offsetFeedbackWrap: {
    marginTop: -2,
    marginBottom: 8,
  },
  offsetWarningBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 8,
    marginTop: 4,
  },
  offsetWarningBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#dc2626',
    flex: 1,
  },
  offsetSuccessBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 8,
    marginTop: 4,
  },
  offsetSuccessBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#16a34a',
    flex: 1,
  },
  offsetInfoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f0f9ff',
    borderWidth: 1,
    borderColor: '#bae6fd',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginTop: 4,
  },
  offsetInfoBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0369a1',
    flex: 1,
  },
  offsetWarningCard: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fca5a5',
    borderRadius: 8,
    padding: 10,
    marginTop: 4,
  },
  offsetWarningCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  offsetWarningCardTitle: {
    fontSize: 12,
    fontWeight: fontWeights.heavy,
    color: '#dc2626',
  },
  offsetWarningCardText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.medium,
    color: '#b91c1c',
  },
  offsetQuickSwitchBtn: {
    alignSelf: 'flex-start',
    marginTop: 8,
    backgroundColor: '#fee2e2',
    borderWidth: 1,
    borderColor: '#f87171',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  offsetQuickSwitchBtnText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#991b1b',
  },
  offsetEncouragementCard: {
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 8,
    padding: 10,
    marginTop: 4,
  },
  offsetEncouragementCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  offsetEncouragementCardTitle: {
    fontSize: 12,
    fontWeight: fontWeights.heavy,
    color: '#15803d',
    flex: 1,
  },
  offsetEncouragementCardText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.medium,
    color: '#166534',
  },
  offsetAddBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
    backgroundColor: '#16a34a',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  offsetAddBtnText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#ffffff',
  },
  inputWarning: {
    borderBottomColor: '#dc2626',
    borderColor: '#dc2626',
  },
  transactionOptionHintText: {
    fontSize: 11,
    fontWeight: fontWeights.medium,
    color: '#16a34a',
    marginTop: 2,
  },
  transactionOptionWarningText: {
    fontSize: 11,
    fontWeight: fontWeights.medium,
    color: '#dc2626',
    marginTop: 2,
  },

  /* Pre-approved Guide and Reminders */
  preApprovedGuideCard: {
    marginTop: 10,
    marginBottom: 12,
    padding: 14,
    backgroundColor: '#eff6ff',
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: '#bfdbfe',
  },
  preApprovedGuideHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  preApprovedGuideTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#1e40af',
    flex: 1,
  },
  preApprovedGuideSteps: {
    gap: 8,
  },
  preApprovedGuideStepItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  preApprovedGuideStepBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  preApprovedGuideStepBadgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  preApprovedGuideStepText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: '#1e3a8a',
  },
  preApprovedGuideStepBold: {
    fontWeight: fontWeights.bold,
    color: '#172554',
  },
  preApprovedPendingNoticeCard: {
    marginTop: 10,
    marginBottom: 6,
    padding: 12,
    backgroundColor: '#fffbeb',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#fde68a',
  },
  preApprovedPendingNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  preApprovedPendingNoticeTitle: {
    fontSize: 12.5,
    fontWeight: fontWeights.bold,
    color: '#92400e',
    flex: 1,
  },
  preApprovedPendingNoticeText: {
    fontSize: 11.5,
    lineHeight: 16,
    color: '#b45309',
  },
  proofCardSectionLocked: {
    backgroundColor: '#fafafa',
    borderColor: '#fde68a',
  },
  proofLockedNoticeBox: {
    marginTop: 10,
    padding: 12,
    backgroundColor: '#fffbeb',
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: '#fef3c7',
  },
  proofLockedNoticeText: {
    fontSize: 12,
    lineHeight: 17,
    color: '#92400e',
    fontWeight: fontWeights.medium,
  },

  /* Scheduled OT Notice Section */
  scheduledOtNoticeCard: {
    marginTop: 14,
    marginBottom: 6,
    padding: 14,
    backgroundColor: '#fffbeb',
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: '#fcd34d',
  },
  scheduledOtNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  scheduledOtNoticeTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#92400e',
    flex: 1,
  },
  scheduledOtNoticeBody: {
    fontSize: 12,
    lineHeight: 18,
    color: '#78350f',
    marginBottom: 8,
  },
  scheduledOtNoticeFooter: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#fef3c7',
  },
  scheduledOtNoticeFooterText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 16,
    color: '#b45309',
    fontWeight: fontWeights.medium,
  },

  /* Proof Attachment Section */
  proofCardSection: {
    marginTop: 14,
    marginBottom: 6,
    padding: 12,
    backgroundColor: '#f8fafc',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  proofCardSectionError: {
    borderColor: '#fca5a5',
    backgroundColor: '#fff5f5',
  },
  proofSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  proofHeaderTitleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  proofSectionTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  proofTitleCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  proofSectionCount: {
    fontSize: 12,
    fontWeight: fontWeights.semibold,
    color: '#64748b',
  },
  proofSectionSubtitle: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 1,
    lineHeight: 15,
  },
  proofReqBadge: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  proofReqBadgeSuccess: {
    backgroundColor: '#dcfce7',
  },
  proofReqBadgeRequired: {
    backgroundColor: '#fee2e2',
  },
  proofReqBadgeOptional: {
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  proofReqBadgeText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  proofReqBadgeTextSuccess: {
    color: '#15803d',
  },
  proofReqBadgeTextRequired: {
    color: '#dc2626',
  },
  proofReqBadgeTextOptional: {
    color: '#64748b',
  },
  proofActionsRow: {
    flexDirection: 'row',
    marginTop: 2,
  },
  proofButtonPrimary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0f172a',
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  proofButtonPressed: {
    opacity: 0.82,
  },
  proofButtonPrimaryText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: fontWeights.semibold,
  },
  proofAttachedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    padding: 8,
    gap: 10,
  },
  proofThumbnailBox: {
    width: 52,
    height: 52,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: '#0f172a',
    position: 'relative',
  },
  proofThumbnailImage: {
    width: '100%',
    height: '100%',
  },
  proofThumbnailOverlay: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 4,
    padding: 3,
  },
  proofMetaInfo: {
    flex: 1,
    justifyContent: 'center',
    gap: 2,
  },
  proofSourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  proofIndexCounterBadge: {
    fontSize: 10,
    fontWeight: fontWeights.semibold,
    color: '#64748b',
    marginLeft: 6,
  },
  proofSourceBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  proofSourceBadgeLog: {
    backgroundColor: '#dbeafe',
  },
  proofSourceBadgeGallery: {
    backgroundColor: '#f3e8ff',
  },
  proofSourceBadgeCamera: {
    backgroundColor: '#ecfdf5',
  },
  proofSourceBadgeText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#1e293b',
  },
  proofMetaName: {
    fontSize: 12,
    fontWeight: fontWeights.semibold,
    color: '#0f172a',
  },
  proofLocationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  proofLocationText: {
    fontSize: 10,
    color: '#64748b',
    flex: 1,
  },
  proofItemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  proofActionButton: {
    padding: 6,
    borderRadius: 6,
    backgroundColor: '#f1f5f9',
  },
  proofRemoveBtn: {
    backgroundColor: '#fee2e2',
  },
  proofsAttachedList: {
    gap: 8,
  },
  addAnotherProofRow: {
    marginTop: 4,
  },
  addAnotherProofBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    backgroundColor: '#eff6ff',
  },
  addAnotherProofBtnText: {
    fontSize: 12,
    fontWeight: fontWeights.semibold,
    color: '#2563eb',
  },
  proofErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    backgroundColor: '#fee2e2',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  proofErrorBannerText: {
    color: '#dc2626',
    fontSize: 12,
    fontWeight: fontWeights.medium,
    flex: 1,
  },

  /* Proof Picker Modal Styles */
  proofPickerModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  proofPickerModalCard: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '85%',
  },
  proofPickerModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  proofPickerModalTitle: {
    fontSize: 17,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  proofPickerModalSubtitle: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  proofPickerCloseBtn: {
    padding: 4,
  },
  proofPickerScroll: {
    maxHeight: 520,
  },
  proofPickerScrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  proofPickerSectionHeading: {
    fontSize: 12,
    fontWeight: fontWeights.bold,
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  proofPickerQuickRow: {
    gap: 10,
    marginBottom: 16,
  },
  proofPickerQuickCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  proofPickerQuickCardPressed: {
    backgroundColor: '#f1f5f9',
  },
  proofPickerQuickIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  proofPickerQuickTitle: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  proofPickerQuickDesc: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 1,
  },
  proofPickerDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 14,
  },
  proofPickerDividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#e2e8f0',
  },
  proofPickerDividerText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#94a3b8',
    letterSpacing: 0.5,
  },
  proofPickerLoadingWrap: {
    paddingVertical: 30,
    alignItems: 'center',
  },
  proofPickerLoadingText: {
    fontSize: 13,
    color: '#64748b',
  },
  proofPickerEmptyWrap: {
    paddingVertical: 32,
    alignItems: 'center',
    paddingHorizontal: 20,
    gap: 8,
  },
  proofPickerEmptyTitle: {
    fontSize: 15,
    fontWeight: fontWeights.bold,
    color: '#475569',
    marginTop: 4,
  },
  proofPickerEmptyText: {
    fontSize: 12,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 17,
  },
  proofPickerList: {
    gap: 10,
  },
  proofPickerItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    backgroundColor: '#ffffff',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  proofPickerItemCardPressed: {
    backgroundColor: '#f8fafc',
    borderColor: '#2563eb',
  },
  proofPickerItemThumb: {
    width: 52,
    height: 52,
    borderRadius: 8,
    backgroundColor: '#e2e8f0',
  },
  proofPickerItemInfo: {
    flex: 1,
    gap: 3,
  },
  proofPickerItemTime: {
    fontSize: 13,
    fontWeight: fontWeights.semibold,
    color: '#0f172a',
  },
  proofPickerOfflineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
  },
  proofPickerOfflineBadgeText: {
    fontSize: 9,
    fontWeight: fontWeights.bold,
    color: '#92400e',
    textTransform: 'uppercase',
  },
  proofPickerItemLocation: {
    fontSize: 11,
    color: '#64748b',
    lineHeight: 15,
  },
  proofPickerItemSelectBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  proofPickerItemCardSelected: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
  },
  proofPickerItemSelectBtnSelected: {
    backgroundColor: '#2563eb',
  },
  proofPickerBottomBar: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    backgroundColor: '#ffffff',
  },
  proofPickerDoneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#2563eb',
  },
  proofPickerDoneBtnText: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: '#ffffff',
  },

  /* Preview Proof Modal Styles */
  proofPreviewBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  proofPreviewCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    overflow: 'hidden',
    maxHeight: '90%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 8,
  },
  proofPreviewHeader: {
    backgroundColor: '#ffffff',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  proofPreviewTitle: {
    color: '#0f172a',
    fontSize: 15,
    fontWeight: fontWeights.bold,
  },
  proofPreviewSubtitle: {
    color: '#64748b',
    fontSize: 11,
    marginTop: 2,
  },
  proofPreviewCloseBtn: {
    padding: 4,
  },
  proofPreviewImage: {
    width: '100%',
    height: 380,
    backgroundColor: '#020617',
  },
  proofPreviewWatermarkGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 140,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    zIndex: 3,
  },
  proofPreviewWatermarkContainer: {
    position: 'absolute',
    bottom: 12,
    left: 14,
    right: 14,
    zIndex: 4,
  },
  proofPreviewWatermarkTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  proofPreviewWatermarkTime: {
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '300',
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 4,
  },
  proofPreviewWatermarkPeriod: {
    fontSize: 18,
    lineHeight: 22,
    fontWeight: fontWeights.heavy,
    color: '#facc15',
  },
  proofPreviewWatermarkDivider: {
    width: 2,
    height: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.7)',
    marginHorizontal: 6,
  },
  proofPreviewWatermarkDateCol: {
    justifyContent: 'center',
  },
  proofPreviewWatermarkDate: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: fontWeights.semibold,
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },
  proofPreviewWatermarkDay: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: fontWeights.medium,
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },
  proofPreviewWatermarkLocationRow: {
    marginTop: 4,
    flexDirection: 'row',
  },
  proofPreviewWatermarkLocation: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: fontWeights.medium,
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.95)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 4,
  },
  proofPreviewFooter: {
    backgroundColor: '#ffffff',
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  proofPreviewExternalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#2563eb',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  proofPreviewExternalBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: fontWeights.semibold,
  },
  proofPreviewDismissBtn: {
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  proofPreviewDismissBtnText: {
    color: '#334155',
    fontSize: 13,
    fontWeight: fontWeights.semibold,
  },
  galleryUploadLoadingContainer: {
    paddingVertical: 56,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  galleryUploadLoadingTitle: {
    fontSize: 16,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
    marginTop: 4,
  },
  galleryUploadLoadingDesc: {
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    maxWidth: 290,
  },
  offlineScreenBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
    gap: 10,
  },
  offlineScreenBannerTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#991b1b',
  },
  offlineScreenBannerSub: {
    fontSize: 11.5,
    color: '#7f1d1d',
    lineHeight: 16,
    marginTop: 2,
  },
  offlineNoticeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
    gap: 10,
  },
  offlineNoticeTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#92400e',
  },
  offlineNoticeDesc: {
    fontSize: 11.5,
    color: '#78350f',
    lineHeight: 16,
    marginTop: 2,
  },
  submitButtonOffline: {
    backgroundColor: '#0284c7',
  },
  // Event & Activity Linker Styles
  eventRowWrap: {
    marginBottom: 10,
  },
  selectEventTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderStyle: 'dashed',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  selectEventTriggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  selectEventTriggerText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: colors.primary,
  },
  selectOffsetTriggerText: {
    color: '#047857',
  },
  selectEventTriggerOptional: {
    fontSize: 11,
    fontWeight: 'normal',
    color: '#94a3b8',
  },
  selectedEventCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
    borderRadius: 10,
    padding: 10,
    gap: 10,
  },
  selectedEventIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#fef3c7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedEventDetails: {
    flex: 1,
  },
  selectedEventTag: {
    fontSize: 9.5,
    fontWeight: fontWeights.heavy,
    letterSpacing: 0.5,
    color: '#b45309',
  },
  selectedEventTitle: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
    marginTop: 1,
  },
  selectedEventSub: {
    fontSize: 10.5,
    color: '#78350f',
    marginTop: 1,
  },
  selectedEventClearBtn: {
    padding: 6,
    borderRadius: 6,
    backgroundColor: '#fef3c7',
  },
  offsetRequiredTag: {
    color: '#94a3b8',
    fontWeight: 'normal',
    fontSize: 11,
  },
  selectedOffsetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#86efac',
    borderRadius: 10,
    padding: 10,
    gap: 10,
  },
  selectedOffsetIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#dcfce7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedOffsetTag: {
    fontSize: 9.5,
    fontWeight: fontWeights.heavy,
    letterSpacing: 0.5,
    color: '#047857',
  },
  selectedOffsetSub: {
    fontSize: 10.5,
    color: '#065f46',
    marginTop: 1,
  },
  selectedOffsetClearBtn: {
    padding: 6,
    borderRadius: 6,
    backgroundColor: '#dcfce7',
  },
  offsetTxCard: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 14,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  offsetTxCardSelected: {
    borderColor: '#16a34a',
    borderWidth: 1.5,
    backgroundColor: '#fafffc',
  },
  offsetTxTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  offsetTxLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  offsetTxIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#dcfce7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offsetTxTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: fontWeights.bold,
    color: colors.text,
  },
  offsetTxSubtitle: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.muted,
    fontWeight: fontWeights.medium,
  },
  offsetTxAmount: {
    fontSize: 17,
    lineHeight: 21,
    fontWeight: fontWeights.heavy,
    color: '#16a34a',
  },
  offsetReasonBox: {
    backgroundColor: '#f8fafc',
    borderLeftWidth: 2,
    borderLeftColor: '#cbd5e1',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 4,
    marginTop: 10,
  },
  offsetReasonText: {
    fontSize: 12,
    lineHeight: 17,
    color: '#475569',
    fontStyle: 'italic',
  },
  offsetReasonToggle: {
    fontSize: 10,
    color: '#64748b',
    fontWeight: fontWeights.bold,
    marginTop: 4,
  },
  offsetExpiryBox: {
    marginTop: 9,
    paddingVertical: 8,
    paddingHorizontal: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
  offsetExpiryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  offsetExpiryRemaining: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: fontWeights.bold,
  },
  offsetExpiryText: {
    fontSize: 10.5,
    lineHeight: 15,
    fontWeight: fontWeights.medium,
    marginTop: 2,
  },
  offsetExpiryTrack: {
    height: 7,
    marginTop: 7,
    borderRadius: 4,
    backgroundColor: '#dbeafe',
    overflow: 'hidden',
  },
  offsetExpiryFill: {
    height: '100%',
    borderRadius: 3,
  },
  offsetTxFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  offsetTxDate: {
    fontSize: 11,
    color: '#94a3b8',
    fontWeight: fontWeights.medium,
  },
  offsetStatusApproved: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  offsetStatusTextApproved: {
    fontSize: 10,
    fontWeight: fontWeights.heavy,
    color: '#047857',
  },

  // Event Selection Modal Styles
  eventModalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  eventModalBackdrop: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
  },
  eventModalSheet: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '85%',
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  eventModalHandle: {
    width: 40,
    height: 4,
    backgroundColor: '#cbd5e1',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 12,
  },
  eventModalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  eventModalTitle: {
    fontSize: 18,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  eventOfflineBadge: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  eventOfflineBadgeText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#64748b',
    letterSpacing: 0.5,
  },
  eventModalSubtitle: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  eventModalClose: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
  },
  eventSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
    gap: 8,
  },
  eventSearchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0f172a',
    padding: 0,
  },
  eventListScroll: {
    maxHeight: 440,
  },
  eventEmptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
  },
  eventEmptyTitle: {
    fontSize: 15,
    fontWeight: fontWeights.bold,
    color: '#334155',
    marginTop: 10,
  },
  eventEmptySub: {
    fontSize: 12,
    color: '#94a3b8',
    textAlign: 'center',
    marginTop: 4,
  },
  eventCardItem: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  eventCardItemPressed: {
    backgroundColor: '#f8fafc',
    borderColor: colors.primary,
  },
  eventCardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  eventTypeTag: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 5,
  },
  eventTypeTagEvent: {
    backgroundColor: '#eff6ff',
  },
  eventTypeTagActivity: {
    backgroundColor: '#f0fdfa',
  },
  eventTypeText: {
    fontSize: 9.5,
    fontWeight: fontWeights.heavy,
    letterSpacing: 0.5,
  },
  eventTypeTextEvent: {
    color: '#2563EB',
  },
  eventTypeTextActivity: {
    color: '#0D9488',
  },
  eventHoursPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.brand.gold,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 5,
    gap: 4,
  },
  eventHoursText: {
    fontSize: 10.5,
    fontWeight: fontWeights.heavy,
    color: colors.brand.ink,
  },
  eventCardTitle: {
    fontSize: 15,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
    marginBottom: 4,
  },
  eventCardDesc: {
    fontSize: 12,
    color: '#64748b',
    lineHeight: 17,
    marginBottom: 8,
  },
  eventCardMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 4,
  },
  eventCardMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  eventCardMetaText: {
    fontSize: 11.5,
    color: '#64748b',
    fontWeight: fontWeights.medium,
  },
  eventCardItemDisabled: {
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
    opacity: 0.62,
  },
  eventCardTitleDisabled: {
    color: '#64748b',
  },
  eventCardDescDisabled: {
    color: '#94a3b8',
  },
  eventCardMetaTextDisabled: {
    color: '#94a3b8',
  },
  eventStatusPillDisabled: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    gap: 4,
  },
  eventStatusTextDisabled: {
    fontSize: 9,
    fontWeight: fontWeights.bold,
    color: '#64748b',
    letterSpacing: 0.3,
  },

  /* In-Entry Horizontal Approval Timeline Styles (Matching Request Tab Screen) */
  entryTimelineSubPanel: {
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 10,
    marginTop: 8,
    marginBottom: 10,
  },
  entryTimelineHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  entryTimelineHeaderTitle: {
    fontSize: 13,
    fontWeight: fontWeights.heavy,
    color: '#334155',
  },
  storeDutyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: -4,
    marginBottom: 12,
  },
  selectedStoreDutyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#93c5fd',
    backgroundColor: '#eff6ff',
    flexShrink: 1,
  },
  selectedStoreDutyText: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: '#1d4ed8',
    flexShrink: 1,
  },
  storeDutyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
  },
  storeDutyBtnActive: {
    borderColor: '#93c5fd',
    backgroundColor: '#eff6ff',
  },
  storeDutyBtnText: {
    fontSize: 11,
    fontWeight: fontWeights.semibold,
    color: '#475569',
  },
  storeDutyBtnTextActive: {
    color: '#1d4ed8',
  },
  storeDutyClearBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryStoreRoutePill: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
    maxWidth: 160,
  },
  entryStoreRoutePillText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#475569',
  },
  entryStepperContainer: {
    marginTop: 4,
    paddingVertical: 2,
    position: 'relative',
  },
  entryStepperLineTrack: {
    position: 'absolute',
    top: 5,
    left: 20,
    right: 20,
    height: 2,
    backgroundColor: '#e2e8f0',
    zIndex: 0,
  },
  entryStepperColumnsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 1,
  },
  entryStepperColumn: {
    flex: 1,
    alignItems: 'flex-start',
    paddingRight: 6,
  },
  entryStepperDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginBottom: 6,
    borderWidth: 1.5,
    borderColor: '#ffffff',
  },
  entryStepTitleText: {
    fontSize: 11,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  entryStepSubtitleText: {
    fontSize: 10,
    color: '#64748b',
  },
  entryStepReassignBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  entryStepReassignBtnActive: {
    backgroundColor: '#eff6ff',
    borderColor: '#bfdbfe',
  },
  entryStepReassignText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#64748b',
  },
  entryStepReassignedText: {
    color: '#1d4ed8',
  },

  /* Reassign Approver & Store Picker Modal Styles */
  reassignModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  reassignModalCard: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '90%',
    paddingBottom: 20,
  },
  reassignModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  reassignModalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  reassignModalIconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reassignModalTitle: {
    fontSize: 17,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  reassignModalSub: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  reassignModalOfflineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    backgroundColor: '#fef3c7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    alignSelf: 'flex-start',
  },
  reassignModalOfflineText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#b45309',
  },
  candidateLevelBadge: {
    backgroundColor: '#eff6ff',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#bfdbfe',
  },
  candidateLevelBadgeText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#1d4ed8',
  },
  candidateSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginHorizontal: 16,
    marginVertical: 12,
    gap: 8,
  },
  candidateSearchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0f172a',
    padding: 0,
  },
  candidateListScroll: {
    maxHeight: 380,
    paddingHorizontal: 16,
  },
  candidateEmptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
  },
  candidateEmptyTitle: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: '#475569',
    marginTop: 8,
  },
  candidateEmptySub: {
    fontSize: 12,
    color: '#94a3b8',
    textAlign: 'center',
    marginTop: 4,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    backgroundColor: '#ffffff',
    marginBottom: 8,
    gap: 12,
  },
  candidateRowSelected: {
    backgroundColor: '#eff6ff',
    borderColor: '#3b82f6',
  },
  candidateAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  candidateAvatarSelected: {
    backgroundColor: '#2563eb',
  },
  candidateAvatarText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#334155',
  },
  candidateAvatarTextSelected: {
    color: '#ffffff',
  },
  candidateInfoCol: {
    flex: 1,
  },
  candidateName: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  candidateNameSelected: {
    color: '#1d4ed8',
  },
  candidateRole: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 1,
  },
  candidateStore: {
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 2,
  },
  reassignModalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  reassignResetBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#ffffff',
  },
  reassignResetText: {
    fontSize: 12.5,
    fontWeight: fontWeights.bold,
    color: '#475569',
  },
  reassignCancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reassignCancelText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#64748b',
  },
  reassignConfirmBtn: {
    flex: 1.5,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reassignConfirmBtnDisabled: {
    backgroundColor: '#94a3b8',
    opacity: 0.6,
  },
  reassignConfirmText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#ffffff',
  },
});
