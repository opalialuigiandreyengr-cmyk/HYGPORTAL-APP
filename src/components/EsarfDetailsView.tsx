import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput, Image, Modal, Linking, ActivityIndicator, Platform } from 'react-native';
import { CalendarDays, Camera, Check, Clock3, Coffee, Edit3, ExternalLink, Eye, FileText, Image as ImageIcon, MapPin, Users, X } from 'lucide-react-native';
import { colors, radius, fontWeights, spacing } from '../theme';
import { computeWorkedMinutes, computeOffsetOvertimeHours, isFioOrObOnly, calculateCreditedOffsetHours } from '../utils/requestCalculations';
import { parseEsarfDateRangeStringToYMD, stripSecondsFromTimeString } from '../utils/dateTime';
import { fetchPhotoProofDetails, type PhotoProofItem } from '../services/photoProof';
import { isAppOnline } from '../services/network';

export function formatEsarfDateRange(dateFromStr?: string | null, dateToStr?: string | null): string {
  if (!dateFromStr) return 'mm/dd-dd/yyyy';

  const fromParts = dateFromStr.split('-').map(Number);
  if (fromParts.length !== 3 || fromParts.some(Number.isNaN)) return 'mm/dd-dd/yyyy';

  const [y1, m1, d1] = fromParts;
  const m1Str = String(m1).padStart(2, '0');
  const d1Str = String(d1).padStart(2, '0');
  const y1Short = String(y1).slice(-2);

  const actualDateTo = dateToStr || dateFromStr;
  const toParts = actualDateTo.split('-').map(Number);

  if (toParts.length !== 3 || toParts.some(Number.isNaN)) {
    return `${m1Str}/${d1Str}-${d1Str}/${y1Short}`;
  }

  const [y2, m2, d2] = toParts;
  const m2Str = String(m2).padStart(2, '0');
  const d2Str = String(d2).padStart(2, '0');
  const y2Short = String(y2).slice(-2);

  if (y1 === y2 && m1 === m2) {
    return `${m1Str}/${d1Str}-${d2Str}/${y1Short}`;
  }

  if (y1 === y2) {
    return `${m1Str}/${d1Str}-${m2Str}/${d2Str}/${y1Short}`;
  }

  return `${m1Str}/${d1Str}/${y1Short}-${m2Str}/${d2Str}/${y2Short}`;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatReadableDateRange(dateFromStr?: string | null, dateToStr?: string | null): string {
  if (!dateFromStr) return '';

  const fromParts = dateFromStr.trim().split('-').map(Number);
  if (fromParts.length !== 3 || fromParts.some(Number.isNaN)) return dateFromStr;

  const [y1, m1, d1] = fromParts;
  const month1 = SHORT_MONTHS[m1 - 1];
  if (!month1) return dateFromStr;

  const actualDateTo = (dateToStr || dateFromStr).trim();
  const toParts = actualDateTo.split('-').map(Number);
  if (toParts.length !== 3 || toParts.some(Number.isNaN)) {
    return `${month1} ${d1}, ${y1}`;
  }

  const [y2, m2, d2] = toParts;
  const month2 = SHORT_MONTHS[m2 - 1];
  if (!month2) {
    return `${month1} ${d1}, ${y1}`;
  }

  if (y1 === y2 && m1 === m2 && d1 === d2) {
    return `${month1} ${d1}, ${y1}`;
  }

  if (y1 === y2 && m1 === m2) {
    return `${month1} ${d1}-${d2}, ${y1}`;
  }

  if (y1 === y2) {
    return `${month1} ${d1} - ${month2} ${d2}, ${y1}`;
  }

  return `${month1} ${d1}, ${y1} - ${month2} ${d2}, ${y2}`;
}

export type ParsedEsarfProof = {
  proofUrl: string;
  proofTime?: string;
  proofLocation?: string;
  proofId?: string;
  proofSource?: 'photo_proof' | 'gallery' | 'camera';
};

export type ParsedEsarfEntry = {
  index: number;
  transactionLabel: string;
  dateStr: string;
  timeFromStr: string;
  timeToStr: string;
  totalHours: string;
  actualHours?: string;
  originalHours?: string;
  adjustmentReason?: string;
  isHoursEdited?: boolean;
  breakTimeFrom?: string;
  breakTimeTo?: string;
  breakTime?: string;
  reason: string;
  isRejected?: boolean;
  proofUrl?: string;
  proofTime?: string;
  proofLocation?: string;
  proofId?: string;
  proofSource?: 'photo_proof' | 'gallery' | 'camera';
  proofs?: ParsedEsarfProof[];
  eventName?: string;
  offsetSourceRequestId?: string;
  offsetSourceTransactionId?: string;
  offsetSourceLabel?: string;
  offsetSourceReason?: string;
};

export function parseProofsFromReasonText(text?: string | null): ParsedEsarfProof[] {
  if (!text) return [];

  const proofRegex = /\[Proof:\s*([^\]]+)\]/gi;
  const matches = [...text.matchAll(proofRegex)];
  if (matches.length === 0) return [];

  const proofs: ParsedEsarfProof[] = [];

  for (let i = 0; i < matches.length; i++) {
    const currentMatch = matches[i];
    const proofUrl = currentMatch[1].trim();
    const startIndex = (currentMatch.index ?? 0) + currentMatch[0].length;
    const nextMatch = matches[i + 1];
    const endIndex = nextMatch ? (nextMatch.index ?? text.length) : text.length;

    // The segment of text belonging to this specific proof
    const segment = text.substring(startIndex, endIndex);

    const sourceMatch = segment.match(/\[ProofSource:\s*([^\]]+)\]/i);
    const timeMatch = segment.match(/\[ProofTime:\s*([^\]]+)\]/i);
    const locMatch = segment.match(/\[ProofLoc:\s*([^\]]+)\]/i);
    const idMatch = segment.match(/\[ProofId:\s*([^\]]+)\]/i);

    const rawSource = sourceMatch ? (sourceMatch[1].trim().toLowerCase() as 'photo_proof' | 'gallery' | 'camera') : undefined;

    // A proof is from gallery if:
    // 1) Explicitly tagged as gallery: rawSource === 'gallery'
    // 2) Or segment contains '[ProofSource: gallery]'
    // 3) Or it has NO ProofTime, NO ProofLoc, and NO ProofId (gallery uploads never record camera location/time)
    const isExplicitGallery = rawSource === 'gallery' || /\[ProofSource:\s*gallery\]/i.test(segment);
    const hasCameraDetails = Boolean(timeMatch || locMatch || idMatch);
    const isGallery = isExplicitGallery || (!hasCameraDetails && rawSource !== 'camera' && rawSource !== 'photo_proof');

    const proofSource: 'photo_proof' | 'gallery' | 'camera' = isGallery
      ? 'gallery'
      : (rawSource || 'photo_proof');

    proofs.push({
      proofUrl,
      proofSource,
      proofTime: isGallery ? undefined : timeMatch?.[1]?.trim(),
      proofLocation: isGallery ? undefined : locMatch?.[1]?.trim(),
      proofId: isGallery ? undefined : idMatch?.[1]?.trim(),
    });
  }

  // If cloud links exist, filter out stale local file URIs (e.g. file:, content:, blob:)
  let cleanProofs = proofs;
  if (cleanProofs.some((p) => p.proofUrl.startsWith('http://') || p.proofUrl.startsWith('https://'))) {
    cleanProofs = cleanProofs.filter(
      (p) =>
        !p.proofUrl.startsWith('file:') &&
        !p.proofUrl.startsWith('content:') &&
        !p.proofUrl.startsWith('blob:') &&
        !p.proofUrl.startsWith('data:') &&
        !p.proofUrl.startsWith('/')
    );
  }

  // Deduplicate identical proof URLs
  const seenUrls = new Set<string>();
  return cleanProofs.filter((p) => {
    if (seenUrls.has(p.proofUrl)) return false;
    seenUrls.add(p.proofUrl);
    return true;
  });
}

export function extractDriveFileId(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();

  const lh3Match = trimmed.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/i);
  if (lh3Match && lh3Match[1]) return lh3Match[1];

  const fileDMatch = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (fileDMatch && fileDMatch[1]) return fileDMatch[1];

  const queryMatch =
    trimmed.match(/drive\.google\.com\/(?:open|uc)\?(?:[^&]*&)*id=([a-zA-Z0-9_-]+)/i) ||
    trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/i);
  if (queryMatch && queryMatch[1]) return queryMatch[1];

  if (/^[a-zA-Z0-9_-]{25,50}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function getDirectProofImageUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('file://') ||
    trimmed.startsWith('file:/') ||
    trimmed.startsWith('content://') ||
    trimmed.startsWith('ph://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }

  const driveId = extractDriveFileId(trimmed);
  if (driveId) {
    return `https://lh3.googleusercontent.com/d/${driveId}=w1000`;
  }

  return trimmed;
}

export function getExternalProofWebUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  const driveId = extractDriveFileId(trimmed);
  if (driveId) {
    return `https://drive.google.com/file/d/${driveId}/view`;
  }
  return trimmed;
}

export async function fetchProofImageAsBlobOrDataUri(url: string): Promise<string> {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('file://') ||
    trimmed.startsWith('file:/') ||
    trimmed.startsWith('content://') ||
    trimmed.startsWith('ph://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }

  // On Native (Android / iOS), Image renders HTTPS URLs directly without blob overhead or URL.createObjectURL errors
  if (Platform.OS !== 'web') {
    return trimmed;
  }

  try {
    const res = await fetch(trimmed, {
      referrerPolicy: 'no-referrer',
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (typeof URL !== 'undefined' && URL.createObjectURL) {
      return URL.createObjectURL(blob);
    }
  } catch (err) {
    console.warn('[ProofImage] Blob fetch failed, using direct url fallback:', err);
  }
  return trimmed;
}

export function isOffsetEarnTransaction(label?: string | null): boolean {
  if (!label) return false;
  const l = label.trim().toLowerCase();
  const withoutUseOffset = l.replace(/use[_\s-]?offset/gi, '');
  return withoutUseOffset.includes('offset');
}

export function parseTimeStringToMinutes(t?: string | null): number | null {
  if (!t || t === '--:--' || t === '--') return null;
  const clean = t.trim();
  // 12-hour format: e.g. "09:00 AM", "9:00AM", "05:00 PM", "5:00:00 PM", "9:00 am"
  const ampmMatch = clean.toUpperCase().replace(/\s+/g, ' ').match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/);
  if (ampmMatch) {
    let hour = Number(ampmMatch[1]);
    const min = Number(ampmMatch[2]);
    const ampm = ampmMatch[4];
    if (Number.isNaN(hour) || Number.isNaN(min) || hour < 1 || hour > 12 || min < 0 || min > 59) {
      return null;
    }
    if (hour === 12) hour = 0;
    if (ampm === 'PM') hour += 12;
    return hour * 60 + min;
  }
  // 24-hour format: e.g. "09:00", "09:00:00", "17:00", "17:00:00"
  const parts = clean.split(':').map(Number);
  if (parts.length >= 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
    const h = parts[0];
    const m = parts[1];
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return h * 60 + m;
    }
  }
  return null;
}

export function computeActualWorkedHours(
  timeFromStr?: string | null,
  timeToStr?: string | null,
  options?: { dateFrom?: string | null; timeSchedule?: string | null; dayOff?: string | null },
): number | null {
  return computeOffsetOvertimeHours({
    timeFrom: timeFromStr,
    timeTo: timeToStr,
    dateFrom: options?.dateFrom,
    timeSchedule: options?.timeSchedule,
    dayOff: options?.dayOff,
  });
}

function formatDisplayHours(hours?: string | null): string {
  if (!hours) return '0.00';
  const num = Number(hours);
  return Number.isFinite(num) ? num.toFixed(2) : hours;
}

export function formatUnifiedRequestCode(
  item: {
    request_type_code?: string | null;
    submitted_at?: string | null;
    date_from?: string | null;
    start_date?: string | null;
    created_at?: string | null;
  },
  sequence: number,
): string {
  const typeCode = item.request_type_code?.toLowerCase() || '';
  let prefix = 'ESARF';
  if (typeCode === 'leave') {
    prefix = 'LEAVE';
  } else if (typeCode === 'discount' || typeCode === 'charge') {
    prefix = 'PERK';
  } else if (
    typeCode === 'travel' ||
    typeCode === 'travel_order' ||
    typeCode === 'official_travel' ||
    typeCode === 'official_travel_order' ||
    typeCode === 'to'
  ) {
    prefix = 'TO';
  }

  const dateVal = item.submitted_at || item.date_from || item.start_date || item.created_at;
  const year = dateVal ? new Date(dateVal).getFullYear() : new Date().getFullYear();
  const validYear = Number.isNaN(year) ? new Date().getFullYear() : year;
  const seqStr = String(sequence || 1).padStart(3, '0');

  return `${prefix}-${validYear}-${seqStr}`;
}

function normalizeTransactionToken(token: string): string {
  const cleaned = token.replace(/\s*for\s+pre-?approval\b/gi, '').trim();
  const lower = cleaned.toLowerCase();

  if (lower === 'scheduled_ot' || lower === 'scheduled ot') return 'OT';
  if (lower.includes('official business') || lower === 'ob') return 'OB';
  if (lower.includes('undertime') || lower === 'ut') return 'UT';
  if (lower.includes('overtime') || lower === 'ot') return 'OT';
  if (lower.includes('failure to punch') || lower === 'fio') return 'FIO';
  if (lower === 'use_offset' || lower === 'use offset') return 'Use Offset';
  if (lower.includes('offset')) return 'Offset';
  if (lower.includes('travel order') || lower.includes('official travel')) return 'Travel Order';

  return cleaned;
}

export function formatUnifiedRequestType(
  item: {
    request_type_code?: string | null;
    request_type_name?: string | null;
    transaction_type?: string | null;
    leave_type?: string | null;
    reason?: string | null;
    status?: string | null;
    request_status?: string | null;
    final_approved_at?: string | null;
    approval_summary?: Array<{ step_order?: number; status?: string | null }> | null;
    date_from?: string | null;
    date_to?: string | null;
    time_from?: string | null;
    time_to?: string | null;
    total_hours?: number | null;
  },
): string {
  if (!item) return 'Request';
  if (item.request_type_code === 'leave') {
    return item.leave_type ? `${item.leave_type} Leave` : 'Leave Request';
  }
  if (item.request_type_code === 'discount') return 'Employee Discount';
  if (item.request_type_code === 'charge') return 'Employee Charge';
  if (
    item.request_type_code === 'travel_order' ||
    item.request_type_code === 'travel' ||
    item.request_type_code === 'official_travel' ||
    item.request_type_code === 'to'
  ) {
    return 'Official Travel Order';
  }
  if (
    item.transaction_type &&
    (item.transaction_type.toLowerCase().includes('travel order') ||
      item.transaction_type.toLowerCase().includes('official travel'))
  ) {
    return 'Official Travel Order';
  }

  const rawTokens: string[] = [];

  if (item.transaction_type && item.transaction_type.trim()) {
    const parts = item.transaction_type.split(/[,/]+/).map((s) => s.trim()).filter(Boolean);
    rawTokens.push(...parts);
  } else if (item.reason && item.reason.includes('[Entry ')) {
    const parsed = parseEsarfEntries(item);
    if (parsed.length > 0) {
      parsed.forEach((e) => {
        if (e.transactionLabel && e.transactionLabel !== 'ESARF Request') {
          const parts = e.transactionLabel.split(/[,/]+/).map((s) => s.trim()).filter(Boolean);
          rawTokens.push(...parts);
        }
      });
    }
  }

  const hasOtherTokens = rawTokens.some((t) => {
    const l = t.toLowerCase().trim();
    return l !== 'scheduled_ot' && l !== 'scheduled ot';
  });

  const filteredRawTokens = hasOtherTokens
    ? rawTokens.filter((t) => {
        const l = t.toLowerCase().trim();
        return l !== 'scheduled_ot' && l !== 'scheduled ot';
      })
    : rawTokens;

  const normalizedTokens = filteredRawTokens
    .map(normalizeTransactionToken)
    .filter((token) => Boolean(token) && token !== 'ESARF Request');

  const uniqueTokens = Array.from(new Set(normalizedTokens));
  let baseType = '';
  if (uniqueTokens.length > 0) {
    baseType = uniqueTokens.join(' / ');
  } else if (item.request_type_code === 'overtime') {
    baseType = 'OT';
  } else if (item.request_type_code === 'offset_earn') {
    baseType = 'Offset';
  } else if (item.request_type_code === 'use_offset') {
    baseType = 'Use Offset';
  } else {
    baseType = item.request_type_name || 'ESARF Request';
  }

  // Indicate "OT for Pre-Approval" (or "<Type> for Pre-Approval") for pending Pre-approved OT requests
  const rawStatus = (item.status || item.request_status || '').toLowerCase().trim();
  const isRejectedOrValidated =
    rawStatus.includes('reject') ||
    rawStatus.includes('denied') ||
    rawStatus.includes('cancel') ||
    rawStatus.includes('validat');
  const isPreApprovedReq =
    rawStatus.includes('pre_approved') ||
    rawStatus.includes('pre-approved') ||
    /\[PreApproved\]/i.test(item.reason || '') ||
    (item.transaction_type || '').toLowerCase().includes('scheduled_ot') ||
    (item.transaction_type || '').toLowerCase().includes('for pre-approval');
  const isStep1Approved =
    Array.isArray(item.approval_summary) &&
    item.approval_summary.some(
      (s) => Number(s.step_order) === 1 && String(s.status || '').toLowerCase() === 'approved',
    );
  const isFinalized = Boolean(item.final_approved_at) || isStep1Approved || rawStatus === 'approved';

  if (isPreApprovedReq && !isRejectedOrValidated && !isFinalized) {
    if (!/for\s+pre-?approval/i.test(baseType)) {
      return `${baseType} for Pre-Approval`;
    }
  }

  return baseType;
}

export function parseEsarfEntries(item: {
  date_from?: string | null;
  date_to?: string | null;
  time_from?: string | null;
  time_to?: string | null;
  total_hours?: number | null;
  original_total_hours?: number | null;
  hours_adjustment_reason?: string | null;
  transaction_type?: string | null;
  reason?: string | null;
  time_schedule?: string | null;
  day_off?: string | null;
}): ParsedEsarfEntry[] {
  if (!item) return [];
  const rawReason = item.reason || '';

  if (rawReason.includes('[Entry ')) {
    const blocks = rawReason.split(/\[Entry\s+/).filter((b) => b.trim().length > 0);
    const parsedEntries: ParsedEsarfEntry[] = [];

    blocks.forEach((block, idx) => {
      const fullText = `[Entry ${block.trim()}`;

      // 1. Primary pattern: match entry with hours in parentheses, e.g.:
      // [Entry 1] (OT) 10/26-26/26 6:00 AM-9:00 PM (6.00 hrs): Reason
      let match = fullText.match(/^\[Entry\s+(\d+)\]\s*\(([^)]+)\)\s*(.*?)\s*\(([^)]*hrs?)\):\s*([\s\S]*)$/i);
      let entryNum = idx + 1;
      let transactionLabel = '';
      let dateTimeChunk = '';
      let hoursStr = '';
      let rawReasonText = '';

      if (match) {
        entryNum = parseInt(match[1], 10) || idx + 1;
        transactionLabel = match[2].trim();
        dateTimeChunk = match[3].trim();
        hoursStr = match[4].replace(/hrs?/i, '').trim();
        rawReasonText = match[5].trim();
      } else {
        // 2. Fallback pattern for entries without hours (e.g. FIO/OB):
        // [Entry 1] (OB) 10/26-26/26 8:00 AM-5:00 PM: Reason
        // Require whitespace after separator colon to avoid splitting on time colons (HH:MM)
        const fallbackMatch =
          fullText.match(/^\[Entry\s+(\d+)\]\s*\(([^)]+)\)\s*(.*?):\s+([\s\S]*)$/i) ||
          fullText.match(/^\[Entry\s+(\d+)\]\s*\(([^)]+)\)\s*(.*?):\s*([\s\S]*)$/i);
        if (fallbackMatch) {
          entryNum = parseInt(fallbackMatch[1], 10) || idx + 1;
          transactionLabel = fallbackMatch[2].trim();
          dateTimeChunk = fallbackMatch[3].trim();
          hoursStr = '';
          rawReasonText = fallbackMatch[4].trim();
          match = fallbackMatch;
        }
      }

      if (match) {
        if (blocks.length === 1 && item.transaction_type && item.transaction_type.trim()) {
          const rawSplit = item.transaction_type.split(/[,/]+/).map((s) => s.trim()).filter(Boolean);
          const hasOther = rawSplit.some((t) => {
            const l = t.toLowerCase();
            return l !== 'scheduled_ot' && l !== 'scheduled ot';
          });
          const filtered = hasOther
            ? rawSplit.filter((t) => {
                const l = t.toLowerCase();
                return l !== 'scheduled_ot' && l !== 'scheduled ot';
              })
            : rawSplit;
          const tokens = filtered.map((s) => normalizeTransactionToken(s)).filter(Boolean);
          transactionLabel = tokens.length > 0 ? Array.from(new Set(tokens)).join(' / ') : item.transaction_type.trim();
        } else {
          const rawSplit = transactionLabel.split(/[,/]+/).map((s) => s.trim()).filter(Boolean);
          const hasOther = rawSplit.some((t) => {
            const l = t.toLowerCase();
            return l !== 'scheduled_ot' && l !== 'scheduled ot';
          });
          const filtered = hasOther
            ? rawSplit.filter((t) => {
                const l = t.toLowerCase();
                return l !== 'scheduled_ot' && l !== 'scheduled ot';
              })
            : rawSplit;
          const tokens = filtered.map((s) => normalizeTransactionToken(s)).filter(Boolean);
          if (tokens.length > 0) {
            transactionLabel = Array.from(new Set(tokens)).join(' / ');
          }
        }

        let dateStr = '';
        let timeFromStr = '';
        let timeToStr = '';

        const chunkParts = dateTimeChunk.split(/\s+/);
        if (chunkParts.length >= 2) {
          dateStr = chunkParts[0];
          const timeRest = chunkParts.slice(1).join(' ').trim();
          const timeSplit = timeRest.split(/\s*-\s*/);
          if (timeSplit.length >= 2) {
            timeFromStr = stripSecondsFromTimeString(timeSplit[0].trim());
            timeToStr = stripSecondsFromTimeString(timeSplit[1].trim());
          } else {
            timeFromStr = stripSecondsFromTimeString(timeRest);
          }
        } else {
          dateStr = dateTimeChunk;
        }

        // Auto-heal if time or hours were displaced into the reason field
        const displacedTimeMatch = rawReasonText.match(
          /^(\d{2}(?::\d{2})?\s*(?:AM|PM)?)\s*-\s*(\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)\s*(?:\(([\d.]+)\s*hrs?\))?:\s*([\s\S]*)$/i
        );
        if (displacedTimeMatch) {
          if (!timeFromStr || /^\d{1,2}$/.test(timeFromStr)) {
            timeFromStr = timeFromStr ? `${timeFromStr}:${displacedTimeMatch[1]}` : displacedTimeMatch[1];
          }
          if (!timeToStr || timeToStr === '--') {
            timeToStr = displacedTimeMatch[2];
          }
          if (!hoursStr || hoursStr === '0' || hoursStr === '0.00') {
            if (displacedTimeMatch[3]) {
              hoursStr = displacedTimeMatch[3];
            }
          }
          rawReasonText = displacedTimeMatch[4].trim();
        }

        timeFromStr = stripSecondsFromTimeString(timeFromStr);
        timeToStr = stripSecondsFromTimeString(timeToStr);

        // Fallback calculation for totalHours if missing or 0 but times are known
        if (
          (!hoursStr || hoursStr === '0' || hoursStr === '0.00') &&
          timeFromStr &&
          timeToStr &&
          timeFromStr !== '--' &&
          timeToStr !== '--'
        ) {
          const fromM = parseTimeStringToMinutes(timeFromStr);
          const toM = parseTimeStringToMinutes(timeToStr);
          if (fromM !== null && toM !== null) {
            let diff = toM - fromM;
            if (diff < 0) diff += 24 * 60;
            const computed = diff / 60;
            if (computed > 0) {
              hoursStr = computed.toFixed(2);
            }
          }
        }

        const isEntryRejected = fullText.includes('[REJECTED]') || fullText.toLowerCase().includes('status: rejected');

        const actualMatch = rawReasonText.match(/\[Actual:\s*([\d.]+)\s*hrs?\]/i);
        let actualHoursStr: string | undefined = actualMatch ? actualMatch[1] : undefined;

        const origHoursMatch = rawReasonText.match(/\[(?:OrigHours|OriginalHours):\s*([\d.]+)\s*hrs?\]/i);
        let originalHoursStr: string | undefined = origHoursMatch ? origHoursMatch[1] : undefined;
        const adjReasonMatch = rawReasonText.match(/\[(?:AdjustmentReason|AdjReason):\s*([^\]]+)\]/i);
        let adjustmentReasonStr: string | undefined = adjReasonMatch ? adjReasonMatch[1].trim() : undefined;

        if (blocks.length === 1) {
          if (!originalHoursStr && item.original_total_hours != null && Number(item.original_total_hours) !== Number(hoursStr || item.total_hours || 0)) {
            originalHoursStr = Number(item.original_total_hours).toFixed(2);
          }
          if (!adjustmentReasonStr && item.hours_adjustment_reason && item.hours_adjustment_reason.trim()) {
            adjustmentReasonStr = item.hours_adjustment_reason.trim();
          }
        }
        const isHoursEdited = Boolean(
          (originalHoursStr && Math.abs(parseFloat(originalHoursStr) - parseFloat(hoursStr || '0')) > 0.0001) ||
          adjustmentReasonStr,
        );

        const parsedProofsList = parseProofsFromReasonText(rawReasonText);
        let proofUrl: string | undefined = parsedProofsList[0]?.proofUrl;
        let proofTime: string | undefined = parsedProofsList[0]?.proofTime;
        let proofLocation: string | undefined = parsedProofsList[0]?.proofLocation;
        let proofId: string | undefined = parsedProofsList[0]?.proofId;
        let proofSource: 'photo_proof' | 'gallery' | 'camera' | undefined = parsedProofsList[0]?.proofSource;

        const eventMatch = rawReasonText.match(/\[Event:\s*([^\]]+)\]/i);
        const parsedEventName = eventMatch ? eventMatch[1].trim() : undefined;

        const offsetSourceIdMatch = rawReasonText.match(/\[OffsetSourceId:\s*([^\]]+)\]/i);
        const offsetSourceTxIdMatch = rawReasonText.match(/\[OffsetSourceTxId:\s*([^\]]+)\]/i);
        const offsetSourceLabelMatch = rawReasonText.match(/\[OffsetSource:\s*([^\]]+)\]/i);
        const offsetSourceReasonMatch = rawReasonText.match(/\[OffsetSourceReason:\s*([^\]]+)\]/i);
        const parsedOffsetSourceId = offsetSourceIdMatch ? offsetSourceIdMatch[1].trim() : undefined;
        const parsedOffsetSourceTxId = offsetSourceTxIdMatch ? offsetSourceTxIdMatch[1].trim() : undefined;
        const parsedOffsetSourceLabel = offsetSourceLabelMatch ? offsetSourceLabelMatch[1].trim() : undefined;
        const parsedOffsetSourceReason = offsetSourceReasonMatch ? offsetSourceReasonMatch[1].trim() : undefined;

        const breakMatch = rawReasonText.match(/\[Break:\s*([^\]-]+)\s*-\s*([^\]]+)\]/i);
        const breakTimeFrom = breakMatch ? breakMatch[1].trim() : (item as any)?.break_from ? stripSecondsFromTimeString((item as any).break_from) : undefined;
        const breakTimeTo = breakMatch ? breakMatch[2].trim() : (item as any)?.break_to ? stripSecondsFromTimeString((item as any).break_to) : undefined;
        const breakTime = breakTimeFrom && breakTimeTo ? `${breakTimeFrom} - ${breakTimeTo}` : undefined;

        let cleanReasonText = rawReasonText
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
          .replace(/\[OffsetSourceTxId:\s*[^\]]+\]\s*/gi, '')
          .replace(/\[OffsetSource:\s*[^\]]+\]\s*/gi, '')
          .replace(/\[OffsetSourceReason:\s*[^\]]+\]\s*/gi, '')
          .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
          .replace(/\[Pre-?Approved(?::\s*[^\]]+)?\]\s*/gi, '')
          .trim();

        if (parsedEventName) {
          const escaped = parsedEventName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const repeated = new RegExp(`(?:Event:\\s*)?${escaped}\\s*(?:Event:\\s*)?${escaped}`, 'gi');
          cleanReasonText = cleanReasonText.replace(repeated, `Event: ${parsedEventName}`).trim();
        }

        const isEntryOffset =
          isOffsetEarnTransaction(transactionLabel) ||
          isOffsetEarnTransaction(match[2]);

        if (isEntryOffset) {
          let resolvedDate = item.date_from;
          if (dateStr && dateStr !== '--') {
            const parsedRange = parseEsarfDateRangeStringToYMD(dateStr);
            if (parsedRange?.dateFrom) {
              resolvedDate = parsedRange.dateFrom;
            } else if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
              resolvedDate = dateStr;
            }
          }

          const computedOt = computeOffsetOvertimeHours({
            timeFrom: timeFromStr,
            timeTo: timeToStr,
            dateFrom: resolvedDate,
            timeSchedule: item.time_schedule,
            dayOff: item.day_off,
            breakFrom: breakTimeFrom,
            breakTo: breakTimeTo,
          });

          if (actualMatch) {
            actualHoursStr = actualMatch[1];
          } else if (computedOt !== null && computedOt > 0) {
            actualHoursStr = computedOt.toFixed(2);
          }

          if (!hoursStr || hoursStr === '0' || Number(hoursStr) <= 0) {
            const otHrs = Number(actualHoursStr || computedOt || 0);
            if (otHrs > 0) {
              const credited = calculateCreditedOffsetHours(otHrs);
              if (credited > 0) {
                hoursStr = String(credited);
              }
            }
          }
        }

        parsedEntries.push({
          index: entryNum,
          transactionLabel,
          dateStr: dateStr || '--',
          timeFromStr: timeFromStr || '--',
          timeToStr: timeToStr || '--',
          totalHours: hoursStr || '0',
          actualHours: actualHoursStr,
          originalHours: originalHoursStr,
          adjustmentReason: adjustmentReasonStr,
          isHoursEdited,
          breakTimeFrom,
          breakTimeTo,
          breakTime,
          reason: cleanReasonText || 'No reason provided.',
          eventName: parsedEventName,
          offsetSourceRequestId: parsedOffsetSourceId,
          offsetSourceTransactionId: parsedOffsetSourceTxId,
          offsetSourceLabel: parsedOffsetSourceLabel,
          offsetSourceReason: parsedOffsetSourceReason,
          isRejected: isEntryRejected,
          proofUrl,
          proofTime,
          proofLocation,
          proofId,
          proofSource,
          proofs: parsedProofsList.length > 0 ? parsedProofsList : undefined,
        });
      }
    });

    if (parsedEntries.length > 0) {
      return parsedEntries;
    }
  }

  // Fallback for single entry or legacy format
  const dateStr = formatEsarfDateRange(item.date_from, item.date_to);
  const formatTime = (t?: string | null) => {
    return stripSecondsFromTimeString(t);
  };

  const actualMatch = rawReason.match(/\[Actual:\s*([\d.]+)\s*hrs?\]/i);
  let actualHoursStr: string | undefined = actualMatch ? actualMatch[1] : undefined;

  const origHoursMatch = rawReason.match(/\[(?:OrigHours|OriginalHours):\s*([\d.]+)\s*hrs?\]/i);
  let originalHoursStr: string | undefined = origHoursMatch ? origHoursMatch[1] : undefined;
  const adjReasonMatch = rawReason.match(/\[(?:AdjustmentReason|AdjReason):\s*([^\]]+)\]/i);
  let adjustmentReasonStr: string | undefined = adjReasonMatch ? adjReasonMatch[1].trim() : undefined;

  const parsedProofsList = parseProofsFromReasonText(rawReason);
  let proofUrl: string | undefined = parsedProofsList[0]?.proofUrl;
  let proofTime: string | undefined = parsedProofsList[0]?.proofTime;
  let proofLocation: string | undefined = parsedProofsList[0]?.proofLocation;
  let proofId: string | undefined = parsedProofsList[0]?.proofId;
  let proofSource: 'photo_proof' | 'gallery' | 'camera' | undefined = parsedProofsList[0]?.proofSource;

  const eventMatch = rawReason.match(/\[Event:\s*([^\]]+)\]/i);
  const parsedEventName = eventMatch ? eventMatch[1].trim() : undefined;

  const offsetSourceIdMatch = rawReason.match(/\[OffsetSourceId:\s*([^\]]+)\]/i);
  const offsetSourceTxIdMatch = rawReason.match(/\[OffsetSourceTxId:\s*([^\]]+)\]/i);
  const offsetSourceLabelMatch = rawReason.match(/\[OffsetSource:\s*([^\]]+)\]/i);
  const offsetSourceReasonMatch = rawReason.match(/\[OffsetSourceReason:\s*([^\]]+)\]/i);
  const parsedOffsetSourceId = (item as any)?.source_offset_request_id || (offsetSourceIdMatch ? offsetSourceIdMatch[1].trim() : undefined);
  const parsedOffsetSourceTxId = (item as any)?.source_offset_transaction_id || (offsetSourceTxIdMatch ? offsetSourceTxIdMatch[1].trim() : undefined);
  const parsedOffsetSourceLabel = offsetSourceLabelMatch ? offsetSourceLabelMatch[1].trim() : undefined;
  const parsedOffsetSourceReason = offsetSourceReasonMatch ? offsetSourceReasonMatch[1].trim() : undefined;

  const breakMatch = rawReason.match(/\[Break:\s*([^\]-]+)\s*-\s*([^\]]+)\]/i);
  const breakTimeFrom = breakMatch ? breakMatch[1].trim() : (item as any)?.break_from ? stripSecondsFromTimeString((item as any).break_from) : undefined;
  const breakTimeTo = breakMatch ? breakMatch[2].trim() : (item as any)?.break_to ? stripSecondsFromTimeString((item as any).break_to) : undefined;
  const breakTime = breakTimeFrom && breakTimeTo ? `${breakTimeFrom} - ${breakTimeTo}` : undefined;

  let cleanReason = rawReason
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
    .replace(/\[OffsetSourceTxId:\s*[^\]]+\]\s*/gi, '')
    .replace(/\[OffsetSource:\s*[^\]]+\]\s*/gi, '')
    .replace(/\[OffsetSourceReason:\s*[^\]]+\]\s*/gi, '')
    .replace(/\[Break:\s*[^\]]+\]\s*/gi, '')
    .replace(/\[Pre-?Approved(?::\s*[^\]]+)?\]\s*/gi, '')
    .trim();

  if (parsedEventName) {
    const escaped = parsedEventName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const repeated = new RegExp(`(?:Event:\\s*)?${escaped}\\s*(?:Event:\\s*)?${escaped}`, 'gi');
    cleanReason = cleanReason.replace(repeated, `Event: ${parsedEventName}`).trim();
  }

  const timeFromStr = formatTime(item.time_from);
  const timeToStr = formatTime(item.time_to);
  let totalHours = item.total_hours !== null && item.total_hours !== undefined ? String(item.total_hours) : '0';
  let transactionLabel = 'ESARF Request';
  if (item.transaction_type && item.transaction_type.trim()) {
    const tokens = item.transaction_type.split(/[,/]+/).map((s) => normalizeTransactionToken(s)).filter(Boolean);
    transactionLabel = tokens.length > 0 ? Array.from(new Set(tokens)).join(' / ') : item.transaction_type.trim();
  } else if ((item as any)?.request_type_code === 'overtime') {
    transactionLabel = 'OT';
  } else if ((item as any)?.request_type_code === 'offset_earn') {
    transactionLabel = 'Offset';
  } else if ((item as any)?.request_type_code === 'use_offset') {
    transactionLabel = 'Use Offset';
  } else if ((item as any)?.request_type_name) {
    transactionLabel = (item as any)?.request_type_name;
  }

  const isOffset =
    isOffsetEarnTransaction(transactionLabel) ||
    isOffsetEarnTransaction(item.transaction_type) ||
    (item as any).request_type_code === 'offset_earn';

  if (isOffset) {
    const computedOt = computeOffsetOvertimeHours({
      timeFrom: item.time_from || timeFromStr,
      timeTo: item.time_to || timeToStr,
      dateFrom: item.date_from,
      timeSchedule: item.time_schedule,
      dayOff: item.day_off,
      breakFrom: breakTimeFrom,
      breakTo: breakTimeTo,
    });

    if (actualMatch) {
      actualHoursStr = actualMatch[1];
    } else if (computedOt !== null && computedOt > 0) {
      actualHoursStr = computedOt.toFixed(2);
    }

    if (!totalHours || totalHours === '0' || Number(totalHours) <= 0) {
      const otHrs = Number(actualHoursStr || computedOt || 0);
      if (otHrs > 0) {
        const credited = calculateCreditedOffsetHours(otHrs);
        if (credited > 0) {
          totalHours = String(credited);
        }
      }
    }
  } else if ((!totalHours || totalHours === '0' || Number(totalHours) <= 0) && !isFioOrObOnly(transactionLabel)) {
    const computedOt = computeOffsetOvertimeHours({
      timeFrom: item.time_from || timeFromStr,
      timeTo: item.time_to || timeToStr,
      dateFrom: item.date_from,
      timeSchedule: item.time_schedule,
      dayOff: item.day_off,
      breakFrom: breakTimeFrom,
      breakTo: breakTimeTo,
    });
    if (computedOt !== null && computedOt > 0) {
      totalHours = computedOt.toFixed(2);
    }
  }

  if (!originalHoursStr && item.original_total_hours != null && Math.abs(Number(item.original_total_hours) - Number(totalHours || 0)) > 0.0001) {
    originalHoursStr = Number(item.original_total_hours).toFixed(2);
  }
  if (!adjustmentReasonStr && item.hours_adjustment_reason && item.hours_adjustment_reason.trim()) {
    adjustmentReasonStr = item.hours_adjustment_reason.trim();
  }
  const isHoursEdited = Boolean(
    (originalHoursStr && Math.abs(parseFloat(originalHoursStr) - parseFloat(totalHours || '0')) > 0.0001) ||
    adjustmentReasonStr,
  );

  return [
    {
      index: 1,
      transactionLabel,
      dateStr,
      timeFromStr,
      timeToStr,
      totalHours,
      actualHours: actualHoursStr,
      originalHours: originalHoursStr,
      adjustmentReason: adjustmentReasonStr,
      isHoursEdited,
      breakTimeFrom,
      breakTimeTo,
      breakTime,
      reason: cleanReason || 'No reason provided.',
      eventName: parsedEventName,
      offsetSourceRequestId: parsedOffsetSourceId,
      offsetSourceTransactionId: parsedOffsetSourceTxId,
      offsetSourceLabel: parsedOffsetSourceLabel,
      offsetSourceReason: parsedOffsetSourceReason,
      isRejected: rawReason.includes('[REJECTED]'),
      proofUrl,
      proofTime,
      proofLocation,
      proofId,
      proofSource,
      proofs: parsedProofsList.length > 0 ? parsedProofsList : undefined,
    },
  ];
}

export function isOtOrOffsetTransaction(label?: string | null): boolean {
  if (!label) return false;
  const l = label.trim().toLowerCase();

  // Check if it has OT (Overtime)
  const hasOt = l.includes('overtime') || /\b(ot)\b/i.test(l);

  // Check if it has Offset Earn (and not only "Use Offset")
  const labelWithoutUseOffset = l.replace(/use[_\s-]?offset/gi, '');
  const hasOffsetEarn = labelWithoutUseOffset.includes('offset');

  // Must have OT or Offset (alone or in combination with OB/FIO)
  return hasOt || hasOffsetEarn;
}

export function isRequestEditable(
  item: { request_type_code?: string | null; transaction_type?: string | null } | null,
  entries: ParsedEsarfEntry[],
): boolean {
  if (!item) return false;
  const rtc = item.request_type_code?.toLowerCase();
  if (rtc === 'leave') {
    return false;
  }

  if (entries.length === 0) {
    return isOtOrOffsetTransaction(item.transaction_type);
  }

  // Editable if at least one entry has OT or Offset (alone or combined with OB/FIO, e.g. OB/FIO/OT, OB/FIO/Offset).
  // If the request is only OB, FIO, UT, and use offset (no OT or Offset), it will return false.
  return entries.some((e) => isOtOrOffsetTransaction(e.transactionLabel));
}

export const isOvertimeOrOffset = isOtOrOffsetTransaction;

export function computeEffectiveTotalHours(
  entries: ParsedEsarfEntry[],
  rejectedIndices: number[],
  adjustedHoursMap: Record<number, string>,
  originalTotalHours: number | null,
): number {
  if (entries.length === 0) {
    return originalTotalHours ?? 0;
  }

  const activeEntries = entries.filter((e) => !rejectedIndices.includes(e.index));
  if (activeEntries.length === 0) {
    return 0;
  }

  let sum = 0;
  for (const entry of activeEntries) {
    if (isFioOrObOnly(entry.transactionLabel)) {
      continue;
    }
    const rawVal =
      adjustedHoursMap[entry.index] !== undefined && adjustedHoursMap[entry.index].trim() !== ''
        ? adjustedHoursMap[entry.index]
        : entry.totalHours;
    const hrs = parseFloat(rawVal) || 0;
    sum += hrs;
  }

  return Math.round(sum * 100) / 100;
}

export function buildUpdatedReasonText(
  currentReason: string | null,
  entries: ParsedEsarfEntry[],
  adjustedHoursMap: Record<number, string>,
  rejectedIndices: number[],
  adjustmentReason?: string,
  originalTotalHours?: number | null,
): string {
  let text = currentReason || '';
  const safeAdjReason = (adjustmentReason || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\]/g, ')')
    .trim();

  if (text.includes('[Entry ')) {
    const parts = text.split(/(?=\[Entry\s+\d+\])/i);
    const updatedParts = parts.map((part) => {
      const idxMatch = part.match(/^\[Entry\s+(\d+)\]/i);
      if (!idxMatch) return part;
      const idx = parseInt(idxMatch[1], 10);
      const entry = entries.find((e) => e.index === idx);
      if (!entry) return part;

      let block = part;
      const isRejected = rejectedIndices.includes(idx);
      const rawAdjusted = adjustedHoursMap[idx];
      const hasAdjustedInput = rawAdjusted !== undefined && rawAdjusted.trim() !== '';
      const newHrs = hasAdjustedInput ? parseFloat(rawAdjusted) : NaN;
      const currentHrs = parseFloat(entry.totalHours || '0');
      const didHoursChange =
        hasAdjustedInput &&
        !Number.isNaN(newHrs) &&
        Math.abs(newHrs - (Number.isNaN(currentHrs) ? 0 : currentHrs)) > 0.0001;

      if (didHoursChange) {
        const newHrsFormatted = newHrs.toFixed(2);
        const trueOrigNum = parseFloat(entry.originalHours || entry.totalHours || '0');
        const origHrsFormatted = !Number.isNaN(trueOrigNum)
          ? trueOrigNum.toFixed(2)
          : (entry.originalHours || entry.totalHours || '0.00');

        const entryHoursRegex = new RegExp(`(\\[Entry\\s+${idx}\\][^\n]*?\\()([0-9.]+\\s*hrs?\\))`, 'i');
        if (entryHoursRegex.test(block)) {
          block = block.replace(entryHoursRegex, `$1${newHrsFormatted} hrs)`);
        }

        const trailingWhitespaceMatch = block.match(/(\s*)$/);
        const trailingWs = trailingWhitespaceMatch ? trailingWhitespaceMatch[1] : '';
        let trimmedBlock = block.slice(0, block.length - trailingWs.length);

        trimmedBlock = trimmedBlock
          .replace(/\s*\[(?:OrigHours|OriginalHours):\s*[\d.]+\s*hrs?\]/gi, '')
          .replace(/\s*\[(?:AdjustmentReason|AdjReason):\s*[^\]]+\]/gi, '')
          .trimEnd();

        trimmedBlock += ` [OrigHours: ${origHrsFormatted} hrs]`;
        if (safeAdjReason) {
          trimmedBlock += ` [AdjustmentReason: ${safeAdjReason}]`;
        }
        block = `${trimmedBlock}${trailingWs}`;
      }

      if (isRejected && !/\[REJECTED\]/i.test(block)) {
        const trailingWhitespaceMatch = block.match(/(\s*)$/);
        const trailingWs = trailingWhitespaceMatch ? trailingWhitespaceMatch[1] : '';
        const trimmedBlock = block.slice(0, block.length - trailingWs.length).trimEnd();
        block = `${trimmedBlock} [REJECTED]${trailingWs}`;
      }

      return block;
    });

    return updatedParts.join('');
  }

  // Legacy / single-entry format (no "[Entry N]" prefix)
  const firstEntry = entries[0];
  const idx = firstEntry?.index ?? 1;
  const rawAdjusted = adjustedHoursMap[idx];
  const hasAdjustedInput = rawAdjusted !== undefined && rawAdjusted.trim() !== '';
  const newHrs = hasAdjustedInput ? parseFloat(rawAdjusted) : NaN;
  const currentHrs = parseFloat(firstEntry?.totalHours || String(originalTotalHours ?? 0));
  const didHoursChange =
    hasAdjustedInput &&
    !Number.isNaN(newHrs) &&
    Math.abs(newHrs - (Number.isNaN(currentHrs) ? 0 : currentHrs)) > 0.0001;

  if (didHoursChange) {
    const trueOrigNum = parseFloat(
      firstEntry?.originalHours || firstEntry?.totalHours || String(originalTotalHours ?? 0),
    );
    const origHrsFormatted = !Number.isNaN(trueOrigNum) ? trueOrigNum.toFixed(2) : '0.00';

    let cleaned = text
      .replace(/\s*\[(?:OrigHours|OriginalHours):\s*[\d.]+\s*hrs?\]/gi, '')
      .replace(/\s*\[(?:AdjustmentReason|AdjReason):\s*[^\]]+\]/gi, '')
      .trim();

    const tags = [`[OrigHours: ${origHrsFormatted} hrs]`];
    if (safeAdjReason) {
      tags.push(`[AdjustmentReason: ${safeAdjReason}]`);
    }
    text = cleaned ? `${cleaned} ${tags.join(' ')}` : tags.join(' ');
  }

  return text;
}

export type TimelineStep = {
  title: string;
  subtitle: string;
  date?: string;
  time?: string;
  tone?: 'warning' | 'success' | 'danger' | 'muted' | string;
};

export function HorizontalApprovalTimeline({ steps }: { steps: TimelineStep[] }) {
  const approvalSteps = (steps || []).filter(
    (s) =>
      s.title.toLowerCase() !== 'submitted' &&
      !s.subtitle.toLowerCase().includes('submitted'),
  );

  if (approvalSteps.length === 0) return null;

  return (
    <View style={styles.timelineSubPanel}>
      <View style={styles.timelineHeaderRow}>
        <Users size={14} color="#64748b" strokeWidth={2.2} />
        <Text style={styles.timelineHeaderTitle}>Approval Timeline</Text>
      </View>

      <View style={styles.stepperContainer}>
        {approvalSteps.length > 1 ? <View style={styles.stepperLineTrack} /> : null}

        <View style={styles.stepperColumnsRow}>
          {approvalSteps.map((step, idx) => {
            const isGreen = step.tone === 'approved' || step.tone === 'success';
            const isYellow = step.tone === 'pending' || step.tone === 'warning';
            const isRed = step.tone === 'rejected' || step.tone === 'danger';
            const dotColor = isGreen ? '#22c55e' : isYellow ? '#eab308' : isRed ? '#ef4444' : '#cbd5e1';

            return (
              <View key={idx} style={styles.stepperColumn}>
                <View style={[styles.stepperDot, { backgroundColor: dotColor }]} />
                <Text style={styles.stepTitleText} numberOfLines={2}>
                  {step.title}
                </Text>
                <Text style={styles.stepSubtitleText} numberOfLines={1}>
                  {step.subtitle}
                </Text>
                {step.date ? (
                  <Text style={styles.stepDateText} numberOfLines={1}>
                    {step.date}
                  </Text>
                ) : null}
                {step.time ? (
                  <Text style={styles.stepTimeText} numberOfLines={1}>
                    {step.time}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export function EsarfRequestInfoPanel({
  transactionType,
  timeSchedule,
  dayOff,
  payrollClass,
  leaveType,
  leaveCategory,
  paidDays,
  unpaidDays,
}: {
  transactionType?: string | null;
  timeSchedule?: string | null;
  dayOff?: string | null;
  payrollClass?: string | null;
  leaveType?: string | null;
  leaveCategory?: string | null;
  paidDays?: number | null;
  unpaidDays?: number | null;
}) {
  return (
    <View style={styles.requestInfoSection}>
      <View style={styles.requestInfoHeaderRow}>
        <FileText size={16} color="#0f172a" strokeWidth={2.2} />
        <Text style={styles.requestInfoTitle}>Request Information</Text>
      </View>

      <View style={styles.infoPanelBox}>
        {!leaveType && transactionType ? (
          <>
            <View style={styles.infoRow}>
              <View style={styles.infoLeft}>
                <FileText size={16} color="#64748b" strokeWidth={2} />
                <Text style={styles.infoLabel}>Transaction Type</Text>
              </View>
              <Text style={styles.infoValue}>{transactionType}</Text>
            </View>
            <View style={styles.infoDivider} />
          </>
        ) : null}

        {leaveType ? (
          <>
            <View style={styles.infoRow}>
              <View style={styles.infoLeft}>
                <FileText size={16} color="#64748b" strokeWidth={2} />
                <Text style={styles.infoLabel}>Leave Type</Text>
              </View>
              <Text style={styles.infoValue}>{leaveType}</Text>
            </View>
            <View style={styles.infoDivider} />
          </>
        ) : null}

        {leaveCategory ? (
          <>
            <View style={styles.infoRow}>
              <View style={styles.infoLeft}>
                <CalendarDays size={16} color="#64748b" strokeWidth={2} />
                <Text style={styles.infoLabel}>Leave Category</Text>
              </View>
              <Text style={styles.infoValue}>{leaveCategory}</Text>
            </View>
            <View style={styles.infoDivider} />
          </>
        ) : null}

        {paidDays !== undefined && paidDays !== null && unpaidDays !== undefined && unpaidDays !== null ? (
          <>
            <View style={styles.infoRow}>
              <View style={styles.infoLeft}>
                <Clock3 size={16} color="#64748b" strokeWidth={2} />
                <Text style={styles.infoLabel}>Paid / Unpaid</Text>
              </View>
              <Text style={styles.infoValue}>{`${paidDays}d / ${unpaidDays}d`}</Text>
            </View>
            <View style={styles.infoDivider} />
          </>
        ) : null}

        <View style={styles.infoRow}>
          <View style={styles.infoLeft}>
            <Clock3 size={16} color="#64748b" strokeWidth={2} />
            <Text style={styles.infoLabel}>Time Schedule</Text>
          </View>
          <Text style={styles.infoValue}>{timeSchedule || 'N/A'}</Text>
        </View>

        <View style={styles.infoDivider} />

        <View style={styles.infoRow}>
          <View style={styles.infoLeft}>
            <CalendarDays size={16} color="#64748b" strokeWidth={2} />
            <Text style={styles.infoLabel}>Day Off</Text>
          </View>
          <Text style={styles.infoValue}>{dayOff || 'N/A'}</Text>
        </View>

        <View style={styles.infoDivider} />

        <View style={styles.infoRow}>
          <View style={styles.infoLeft}>
            <Users size={16} color="#64748b" strokeWidth={2} />
            <Text style={styles.infoLabel}>Payroll Class</Text>
          </View>
          <Text style={styles.infoValue}>{payrollClass || 'N/A'}</Text>
        </View>
      </View>
    </View>
  );
}

function EsarfProofCardItem({
  proofItem,
  index,
  total,
  onPress,
}: {
  proofItem: ParsedEsarfProof;
  index: number;
  total: number;
  onPress: (itemDetails?: PhotoProofItem | null) => void;
}) {
  const [thumbLoading, setThumbLoading] = useState(false);
  const [thumbError, setThumbError] = useState(false);
  const [resolvedThumbUri, setResolvedThumbUri] = useState<string>('');
  const [details, setDetails] = useState<PhotoProofItem | null>(null);

  const effectiveUrl = proofItem.proofUrl;
  const directThumbUrl = effectiveUrl ? getDirectProofImageUrl(effectiveUrl) : '';
  const isGallery =
    proofItem.proofSource === 'gallery' ||
    details?.source === 'gallery' ||
    (!proofItem.proofTime && !proofItem.proofLocation && !proofItem.proofId);

  useEffect(() => {
    let active = true;
    if (isGallery || proofItem.proofSource === 'gallery') return;
    if (!effectiveUrl && !proofItem.proofId && !proofItem.proofTime) return;

    fetchPhotoProofDetails(effectiveUrl, {
      proofId: proofItem.proofId,
      timestamp: proofItem.proofTime,
      locationText: proofItem.proofLocation,
    })
      .then((d) => {
        if (!active || !d) return;
        setDetails(d);
        if (d.photoUri) {
          setResolvedThumbUri(d.photoUri);
        }
        if (d.driveFileId && isAppOnline()) {
          const direct = `https://lh3.googleusercontent.com/d/${d.driveFileId}=w400`;
          fetchProofImageAsBlobOrDataUri(direct).then((blobUri) => {
            if (active && blobUri) setResolvedThumbUri(blobUri);
          });
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [effectiveUrl, proofItem.proofId, proofItem.proofTime, proofItem.proofLocation, isGallery]);

  const displayTime = isGallery
    ? (total > 1 ? `Gallery Photo ${index + 1}` : 'Gallery Photo Attached')
    : (details?.dateFormatted && details?.timeDigits
        ? `${details.dateFormatted} • ${details.timeDigits} ${details.timePeriod}`
        : proofItem.proofTime || (total > 1 ? `Photo #${index + 1}` : 'Photo Proof Attached'));
  const displayLocation = isGallery ? null : (details?.locationText || proofItem.proofLocation);

  return (
    <Pressable style={styles.proofAttachmentCard} onPress={() => onPress(isGallery ? null : details)}>
      <View style={styles.proofThumbWrap}>
        {thumbLoading ? (
          <View style={styles.proofThumbOverlay}>
            <ActivityIndicator size="small" color="#2563eb" />
          </View>
        ) : null}
        {thumbError ? (
          <View style={styles.proofThumbOverlay}>
            <ImageIcon size={18} color="#94a3b8" />
          </View>
        ) : Platform.OS === 'web' ? (
          React.createElement('img', {
            src: resolvedThumbUri || directThumbUrl,
            referrerPolicy: 'no-referrer',
            style: {
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: thumbLoading ? 'none' : 'block',
            },
            onLoad: () => setThumbLoading(false),
            onError: () => {
              if (details?.photoUri && resolvedThumbUri !== details.photoUri) {
                setResolvedThumbUri(details.photoUri);
              } else {
                setThumbLoading(false);
                setThumbError(true);
              }
            },
          })
        ) : (
          <Image
            source={{ uri: resolvedThumbUri || directThumbUrl }}
            style={styles.proofThumbImage}
            resizeMode="cover"
            onLoadStart={() => setThumbLoading(true)}
            onLoadEnd={() => setThumbLoading(false)}
            onError={() => {
              if (details?.photoUri && resolvedThumbUri !== details.photoUri) {
                setResolvedThumbUri(details.photoUri);
              } else {
                setThumbLoading(false);
                setThumbError(true);
              }
            }}
          />
        )}
      </View>
      <View style={styles.proofInfoWrap}>
        <View style={styles.proofBadgeRow}>
          <Camera size={13} color="#2563eb" strokeWidth={2.2} />
          <Text style={styles.proofBadgeText}>
            {total > 1 ? `Photo ${index + 1}: ${displayTime}` : displayTime}
          </Text>
        </View>
        {displayLocation ? (
          <View style={styles.proofCardLocationRow}>
            <MapPin size={11} color="#64748b" strokeWidth={2} />
            <Text style={styles.proofCardLocationText} numberOfLines={1}>
              {displayLocation}
            </Text>
          </View>
        ) : (
          <Text style={styles.proofActionHint}>{isGallery ? 'Tap to view gallery photo' : 'Tap to view photo proof'}</Text>
        )}
      </View>
      <Eye size={18} color="#64748b" strokeWidth={2} />
    </Pressable>
  );
}

export function EsarfCardView({
  entry,
  timelineRows,
  showCheckbox,
  isSelected,
  isRejected,
  onToggleSelect,
  onToggleReject,
  hideTimeline,
  isDisabled,
  isEditableHours,
  adjustedHours,
  onHoursChange,
  belowReasonSlot,
}: {
  entry: ParsedEsarfEntry;
  timelineRows?: TimelineStep[];
  showCheckbox?: boolean;
  isSelected?: boolean;
  isRejected?: boolean;
  onToggleSelect?: () => void;
  onToggleReject?: () => void;
  hideTimeline?: boolean;
  isDisabled?: boolean;
  isEditableHours?: boolean;
  adjustedHours?: string;
  onHoursChange?: (val: string) => void;
  belowReasonSlot?: React.ReactNode;
}) {
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);
  const [activeModalProof, setActiveModalProof] = useState<ParsedEsarfProof | null>(null);
  const [activeModalDetails, setActiveModalDetails] = useState<PhotoProofItem | null>(null);
  const inputRef = useRef<TextInput>(null);
  const [isHoursInputFocused, setIsHoursInputFocused] = useState(false);
  const [thumbLoading, setThumbLoading] = useState(false);
  const [thumbError, setThumbError] = useState(false);
  const [resolvedThumbUri, setResolvedThumbUri] = useState<string>('');
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState(false);
  const [modalFallbackAttempted, setModalFallbackAttempted] = useState(false);
  const [modalImageUri, setModalImageUri] = useState<string>('');
  const [proofDetails, setProofDetails] = useState<PhotoProofItem | null>(null);

  const effectiveProofUrl =
    (!isAppOnline() && proofDetails?.photoUri ? proofDetails.photoUri : null) ||
    (proofDetails?.photoUri && (proofDetails.photoUri.startsWith('file:') || proofDetails.photoUri.startsWith('content:') || proofDetails.photoUri.startsWith('data:')) ? proofDetails.photoUri : null) ||
    (proofDetails?.driveFileId ? `https://lh3.googleusercontent.com/d/${proofDetails.driveFileId}=w1000` : null) ||
    proofDetails?.photoUri ||
    proofDetails?.driveWebViewLink ||
    (entry.proofUrl && entry.proofUrl.startsWith('http') ? entry.proofUrl : null) ||
    entry.proofUrl ||
    '';

  const effectiveExternalUrl =
    activeModalDetails?.driveWebViewLink ||
    (activeModalDetails?.driveFileId ? `https://drive.google.com/file/d/${activeModalDetails.driveFileId}/view` : null) ||
    proofDetails?.driveWebViewLink ||
    (proofDetails?.driveFileId ? `https://drive.google.com/file/d/${proofDetails.driveFileId}/view` : null) ||
    (previewProofUrl ? getExternalProofWebUrl(previewProofUrl) : '') ||
    (entry.proofUrl ? getExternalProofWebUrl(entry.proofUrl) : '');

  const directThumbUrl = effectiveProofUrl ? getDirectProofImageUrl(effectiveProofUrl) : '';

  useEffect(() => {
    let active = true;
    const isEntryGallery =
      entry.proofSource === 'gallery' ||
      (!entry.proofTime && !entry.proofLocation && !entry.proofId);

    if (isEntryGallery) {
      setProofDetails(null);
      return;
    }

    if (!entry.proofUrl && !entry.proofId && !entry.proofTime) {
      setProofDetails(null);
      return;
    }

    fetchPhotoProofDetails(entry.proofUrl, {
      timestamp: entry.proofTime,
      locationText: entry.proofLocation,
      proofId: entry.proofId,
      fallbackDateStr: entry.dateStr,
      fallbackTimeStr: entry.timeFromStr,
    }).then((details) => {
      if (active && details) {
        setProofDetails(details);
      }
    });

    return () => {
      active = false;
    };
  }, [entry.proofUrl, entry.proofTime, entry.proofLocation, entry.proofId, entry.dateStr, entry.timeFromStr, entry.proofSource]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    const sourceUrl = effectiveProofUrl || entry.proofUrl;
    if (!sourceUrl) {
      setResolvedThumbUri('');
      return;
    }

    const direct = getDirectProofImageUrl(sourceUrl);
    setThumbLoading(true);
    setThumbError(false);

    if (Platform.OS === 'web' && typeof fetch !== 'undefined') {
      fetchProofImageAsBlobOrDataUri(direct)
        .then((resolved) => {
          if (active) {
            if (resolved.startsWith('blob:')) {
              createdUrl = resolved;
            }
            setResolvedThumbUri(resolved);
            setThumbLoading(false);
          }
        })
        .catch(() => {
          if (active) {
            setResolvedThumbUri(direct);
            setThumbLoading(false);
          }
        });
    } else {
      setResolvedThumbUri(direct);
      setThumbLoading(false);
    }

    return () => {
      active = false;
      if (createdUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [entry.proofUrl, effectiveProofUrl]);

  const openProofModal = (rawUrl?: string, itemProof?: ParsedEsarfProof, itemDetails?: PhotoProofItem | null) => {
    setActiveModalProof(itemProof || null);
    const isGallery =
      itemProof?.proofSource === 'gallery' ||
      itemDetails?.source === 'gallery' ||
      (!itemProof?.proofTime &&
        !itemProof?.proofLocation &&
        !itemProof?.proofId &&
        (!itemDetails || (!itemDetails.timeDigits && !itemDetails.locationText)));

    const activeDetails = isGallery
      ? null
      : (itemDetails || ((entry.proofs && entry.proofs.length > 1) ? null : (entry.proofSource === 'gallery' ? null : proofDetails)));
    setActiveModalDetails(activeDetails || null);

    if (!isGallery && (!activeDetails || !activeDetails.timeDigits) && (itemProof?.proofId || itemProof?.proofTime || rawUrl)) {
      fetchPhotoProofDetails(rawUrl, {
        proofId: itemProof?.proofId,
        timestamp: itemProof?.proofTime,
        locationText: itemProof?.proofLocation,
        source: itemProof?.proofSource || (isGallery ? 'gallery' : undefined),
      }).then((d) => {
        if (d && d.source !== 'gallery' && (d.timeDigits || d.locationText)) {
          setActiveModalDetails(d);
          if (d.photoUri && !isAppOnline()) {
            setModalImageUri(d.photoUri);
          }
        }
      });
    }

    const localUri =
      activeDetails?.photoUri ||
      (rawUrl && (rawUrl.startsWith('file:') || rawUrl.startsWith('content:') || rawUrl.startsWith('data:') || rawUrl.startsWith('/')) ? rawUrl : null);

    const cloudDriveUrl =
      (activeDetails?.driveFileId ? `https://lh3.googleusercontent.com/d/${activeDetails.driveFileId}=w1000` : null) ||
      (activeDetails?.photoUri && activeDetails.photoUri.startsWith('http') ? activeDetails.photoUri : null) ||
      activeDetails?.driveWebViewLink ||
      rawUrl ||
      (isGallery ? '' : effectiveProofUrl) ||
      '';

    const targetUrl = (!isAppOnline() && localUri) ? localUri : (localUri || cloudDriveUrl);
    const direct = getDirectProofImageUrl(targetUrl);
    setModalImageUri(direct);
    setModalLoading(true);
    setModalError(false);
    setModalFallbackAttempted(false);
    setPreviewProofUrl(targetUrl);

    if (Platform.OS === 'web' && typeof fetch !== 'undefined' && direct.startsWith('http')) {
      fetchProofImageAsBlobOrDataUri(direct)
        .then((resolved) => {
          setModalImageUri(resolved);
          setModalLoading(false);
        })
        .catch(() => {
          // let fallback direct URL attempt
        });
    }
  };

  const handleModalImageError = () => {
    const isModalGallery =
      activeModalProof?.proofSource === 'gallery' ||
      activeModalDetails?.source === 'gallery' ||
      (!activeModalProof?.proofTime &&
        !activeModalProof?.proofLocation &&
        !activeModalProof?.proofId &&
        (!activeModalDetails || (!activeModalDetails.timeDigits && !activeModalDetails.locationText)));

    const activeDetails = isModalGallery
      ? null
      : (activeModalDetails || ((entry.proofs && entry.proofs.length > 1) ? null : proofDetails));
    const localUri = activeDetails?.photoUri;

    // 1. Fallback to local photo proof cached file if available
    if (localUri && localUri !== modalImageUri && !modalFallbackAttempted) {
      setModalFallbackAttempted(true);
      setModalImageUri(localUri);
      setModalLoading(false);
      setModalError(false);
      return;
    }

    // 2. If online, try Google Drive thumbnail fallback
    const driveId =
      extractDriveFileId(previewProofUrl) ||
      extractDriveFileId(activeDetails?.driveFileId) ||
      extractDriveFileId(activeDetails?.driveWebViewLink) ||
      extractDriveFileId(activeDetails?.photoUri) ||
      extractDriveFileId(entry.proofUrl);

    if (!modalFallbackAttempted && driveId && isAppOnline()) {
      setModalFallbackAttempted(true);
      const fallbackUrl = `https://drive.google.com/thumbnail?id=${driveId}&sz=w1000`;
      setModalImageUri(fallbackUrl);
      if (Platform.OS === 'web' && typeof fetch !== 'undefined') {
        fetchProofImageAsBlobOrDataUri(fallbackUrl)
          .then((resolved) => {
            setModalImageUri(resolved);
            setModalLoading(false);
          })
          .catch(() => {
            if (localUri) {
              setModalImageUri(localUri);
              setModalLoading(false);
            } else {
              setModalLoading(false);
              setModalError(true);
            }
          });
      }
    } else if (localUri && localUri !== modalImageUri) {
      setModalFallbackAttempted(true);
      setModalImageUri(localUri);
      setModalLoading(false);
    } else {
      setModalLoading(false);
      setModalError(true);
    }
  };

  const isEntryRejected = isRejected ?? entry.isRejected ?? false;
  const isLocked = isDisabled || entry.isRejected;

  const adjustedTimelineRows = React.useMemo(() => {
    if (!timelineRows) return undefined;

    let rows = timelineRows;

    if (!isEntryRejected) return rows;

    const hasPending = rows.some((s) => s.subtitle.toLowerCase().includes('pending'));
    if (hasPending) {
      return rows.map((step) => {
        if (step.subtitle.toLowerCase().includes('pending')) {
          const levelMatch = step.subtitle.match(/L\d+/);
          const levelPrefix = levelMatch ? `${levelMatch[0]} • ` : '';
          return {
            ...step,
            subtitle: `${levelPrefix}Rejected`,
            tone: 'danger',
          };
        }
        return step;
      });
    }

    let lastApproverIndex = -1;
    for (let i = rows.length - 1; i >= 0; i--) {
      const s = rows[i];
      if (s.title.toLowerCase() !== 'submitted' && !s.subtitle.toLowerCase().includes('submitted')) {
        lastApproverIndex = i;
        break;
      }
    }

    return rows.map((step, idx) => {
      if (idx === lastApproverIndex) {
        const levelMatch = step.subtitle.match(/L\d+/);
        const levelPrefix = levelMatch ? `${levelMatch[0]} • ` : '';
        return {
          ...step,
          subtitle: `${levelPrefix}Rejected`,
          tone: 'danger',
        };
      }
      return step;
    });
  }, [timelineRows, isEntryRejected]);

  return (
    <View style={[styles.entryCard, isEntryRejected && styles.entryCardRejected]}>
      {/* Card Header: Yellow Square Badge + Transaction Label + Actions */}
      <View style={styles.entryCardHeader}>
        <View style={styles.headerLeft}>
          <View style={[styles.badgeSquare, isEntryRejected && styles.badgeSquareRejected]}>
            <Text style={styles.badgeText}>{entry.index}</Text>
          </View>
          <Text style={[styles.transactionLabel, isEntryRejected && styles.dashedText]}>
            {entry.transactionLabel}
          </Text>
          {isEntryRejected ? (
            <View style={styles.rejectedBadge}>
              <Text style={styles.rejectedBadgeText}>REJECTED</Text>
            </View>
          ) : null}
        </View>

        {showCheckbox ? (
          <View style={styles.headerActionsRight}>
            {onToggleReject ? (
              <Pressable
                disabled={isLocked}
                style={[
                  styles.entryActionBtn,
                  styles.entryRejectActionBtn,
                  isEntryRejected && styles.entryRejectActionActive,
                  isLocked && { opacity: 0.4 },
                ]}
                onPress={onToggleReject}
                hitSlop={8}
              >
                <X size={13} color={isEntryRejected ? '#ffffff' : '#dc2626'} strokeWidth={2.5} />
              </Pressable>
            ) : null}
            <Pressable
              disabled={isLocked}
              style={[
                styles.cardCheckbox,
                isSelected && styles.cardCheckboxSelected,
                isLocked && { opacity: 0.4 },
              ]}
              onPress={onToggleSelect}
              hitSlop={8}
            >
              {isSelected ? <Check size={13} color="#ffffff" strokeWidth={3} /> : null}
            </Pressable>
          </View>
        ) : null}
      </View>

      <View style={styles.divider} />

      {/* 2-Row Details Grid */}
      <View style={styles.gridRow}>
        <View style={styles.gridCol}>
          <Text style={styles.gridLabel}>Date From-To</Text>
          <Text style={[styles.gridValue, isEntryRejected && styles.dashedText]}>
            {(() => {
              const parsed = entry.dateStr && entry.dateStr !== '--'
                ? parseEsarfDateRangeStringToYMD(entry.dateStr)
                : null;
              if (parsed) return formatReadableDateRange(parsed.dateFrom, parsed.dateTo);
              if (/^\d{4}-\d{2}-\d{2}$/.test(entry.dateStr)) {
                return formatReadableDateRange(entry.dateStr, entry.dateStr);
              }
              return entry.dateStr;
            })()}
          </Text>
        </View>

        {!isFioOrObOnly(entry.transactionLabel) ? (() => {
          const hasPendingHoursEdit = Boolean(
            adjustedHours !== undefined &&
            adjustedHours.trim() !== '' &&
            !Number.isNaN(parseFloat(adjustedHours)) &&
            Math.abs(parseFloat(adjustedHours) - parseFloat(entry.totalHours || '0')) > 0.0001,
          );
          const showEditedBadge = Boolean(hasPendingHoursEdit || entry.isHoursEdited);
          const beforeEditHours = entry.originalHours || (hasPendingHoursEdit ? entry.totalHours : undefined);

          return (
            <View style={styles.gridCol}>
              <View style={styles.gridLabelRow}>
                <Text style={styles.gridLabel}>Total Hrs.</Text>
                {showEditedBadge ? (
                  <View style={styles.editedHoursPill}>
                    <Edit3 size={10} color="#92400e" strokeWidth={2.4} />
                    <Text style={styles.editedHoursPillText}>Edited</Text>
                  </View>
                ) : isEditableHours && !isEntryRejected && !isDisabled ? (
                  <View style={styles.adjustablePill}>
                    <Edit3 size={10} color="#854d0e" strokeWidth={2.4} />
                    <Text style={styles.adjustablePillText}>Editable</Text>
                  </View>
                ) : null}
              </View>

              {isEditableHours && !isEntryRejected && !isDisabled ? (
                <View>
                  <View style={styles.editableHoursRow}>
                    <Pressable
                      style={[
                        styles.hoursInputShell,
                        isHoursInputFocused && styles.hoursInputShellFocused,
                      ]}
                      onPress={() => inputRef.current?.focus()}
                    >
                      <TextInput
                        ref={inputRef}
                        style={styles.hoursInputField}
                        value={
                          adjustedHours !== undefined
                            ? adjustedHours
                            : entry.totalHours != null
                            ? String(entry.totalHours)
                            : ''
                        }
                        onChangeText={onHoursChange}
                        onFocus={() => setIsHoursInputFocused(true)}
                        onBlur={() => setIsHoursInputFocused(false)}
                        keyboardType="decimal-pad"
                        selectTextOnFocus={false}
                        placeholder="0.00"
                        placeholderTextColor="#94a3b8"
                      />
                      <Text style={styles.hoursUnitText}>hrs</Text>
                    </Pressable>
                    {entry.actualHours ? (
                      <View style={styles.actualHoursBadge}>
                        <Text style={styles.actualHoursBadgeText}>
                          Actual: {formatDisplayHours(entry.actualHours)}h
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {beforeEditHours ? (
                    <Text style={styles.originalHoursNote}>
                      Before edit: {formatDisplayHours(beforeEditHours)} hrs
                    </Text>
                  ) : null}
                </View>
              ) : (
                <View>
                  <View style={styles.totalHoursValueRow}>
                    <Text style={[styles.gridValue, isEntryRejected && styles.dashedText]}>
                      {adjustedHours !== undefined ? adjustedHours : entry.totalHours}
                    </Text>
                    {entry.actualHours ? (
                      <View style={styles.actualHoursBadge}>
                        <Text style={styles.actualHoursBadgeText}>
                          Actual: {formatDisplayHours(entry.actualHours)}h
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {beforeEditHours ? (
                    <Text style={styles.originalHoursNote}>
                      Before edit: {formatDisplayHours(beforeEditHours)} hrs
                    </Text>
                  ) : null}
                </View>
              )}
            </View>
          );
        })() : null}
      </View>

      <View style={styles.gridRow}>
        <View style={styles.gridCol}>
          <Text style={styles.gridLabel}>Time From</Text>
          <Text style={[styles.gridValue, isEntryRejected && styles.dashedText]}>{stripSecondsFromTimeString(entry.timeFromStr)}</Text>
        </View>

        <View style={styles.gridCol}>
          <Text style={styles.gridLabel}>Time To</Text>
          <Text style={[styles.gridValue, isEntryRejected && styles.dashedText]}>{stripSecondsFromTimeString(entry.timeToStr)}</Text>
        </View>
      </View>

      {/* Break Time (if set) */}
      {(entry.breakTimeFrom && entry.breakTimeTo) || entry.breakTime ? (
        <View style={styles.breakTimeDetailRow}>
          <View style={styles.breakTimeDetailBadge}>
            <Coffee size={13} color="#475569" strokeWidth={2.4} />
            <Text style={styles.breakTimeDetailLabel}>Break Time:</Text>
            <Text style={[styles.breakTimeDetailValue, isEntryRejected && styles.dashedText]}>
              {entry.breakTime || `${stripSecondsFromTimeString(entry.breakTimeFrom)} - ${stripSecondsFromTimeString(entry.breakTimeTo)}`}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Reason Box */}
      <View style={styles.reasonSection}>
        <Text style={styles.reasonLabel}>Reason</Text>
        <View style={[styles.reasonBox, isEntryRejected && styles.reasonBoxRejected]}>
          <Text style={[styles.reasonText, isEntryRejected && styles.dashedText]}>{entry.reason}</Text>
        </View>
      </View>

      {/* Offset Basis / Approved Offset Source Request (shown to approvers & requester) */}
      {entry.offsetSourceLabel || entry.offsetSourceReason ? (
        <View style={styles.offsetBasisCard}>
          <View style={styles.offsetBasisHeader}>
            <Clock3 size={13} color="#047857" strokeWidth={2.4} />
            <Text style={styles.offsetBasisTitle}>Offset Basis (Approved Offset Request)</Text>
          </View>
          {entry.offsetSourceLabel ? (
            <Text style={[styles.offsetBasisValue, isEntryRejected && styles.dashedText]}>
              {entry.offsetSourceLabel}
            </Text>
          ) : null}
          {entry.offsetSourceReason ? (
            <Text style={[styles.offsetBasisReason, isEntryRejected && styles.dashedText]}>
              Reason: “{entry.offsetSourceReason}”
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Hours Adjusted Indicator & Reason (shown when approver edited total hours) */}
      {entry.isHoursEdited || entry.originalHours || entry.adjustmentReason ? (
        <View style={styles.hoursAdjustmentCard}>
          <View style={styles.hoursAdjustmentHeader}>
            <View style={styles.hoursAdjustmentTitleRow}>
              <Edit3 size={13} color="#b45309" strokeWidth={2.4} />
              <Text style={styles.hoursAdjustmentTitle}>Total Hours Edited</Text>
            </View>
            {entry.originalHours ? (
              <View style={styles.hoursAdjustmentDiffPill}>
                <Text style={styles.hoursAdjustmentDiffText}>
                  {formatDisplayHours(entry.originalHours)} hrs → {formatDisplayHours(entry.totalHours)} hrs
                </Text>
              </View>
            ) : null}
          </View>
          {entry.adjustmentReason ? (
            <View style={styles.hoursAdjustmentReasonWrap}>
              <Text style={styles.hoursAdjustmentReasonLabel}>Adjustment Reason</Text>
              <Text style={styles.hoursAdjustmentReasonText}>{entry.adjustmentReason}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Optional slot below Reason (e.g. Scheduled OT Photo Proof card/notice) */}
      {belowReasonSlot}

      {/* Attached Photo Proofs (up to 5) */}
      {(() => {
        const isEntryGallery =
          entry.proofSource === 'gallery' ||
          (!entry.proofTime && !entry.proofLocation && !entry.proofId && Boolean(entry.proofUrl));

        const proofsToRender: ParsedEsarfProof[] =
          entry.proofs && entry.proofs.length > 0
            ? entry.proofs
            : entry.proofUrl || entry.proofId || (isEntryGallery ? null : proofDetails)
            ? [
                {
                  proofUrl: effectiveProofUrl || entry.proofUrl || '',
                  proofTime: isEntryGallery
                    ? undefined
                    : (proofDetails?.dateFormatted
                        ? `${proofDetails.dateFormatted} • ${proofDetails.timeDigits} ${proofDetails.timePeriod}`
                        : entry.proofTime),
                  proofLocation: isEntryGallery ? undefined : (proofDetails?.locationText || entry.proofLocation),
                  proofId: isEntryGallery ? undefined : (proofDetails?.id || entry.proofId),
                  proofSource: isEntryGallery ? 'gallery' : (entry.proofSource || 'photo_proof'),
                },
              ]
            : [];

        if (proofsToRender.length === 0) return null;

        return (
          <View style={styles.proofAttachmentSection}>
            <Text style={styles.proofAttachmentLabel}>
              Attached Photo Proof{proofsToRender.length > 1 ? `s (${proofsToRender.length})` : ''}
            </Text>
            <View style={{ gap: 8, marginTop: 4 }}>
              {proofsToRender.map((pr, pIdx) => (
                <EsarfProofCardItem
                  key={`${pr.proofUrl}-${pIdx}`}
                  proofItem={pr}
                  index={pIdx}
                  total={proofsToRender.length}
                  onPress={(itemDetails) => openProofModal(pr.proofUrl, pr, itemDetails)}
                />
              ))}
            </View>
          </View>
        );
      })()}

      {/* Proof Preview Modal */}
      {previewProofUrl ? (
        <Modal
          visible={Boolean(previewProofUrl)}
          transparent
          animationType="fade"
          onRequestClose={() => setPreviewProofUrl(null)}
        >
          <View style={styles.proofModalBackdrop}>
            <View style={styles.proofModalCard}>
              <View style={styles.proofModalHeader}>
                {(() => {
                  const isModalGallery =
                    activeModalProof?.proofSource === 'gallery' ||
                    activeModalDetails?.source === 'gallery' ||
                    (!activeModalProof?.proofTime &&
                      !activeModalProof?.proofLocation &&
                      !activeModalProof?.proofId &&
                      (!activeModalDetails || (!activeModalDetails.timeDigits && !activeModalDetails.locationText)));

                  const modalDetails = isModalGallery
                    ? null
                    : (activeModalDetails || ((entry.proofs && entry.proofs.length > 1) ? null : proofDetails));

                  const photoIndex = activeModalProof && entry.proofs && entry.proofs.length > 1
                    ? (entry.proofs.findIndex((p) => p.proofUrl === activeModalProof.proofUrl) + 1) || 1
                    : 1;

                  return (
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Camera size={16} color="#0284c7" strokeWidth={2.2} />
                        <Text style={styles.proofModalTitle}>
                          {isModalGallery
                            ? `Gallery Photo${entry.proofs && entry.proofs.length > 1 ? ` #${photoIndex}` : ''} (Request #${entry.index})`
                            : `Attached Proof${entry.proofs && entry.proofs.length > 1 ? ` #${photoIndex}` : ''} (Request #${entry.index})`}
                        </Text>
                      </View>
                      {!isModalGallery && (activeModalProof?.proofTime || modalDetails) ? (
                        <Text style={styles.proofModalSubtitle} numberOfLines={1}>
                          {activeModalProof?.proofTime ||
                            (modalDetails?.dateFormatted && modalDetails?.timeDigits
                              ? `${modalDetails.dateFormatted} • ${modalDetails.timeDigits} ${modalDetails.timePeriod}`
                              : '')}
                          {activeModalProof?.proofLocation
                            ? ` • ${activeModalProof.proofLocation}`
                            : modalDetails?.locationText
                            ? ` • ${modalDetails.locationText}`
                            : modalDetails?.employeeName
                            ? ` • ${modalDetails.employeeName}`
                            : ''}
                        </Text>
                      ) : null}
                    </View>
                  );
                })()}
                <Pressable
                  onPress={() => setPreviewProofUrl(null)}
                  style={styles.proofModalCloseBtn}
                  hitSlop={8}
                  accessibilityLabel="Close proof preview"
                >
                  <X size={20} color="#64748b" strokeWidth={2.4} />
                </Pressable>
              </View>

              <View style={styles.proofModalBody}>
                {modalLoading ? (
                  <View style={styles.proofModalLoaderWrap}>
                    <ActivityIndicator size="large" color="#38bdf8" />
                    <Text style={styles.proofModalLoaderText}>Loading proof image...</Text>
                  </View>
                ) : null}

                {modalError ? (
                  <View style={styles.proofModalErrorWrap}>
                    <ImageIcon size={44} color="#64748b" strokeWidth={1.8} />
                    <Text style={styles.proofModalErrorTitle}>Preview Unavailable</Text>
                    <Text style={styles.proofModalErrorSubtitle}>
                      The photo proof could not be rendered directly. Tap below to view in your browser.
                    </Text>
                  </View>
                ) : Platform.OS === 'web' ? (
                  React.createElement('img', {
                    src: modalImageUri || getDirectProofImageUrl(previewProofUrl),
                    referrerPolicy: 'no-referrer',
                    style: {
                      width: '100%',
                      height: '100%',
                      objectFit: 'contain',
                      display: modalLoading ? 'none' : 'block',
                    },
                    onLoad: () => setModalLoading(false),
                    onError: handleModalImageError,
                  })
                ) : (
                  <Image
                    source={{ uri: modalImageUri || getDirectProofImageUrl(previewProofUrl) }}
                    style={styles.proofModalImage}
                    resizeMode="contain"
                    onLoadStart={() => setModalLoading(true)}
                    onLoadEnd={() => setModalLoading(false)}
                    onError={handleModalImageError}
                  />
                )}

                {/* Watermark Overlay (Bottom-Left) */}
                {(() => {
                  const isModalGallery =
                    activeModalProof?.proofSource === 'gallery' ||
                    activeModalDetails?.source === 'gallery' ||
                    (!activeModalProof?.proofTime &&
                      !activeModalProof?.proofLocation &&
                      !activeModalProof?.proofId &&
                      (!activeModalDetails || (!activeModalDetails.timeDigits && !activeModalDetails.locationText)));

                  if (isModalGallery) return null;
                  const modalDetails = activeModalDetails || ((entry.proofs && entry.proofs.length > 1) ? null : proofDetails);
                  if (modalLoading || modalError || !modalDetails) return null;
                  if (!modalDetails.timeDigits && !modalDetails.locationText) return null;
                  return (
                    <>
                      <View style={styles.proofWatermarkGradient} pointerEvents="none" />
                      <View style={styles.proofWatermarkContainer} pointerEvents="none">
                        <View style={styles.proofWatermarkTimeRow}>
                          <Text style={styles.proofWatermarkTime}>
                            {modalDetails.timeDigits}
                            <Text style={styles.proofWatermarkPeriod}> {modalDetails.timePeriod}</Text>
                          </Text>
                          <View style={styles.proofWatermarkDivider} />
                          <View style={styles.proofWatermarkDateCol}>
                            <Text style={styles.proofWatermarkDate}>{modalDetails.dateFormatted}</Text>
                            <Text style={styles.proofWatermarkDay}>{modalDetails.dayFormatted}</Text>
                          </View>
                        </View>
                        {modalDetails.locationText ? (
                          <View style={styles.proofWatermarkLocationRow}>
                            <Text style={styles.proofWatermarkLocation} numberOfLines={3}>
                              {modalDetails.locationText}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </>
                  );
                })()}
              </View>

              <View style={styles.proofModalFooter}>
                {effectiveExternalUrl.startsWith('http') ? (
                  <Pressable
                    style={styles.proofModalExternalBtn}
                    onPress={() => Linking.openURL(effectiveExternalUrl)}
                  >
                    <ExternalLink size={14} color="#ffffff" strokeWidth={2.2} />
                    <Text style={styles.proofModalExternalText}>Open External Link</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  style={styles.proofModalCloseFooterBtn}
                  onPress={() => setPreviewProofUrl(null)}
                >
                  <Text style={styles.proofModalCloseFooterText}>Close</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Horizontal Approval Timeline */}
      {!hideTimeline && adjustedTimelineRows && adjustedTimelineRows.length > 0 ? (
        <HorizontalApprovalTimeline steps={adjustedTimelineRows} />
      ) : null}
    </View>
  );
}

export type RequestCardDetailsItem = {
  request_type_code?: string | null;
  request_type_name?: string | null;
  transaction_type?: string | null;
  date_from?: string | null;
  date_to?: string | null;
  time_from?: string | null;
  time_to?: string | null;
  total_hours?: number | null;
  original_total_hours?: number | null;
  hours_adjustment_reason?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  total_days?: number | null;
  reason?: string | null;
};

function formatCombinedTimeRange(timeFrom?: string | null, timeTo?: string | null): string {
  const rawFrom = timeFrom ? stripSecondsFromTimeString(timeFrom).trim() : '';
  const rawTo = timeTo ? stripSecondsFromTimeString(timeTo).trim() : '';
  const cleanFrom = rawFrom && rawFrom !== '--' && rawFrom !== '--:--' && rawFrom !== '—' ? rawFrom : '';
  const cleanTo = rawTo && rawTo !== '--' && rawTo !== '--:--' && rawTo !== '—' ? rawTo : '';
  if (cleanFrom && cleanTo) return `${cleanFrom} - ${cleanTo}`;
  return cleanFrom || cleanTo;
}

/**
 * Compact inline details displayed on Request and Approval list cards
 * (Date From-To, Total Hrs./Days, and combined Time From - Time To) without
 * field labels, aligned alongside the submission date/time block.
 */
export const RequestCardDetailsGrid = React.memo(function RequestCardDetailsGrid({
  item,
}: {
  item: RequestCardDetailsItem;
}) {
  if (!item) return null;

  const code = (item.request_type_code || '').toLowerCase().trim();
  const trans = (item.transaction_type || '').toLowerCase();

  // Skip for employee perks (discount / charge)
  if (code === 'discount' || code === 'charge') {
    return null;
  }

  // Leave requests: Date From-To and Total Days
  if (code === 'leave') {
    const startDate = item.start_date || item.date_from;
    const endDate = item.end_date || item.date_to || startDate;
    if (!startDate && item.total_days == null) return null;

    const dateRange = startDate ? formatReadableDateRange(startDate, endDate) : '';
    const daysNum = item.total_days != null ? Number(item.total_days) : null;
    const daysLabel =
      daysNum != null && !Number.isNaN(daysNum)
        ? `${formatDisplayHours(String(daysNum))} ${daysNum === 1 ? 'day' : 'days'}`
        : '';

    return (
      <View style={styles.cardDetailsGrid}>
        <View style={styles.cardDetailsPrimaryRow}>
          {dateRange ? (
            <Text style={styles.cardDetailsValue} numberOfLines={1}>
              {dateRange}
            </Text>
          ) : null}
          {dateRange && daysLabel ? <Text style={styles.cardDetailsSeparator}>•</Text> : null}
          {daysLabel ? (
            <Text style={styles.cardDetailsHours} numberOfLines={1}>
              {daysLabel}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }

  // Travel Order requests: Date From-To + combined Departure/Return Time (if set)
  const isTravel =
    code === 'travel_order' ||
    code === 'travel' ||
    code === 'official_travel' ||
    code === 'official_travel_order' ||
    code === 'to' ||
    trans.includes('travel order') ||
    trans.includes('official travel');

  if (isTravel) {
    const startDate = item.date_from || item.start_date;
    const endDate = item.date_to || item.end_date || startDate;
    const dateRange = startDate ? formatReadableDateRange(startDate, endDate) : '';
    const timeRange = formatCombinedTimeRange(item.time_from, item.time_to);

    if (!dateRange && !timeRange) return null;

    return (
      <View style={styles.cardDetailsGrid}>
        {dateRange ? (
          <View style={styles.cardDetailsPrimaryRow}>
            <Text style={styles.cardDetailsValue} numberOfLines={1}>
              {dateRange}
            </Text>
          </View>
        ) : null}
        {timeRange ? (
          <Text style={styles.cardDetailsTimeValue} numberOfLines={1}>
            {timeRange}
          </Text>
        ) : null}
      </View>
    );
  }

  // ESARF / Pre-approved OT requests: Date From-To, Total Hrs., combined Time From - Time To
  const entries = parseEsarfEntries(item);
  const firstEntry = entries[0];
  const isMulti = entries.length > 1;

  const parsedFirstEntryDates =
    firstEntry?.dateStr && firstEntry.dateStr !== 'mm/dd-dd/yyyy'
      ? parseEsarfDateRangeStringToYMD(firstEntry.dateStr)
      : null;

  const dateRange = isMulti && item.date_from
    ? formatReadableDateRange(item.date_from, item.date_to || item.date_from)
    : parsedFirstEntryDates
      ? formatReadableDateRange(parsedFirstEntryDates.dateFrom, parsedFirstEntryDates.dateTo)
      : item.date_from
        ? formatReadableDateRange(item.date_from, item.date_to || item.date_from)
        : firstEntry?.dateStr && firstEntry.dateStr !== 'mm/dd-dd/yyyy'
          ? firstEntry.dateStr
          : '';

  const hideHours = entries.length > 0 && entries.every((e) => isFioOrObOnly(e.transactionLabel));
  const rawHours = isMulti && item.total_hours != null
    ? String(item.total_hours)
    : firstEntry?.totalHours || (item.total_hours != null ? String(item.total_hours) : '');
  const formattedHours = rawHours && !hideHours ? `${formatDisplayHours(rawHours)} hrs` : '';
  const hasEditedHours = entries.some((e) => e.isHoursEdited) || Boolean(
    item.original_total_hours != null &&
    item.total_hours != null &&
    Math.abs(Number(item.original_total_hours) - Number(item.total_hours)) > 0.0001,
  );

  const timeRange = formatCombinedTimeRange(
    firstEntry?.timeFromStr || item.time_from,
    firstEntry?.timeToStr || item.time_to,
  );

  if (!dateRange && !formattedHours && !timeRange) {
    return null;
  }

  return (
    <View style={styles.cardDetailsGrid}>
      {dateRange || formattedHours ? (
        <View style={styles.cardDetailsPrimaryRow}>
          {dateRange ? (
            <Text style={styles.cardDetailsValue} numberOfLines={1}>
              {dateRange}
            </Text>
          ) : null}
          {isMulti ? (
            <View style={styles.cardDetailsMultiBadge}>
              <Text style={styles.cardDetailsMultiBadgeText}>+{entries.length - 1}</Text>
            </View>
          ) : null}
          {dateRange && formattedHours ? <Text style={styles.cardDetailsSeparator}>•</Text> : null}
          {formattedHours ? (
            <Text style={styles.cardDetailsHours} numberOfLines={1}>
              {formattedHours}
            </Text>
          ) : null}
          {hasEditedHours ? (
            <View style={styles.cardDetailsEditedBadge}>
              <Text style={styles.cardDetailsEditedBadgeText}>Edited</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {timeRange ? (
        <Text style={styles.cardDetailsTimeValue} numberOfLines={1}>
          {timeRange}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  requestInfoSection: {
    marginHorizontal: spacing.md,
    marginTop: 12,
    marginBottom: 12,
  },
  requestInfoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  requestInfoTitle: {
    fontSize: 16,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  infoPanelBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#ffffff',
    paddingHorizontal: 14,
    paddingVertical: 2,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
  },
  infoLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  infoLabel: {
    fontSize: 13,
    color: '#64748b',
    fontWeight: fontWeights.bold,
  },
  infoValue: {
    fontSize: 13,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  infoDivider: {
    height: 1,
    backgroundColor: '#f1f5f9',
  },
  entryCard: {
    marginHorizontal: spacing.md,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#ffffff',
    padding: 11,
    marginBottom: 10,
  },
  entryCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  cardCheckbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#94a3b8',
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardCheckboxSelected: {
    borderColor: '#2563eb',
    backgroundColor: '#2563eb',
  },
  badgeSquare: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#eab308',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 13,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  transactionLabel: {
    fontSize: 16,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  divider: {
    height: 1,
    backgroundColor: '#e2e8f0',
    marginVertical: 8,
  },
  gridRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
    marginBottom: 8,
  },
  gridCol: {
    flex: 1,
    minWidth: 0,
  },
  gridLabel: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#94a3b8',
    marginBottom: 3,
  },
  gridLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 3,
  },
  adjustablePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#fef9c3',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#fef08a',
  },
  adjustablePillText: {
    fontSize: 9,
    fontWeight: fontWeights.bold,
    color: '#854d0e',
  },
  hoursInputShell: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
    backgroundColor: '#ffffff',
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 34,
    width: 96,
    minWidth: 92,
    maxWidth: 110,
    overflow: 'hidden',
  },
  hoursInputShellFocused: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
  },
  hoursInputField: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    height: '100%',
    fontSize: 14,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
    paddingVertical: 0,
    paddingHorizontal: 0,
    backgroundColor: 'transparent',
    ...(Platform.OS === 'android'
      ? {
          includeFontPadding: false,
          textAlignVertical: 'center' as const,
        }
      : {}),
    ...(Platform.OS === 'web'
      ? ({
          outlineStyle: 'none',
          outlineWidth: 0,
          boxShadow: 'none',
        } as any)
      : {}),
  },
  hoursUnitText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#64748b',
    marginLeft: 3,
  },
  originalHoursNote: {
    fontSize: 10.5,
    color: '#b45309',
    fontWeight: fontWeights.semibold,
    marginTop: 2,
  },
  editedHoursPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fcd34d',
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  editedHoursPillText: {
    fontSize: 9.5,
    fontWeight: fontWeights.bold,
    color: '#92400e',
  },
  hoursAdjustmentCard: {
    marginTop: 8,
    backgroundColor: '#fffbeb',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fde68a',
    padding: 9,
    gap: 5,
  },
  offsetBasisCard: {
    marginTop: 8,
    backgroundColor: '#f0fdf4',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#bbf7d0',
    padding: 9,
    gap: 3,
  },
  offsetBasisHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  offsetBasisTitle: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#047857',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  offsetBasisValue: {
    fontSize: 12.5,
    fontWeight: fontWeights.bold,
    color: '#065f46',
  },
  offsetBasisReason: {
    fontSize: 12,
    lineHeight: 17,
    color: '#047857',
    fontStyle: 'italic',
    marginTop: 2,
  },
  hoursAdjustmentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  hoursAdjustmentTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  hoursAdjustmentTitle: {
    fontSize: 11.5,
    fontWeight: fontWeights.bold,
    color: '#92400e',
  },
  hoursAdjustmentDiffPill: {
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fcd34d',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  hoursAdjustmentDiffText: {
    fontSize: 10.5,
    fontWeight: fontWeights.bold,
    color: '#92400e',
  },
  hoursAdjustmentReasonWrap: {
    marginTop: 2,
    paddingTop: 5,
    borderTopWidth: 1,
    borderTopColor: '#fde68a',
  },
  hoursAdjustmentReasonLabel: {
    fontSize: 10.5,
    fontWeight: fontWeights.bold,
    color: '#b45309',
    marginBottom: 2,
  },
  hoursAdjustmentReasonText: {
    fontSize: 12.5,
    color: '#451a03',
    lineHeight: 17,
  },
  totalHoursValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  editableHoursRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  actualHoursBadge: {
    backgroundColor: '#eff6ff',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    alignSelf: 'center',
  },
  actualHoursBadgeText: {
    fontSize: 10,
    fontWeight: fontWeights.heavy,
    color: '#1d4ed8',
  },
  gridValue: {
    fontSize: 13,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  breakTimeDetailRow: {
    marginTop: 6,
    marginBottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  breakTimeDetailBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#f8fafc',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  breakTimeDetailLabel: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#64748b',
  },
  breakTimeDetailValue: {
    fontSize: 11,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  reasonSection: {
    marginTop: 2,
  },
  reasonLabel: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
    color: '#94a3b8',
    marginBottom: 4,
  },
  reasonBox: {
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 8,
  },
  reasonText: {
    fontSize: 13,
    color: '#334155',
    lineHeight: 18,
  },
  timelineSubPanel: {
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 10,
    marginTop: 10,
  },
  timelineHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 12,
  },
  timelineHeaderTitle: {
    fontSize: 13,
    fontWeight: fontWeights.heavy,
    color: '#334155',
  },
  stepperContainer: {
    marginTop: 4,
    paddingVertical: 2,
    position: 'relative',
  },
  stepperLineTrack: {
    position: 'absolute',
    top: 5,
    left: 20,
    right: 20,
    height: 2,
    backgroundColor: '#e2e8f0',
    zIndex: 0,
  },
  stepperColumnsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 1,
  },
  stepperColumn: {
    flex: 1,
    alignItems: 'flex-start',
    paddingRight: 4,
  },
  stepperDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginBottom: 6,
    borderWidth: 1.5,
    borderColor: '#ffffff',
  },
  stepTitleText: {
    fontSize: 11,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  stepSubtitleText: {
    fontSize: 10,
    color: '#64748b',
  },
  stepDateText: {
    fontSize: 9,
    color: '#94a3b8',
    marginTop: 2,
  },
  stepTimeText: {
    fontSize: 9,
    color: '#94a3b8',
  },
  entryCardRejected: {
    opacity: 0.65,
    backgroundColor: '#f8fafc',
    borderColor: '#cbd5e1',
    borderStyle: 'dashed',
  },
  badgeSquareRejected: {
    backgroundColor: '#94a3b8',
  },
  dashedText: {
    textDecorationLine: 'line-through',
    color: '#64748b',
  },
  rejectedBadge: {
    backgroundColor: '#fee2e2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginLeft: 6,
  },
  rejectedBadgeText: {
    fontSize: 10,
    fontWeight: fontWeights.bold,
    color: '#dc2626',
  },
  headerActionsRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  entryActionBtn: {
    width: 22,
    height: 22,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryRejectActionBtn: {
    borderWidth: 1,
    borderColor: '#fca5a5',
    backgroundColor: '#fef2f2',
  },
  entryRejectActionActive: {
    backgroundColor: '#dc2626',
    borderColor: '#dc2626',
  },
  reasonBoxRejected: {
    backgroundColor: '#f1f5f9',
  },
  proofAttachmentSection: {
    marginTop: 10,
  },
  proofAttachmentLabel: {
    fontSize: 12,
    fontWeight: fontWeights.semibold,
    color: '#64748b',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  proofAttachmentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    backgroundColor: '#f8fafc',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 12,
  },
  proofThumbWrap: {
    width: 44,
    height: 44,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: '#e2e8f0',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  proofThumbOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f1f5f9',
  },
  proofThumbImage: {
    width: '100%',
    height: '100%',
  },
  proofInfoWrap: {
    flex: 1,
  },
  proofBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  proofBadgeText: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#1e293b',
  },
  proofCardLocationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
  },
  proofCardLocationText: {
    fontSize: 11,
    color: '#64748b',
    flex: 1,
  },
  proofActionHint: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 2,
  },
  proofModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  proofModalCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    overflow: 'hidden',
    maxHeight: '92%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 8,
  },
  proofModalHeader: {
    backgroundColor: '#ffffff',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  proofModalTitle: {
    color: '#0f172a',
    fontSize: 15,
    fontWeight: fontWeights.bold,
  },
  proofModalSubtitle: {
    color: '#64748b',
    fontSize: 11,
    marginTop: 2,
    fontWeight: fontWeights.medium,
  },
  proofModalCloseBtn: {
    padding: 4,
  },
  proofModalBody: {
    width: '100%',
    height: 400,
    backgroundColor: '#020617',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  proofWatermarkGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 140,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    zIndex: 3,
  },
  proofWatermarkContainer: {
    position: 'absolute',
    bottom: 12,
    left: 14,
    right: 14,
    zIndex: 4,
  },
  proofWatermarkTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  proofWatermarkTime: {
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '300',
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 4,
  },
  proofWatermarkPeriod: {
    fontSize: 18,
    lineHeight: 22,
    fontWeight: fontWeights.heavy,
    color: '#facc15',
  },
  proofWatermarkDivider: {
    width: 2,
    height: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.7)',
    marginHorizontal: 6,
  },
  proofWatermarkDateCol: {
    justifyContent: 'center',
  },
  proofWatermarkDate: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: fontWeights.semibold,
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },
  proofWatermarkDay: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: fontWeights.medium,
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },
  proofWatermarkLocationRow: {
    marginTop: 4,
    flexDirection: 'row',
  },
  proofWatermarkLocation: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: fontWeights.medium,
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.95)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 4,
  },
  proofModalLoaderWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(2, 6, 23, 0.75)',
    zIndex: 2,
  },
  proofModalLoaderText: {
    color: '#94a3b8',
    fontSize: 13,
    fontWeight: fontWeights.medium,
  },
  proofModalErrorWrap: {
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  proofModalErrorTitle: {
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: fontWeights.bold,
  },
  proofModalErrorSubtitle: {
    color: '#94a3b8',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
    maxWidth: 280,
  },
  proofModalImage: {
    width: '100%',
    height: 400,
    backgroundColor: '#020617',
  },
  proofModalFooter: {
    backgroundColor: '#ffffff',
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  proofModalExternalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#2563eb',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  proofModalExternalText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: fontWeights.semibold,
  },
  proofModalCloseFooterBtn: {
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  proofModalCloseFooterText: {
    color: '#334155',
    fontSize: 13,
    fontWeight: fontWeights.semibold,
  },
  cardDetailsGrid: {
    gap: 3,
  },
  cardDetailsPrimaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  cardDetailsValue: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  cardDetailsSeparator: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.bold,
    color: '#94a3b8',
  },
  cardDetailsHours: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: fontWeights.semibold,
    color: '#334155',
  },
  cardDetailsTimeValue: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.medium,
    color: '#475569',
  },
  cardDetailsMultiBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: '#e0f2fe',
    borderWidth: 1,
    borderColor: '#bae6fd',
  },
  cardDetailsMultiBadgeText: {
    fontSize: 9.5,
    fontWeight: fontWeights.bold,
    color: '#0369a1',
  },
  cardDetailsEditedBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fcd34d',
  },
  cardDetailsEditedBadgeText: {
    fontSize: 9.5,
    fontWeight: fontWeights.bold,
    color: '#92400e',
  },
});
