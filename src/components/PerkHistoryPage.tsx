import React, { useEffect, useMemo, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  BackHandler,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  BadgePercent,
  CheckCircle2,
  Clock3,
  FileText,
  Receipt,
  ShoppingCart,
  XCircle,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, fontWeights, radius, spacing } from '../theme';
import { getScreenBottomPadding } from '../utils/safeArea';
import {
  formatPhpAmount,
  loadMyPayrollDeductions,
  loadPerkAccessStatus,
  type EmployeePayrollDeduction,
  type PerkAccessStatus,
} from '../services/perks';
import {
  loadMyRequests,
  loadMyRequestsCached,
  type MyRequest,
} from '../services/requests';
import { TopBar } from './TopBar';

type PerkHistoryPageProps = {
  name?: string | null;
  username?: string | null;
  photoUrl?: string | null;
  notificationCount?: number;
  onAssistant?: () => void;
  onNotifications?: () => void;
  onClose: () => void;
  initialTab?: 'deductions' | 'requests';
  initialDeductions?: EmployeePayrollDeduction[];
  initialRequests?: MyRequest[];
  initialAccessStatus?: PerkAccessStatus | null;
  hasTabBar?: boolean;
};

function filterPerkRequests(rows: MyRequest[]): MyRequest[] {
  return rows.filter((r) => {
    const code = (r.request_type_code || '').toLowerCase();
    return (
      code === 'employee_discount' ||
      code === 'employee_charge' ||
      Boolean(r.perk_approval_code || r.perk_benefit)
    );
  });
}

function formatHistoryDate(dateStr?: string | null) {
  if (!dateStr) return 'N/A';
  try {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return dateStr;
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(d);
  } catch {
    return dateStr;
  }
}

export function PerkHistoryPage({
  name,
  username,
  photoUrl,
  notificationCount = 0,
  onAssistant,
  onNotifications,
  onClose,
  initialTab = 'deductions',
  initialDeductions = [],
  initialRequests = [],
  initialAccessStatus = null,
  hasTabBar = true,
}: PerkHistoryPageProps) {
  const [activeTab, setActiveTab] = useState<'deductions' | 'requests'>(initialTab);
  const [payrollDeductions, setPayrollDeductions] = useState<EmployeePayrollDeduction[]>(initialDeductions);
  const [perkRequests, setPerkRequests] = useState<MyRequest[]>(initialRequests);
  const [accessStatus, setAccessStatus] = useState<PerkAccessStatus | null>(initialAccessStatus);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = async (isManualRefresh = false) => {
    const hasData = (activeTab === 'deductions' ? payrollDeductions : perkRequests).length > 0;
    if (isManualRefresh) {
      setRefreshing(true);
    } else if (!hasData) {
      setLoading(true);
    }

    try {
      const [deductions, cachedReqs, freshReqs, status] = await Promise.all([
        loadMyPayrollDeductions().catch(() => null),
        loadMyRequestsCached().catch(() => null),
        loadMyRequests(true).catch(() => null),
        loadPerkAccessStatus().catch(() => null),
      ]);
      if (deductions) setPayrollDeductions(deductions);
      if (status) setAccessStatus(status);
      if (freshReqs) {
        setPerkRequests(filterPerkRequests(freshReqs));
      } else if (cachedReqs && cachedReqs.length > 0 && perkRequests.length === 0) {
        setPerkRequests(filterPerkRequests(cachedReqs));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadData(false);
  }, []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  const isDeductions = activeTab === 'deductions';
  const primaryColor = isDeductions ? '#1d4ed8' : '#c2410c';
  const fillColor = isDeductions ? '#2563eb' : '#ea580c';
  const trackColor = isDeductions ? '#bfdbfe' : '#fed7aa';
  const tintBg = isDeductions ? '#eff6ff' : '#fff7ed';

  const totalDeductionsAmount = useMemo(
    () => payrollDeductions.reduce((sum, d) => sum + (d.total || 0), 0),
    [payrollDeductions],
  );

  const totalRequestsAmount = useMemo(
    () => perkRequests.reduce((sum, r) => sum + Number(r.perk_final_amount ?? r.perk_amount ?? 0), 0),
    [perkRequests],
  );

  const outstandingChargeBalance = Math.max(0, Number(accessStatus?.remainingBalance ?? 0));
  const hasOutstandingBalance = outstandingChargeBalance > 0;

  const groupedDeductions = useMemo(() => {
    return Object.entries(
      payrollDeductions.reduce<Record<string, EmployeePayrollDeduction[]>>((acc, item) => {
        const key = item.payrollPeriod || 'Unspecified Period';
        if (!acc[key]) acc[key] = [];
        acc[key].push(item);
        return acc;
      }, {}),
    );
  }, [payrollDeductions]);

  const insets = useSafeAreaInsets();
  const screenBottomPadding = getScreenBottomPadding(insets.bottom, hasTabBar, 28);

  return (
    <View style={styles.page}>
      <StatusBar style="dark" />
      <TopBar
        name={name}
        username={username}
        photoUrl={photoUrl}
        notificationCount={notificationCount}
        onMessages={onAssistant}
        onNotifications={onNotifications}
        onBackHome={onClose}
        backTitle="Perks History"
      />

      <View
        style={[
          styles.content,
          {
            paddingLeft: Math.max(spacing.md, insets.left),
            paddingRight: Math.max(spacing.md, insets.right),
          },
        ]}
      >
        {/* Total Employee Charge Balance Card */}
        <View
          style={[
            styles.chargeBalanceCard,
            hasOutstandingBalance ? styles.chargeBalanceCardActive : styles.chargeBalanceCardClear,
          ]}
        >
          <View style={styles.chargeBalanceTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.chargeBalanceLabel}>TOTAL EMPLOYEE CHARGE BALANCE</Text>
              <Text
                style={[
                  styles.chargeBalanceValue,
                  { color: hasOutstandingBalance ? '#b91c1c' : '#047857' },
                ]}
              >
                {formatPhpAmount(outstandingChargeBalance)}
              </Text>
              <Text style={styles.chargeBalanceSub}>
                {hasOutstandingBalance
                  ? 'Outstanding balance to pay'
                  : 'No outstanding balance to pay'}
              </Text>
            </View>
            <View
              style={[
                styles.chargeBalanceIconWrap,
                { backgroundColor: hasOutstandingBalance ? '#fee2e2' : '#dcfce7' },
              ]}
            >
              <ShoppingCart
                size={24}
                color={hasOutstandingBalance ? '#b91c1c' : '#047857'}
                strokeWidth={2}
              />
            </View>
          </View>
          {accessStatus?.isBlocked ? (
            <View style={styles.chargeHoldBadge}>
              <Text style={styles.chargeHoldBadgeText}>
                Employee Charge On Hold
              </Text>
            </View>
          ) : null}
        </View>

        {/* Segmented Tab Switcher (matching Offset Balance History) */}
        <View style={styles.tabBar}>
          <TouchableOpacity
            style={[styles.tabItem, isDeductions ? styles.tabItemActive : null]}
            onPress={() => setActiveTab('deductions')}
            activeOpacity={0.75}
          >
            <Receipt size={15} color={isDeductions ? '#ffffff' : colors.muted} strokeWidth={2.3} />
            <Text style={[styles.tabItemText, isDeductions ? styles.tabItemTextActive : null]}>
              Payroll Deductions
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabItem, !isDeductions ? styles.tabItemActive : null]}
            onPress={() => setActiveTab('requests')}
            activeOpacity={0.75}
          >
            <BadgePercent size={15} color={!isDeductions ? '#ffffff' : colors.muted} strokeWidth={2.3} />
            <Text style={[styles.tabItemText, !isDeductions ? styles.tabItemTextActive : null]}>
              Perks Requests
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: screenBottomPadding },
          ]}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled={true}
          overScrollMode="never"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadData(true)}
              tintColor={fillColor}
            />
          }
        >
          {/* Summary Banner Card */}
          <View style={[styles.summaryCard, { borderColor: trackColor }]}>
            <View style={[styles.banner, { backgroundColor: tintBg }]}>
              <View style={styles.bannerInfo}>
                <Text style={styles.bannerLabel}>
                  {isDeductions ? 'TOTAL PAYROLL DEDUCTIONS' : 'PERKS REQUESTS TOTAL'}
                </Text>
                <View style={styles.bannerValueRow}>
                  <Text style={[styles.bannerValue, { color: primaryColor }]}>
                    {isDeductions
                      ? formatPhpAmount(totalDeductionsAmount)
                      : formatPhpAmount(totalRequestsAmount)}
                  </Text>
                  <View style={[styles.bannerBadge, { backgroundColor: trackColor }]}>
                    <Text style={[styles.bannerBadgeText, { color: primaryColor }]}>
                      {isDeductions
                        ? `${payrollDeductions.length} item${payrollDeductions.length === 1 ? '' : 's'}`
                        : `${perkRequests.length} request${perkRequests.length === 1 ? '' : 's'}`}
                    </Text>
                  </View>
                </View>
                <Text style={styles.bannerSub}>
                  {isDeductions
                    ? 'Recorded employee charge items per payroll period'
                    : 'Submitted Employee Discount & Employee Charge requests'}
                </Text>
              </View>
              <View style={[styles.bannerIcon, { backgroundColor: trackColor }]}>
                {isDeductions ? (
                  <Receipt size={34} color={primaryColor} strokeWidth={1.8} />
                ) : (
                  <BadgePercent size={34} color={primaryColor} strokeWidth={1.8} />
                )}
              </View>
            </View>
          </View>

          {loading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color={fillColor} />
              <Text style={styles.loadingText}>Loading perk history...</Text>
            </View>
          ) : isDeductions ? (
            groupedDeductions.length === 0 ? (
              <View style={styles.emptyContainer}>
                <View style={[styles.emptyIconCircle, { backgroundColor: tintBg }]}>
                  <Receipt size={32} color={primaryColor} strokeWidth={2} />
                </View>
                <Text style={styles.emptyTitle}>No Payroll Deductions Yet</Text>
                <Text style={styles.emptyDescription}>
                  Employee charge items deducted on your payroll periods will appear here.
                </Text>
              </View>
            ) : (
              groupedDeductions.map(([period, items]) => {
                const periodTotal = items.reduce((sum, d) => sum + (d.total || 0), 0);
                return (
                  <View key={period} style={styles.txCard}>
                    <View style={styles.periodHeaderRow}>
                      <View style={styles.txLeftGroup}>
                        <View style={[styles.txIconBadge, { backgroundColor: '#dbeafe' }]}>
                          <Receipt size={16} color="#1d4ed8" strokeWidth={2.3} />
                        </View>
                        <View style={styles.txTitleGroup}>
                          <Text style={styles.txTitle} numberOfLines={1}>
                            {period}
                          </Text>
                          <Text style={styles.txSubtitle}>
                            {items.length} charge item{items.length === 1 ? '' : 's'}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.txAmount, { color: '#991b1b' }]}>
                        {formatPhpAmount(periodTotal)}
                      </Text>
                    </View>

                    <View style={styles.deductionListWrap}>
                      {items.map((item, idx) => (
                        <View
                          key={item.id}
                          style={[
                            styles.deductionItemRow,
                            idx > 0 ? styles.deductionItemBorder : null,
                          ]}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={styles.deductionItemName}>{item.itemDescription}</Text>
                            <Text style={styles.deductionItemMeta}>
                              {[
                                item.trxnDate,
                                item.branch,
                                item.refNo ? `Ref: ${item.refNo}` : null,
                                item.qtySold != null ? `Qty: ${item.qtySold}` : null,
                              ]
                                .filter(Boolean)
                                .join(' • ')}
                            </Text>
                          </View>
                          <Text style={styles.deductionItemAmount}>
                            {formatPhpAmount(item.total)}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                );
              })
            )
          ) : perkRequests.length === 0 ? (
            <View style={styles.emptyContainer}>
              <View style={[styles.emptyIconCircle, { backgroundColor: tintBg }]}>
                <FileText size={32} color={primaryColor} strokeWidth={2} />
              </View>
              <Text style={styles.emptyTitle}>No Perks Requests Yet</Text>
              <Text style={styles.emptyDescription}>
                Your submitted Employee Discount and Employee Charge requests will appear here.
              </Text>
            </View>
          ) : (
            perkRequests.map((req) => {
              const isCharge = (req.request_type_code || '').toLowerCase() === 'employee_charge';
              const statusLower = (req.status || 'pending').toLowerCase().trim();
              const isApproved = statusLower === 'approved' || statusLower === 'validated';
              const isRejected =
                statusLower.includes('reject') ||
                statusLower.includes('cancel') ||
                statusLower.includes('denied');

              return (
                <View key={req.request_id} style={styles.txCard}>
                  <View style={styles.txTopRow}>
                    <View style={styles.txLeftGroup}>
                      <View
                        style={[
                          styles.txIconBadge,
                          { backgroundColor: isCharge ? '#eff6ff' : '#ffedd5' },
                        ]}
                      >
                        {isCharge ? (
                          <ShoppingCart size={16} color="#1d4ed8" strokeWidth={2.3} />
                        ) : (
                          <BadgePercent size={16} color="#ea580c" strokeWidth={2.3} />
                        )}
                      </View>
                      <View style={styles.txTitleGroup}>
                        <Text style={styles.txTitle} numberOfLines={1}>
                          {isCharge ? 'Employee Charge (Credit)' : 'Employee Discount (Cash)'}
                        </Text>
                        <Text style={styles.txSubtitle} numberOfLines={1}>
                          {req.perk_approval_code
                            ? `Code: ${req.perk_approval_code}`
                            : req.perk_benefit || 'Perk Request'}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.txAmountGroup}>
                      <Text style={[styles.txAmount, { color: isCharge ? '#1d4ed8' : '#c2410c' }]}>
                        {formatPhpAmount(req.perk_final_amount ?? req.perk_amount ?? 0)}
                      </Text>
                      <View style={styles.balanceAfterBadge}>
                        <Text style={styles.balanceAfterText}>
                          Disc: {formatPhpAmount(req.perk_discount_amount ?? 0)}
                        </Text>
                      </View>
                    </View>
                  </View>

                  {req.reason ? (
                    <View style={styles.reasonBox}>
                      <Text style={styles.reasonText}>{req.reason}</Text>
                    </View>
                  ) : null}

                  <View style={styles.txFooterRow}>
                    <Text style={styles.txDate}>
                      {formatHistoryDate(req.date_from || req.submitted_at)}
                    </Text>

                    <View
                      style={[
                        styles.statusPill,
                        isApproved
                          ? styles.statusApproved
                          : isRejected
                            ? styles.statusRejected
                            : styles.statusPending,
                      ]}
                    >
                      {isApproved ? (
                        <CheckCircle2 size={11} color="#047857" strokeWidth={2.4} />
                      ) : isRejected ? (
                        <XCircle size={11} color="#b91c1c" strokeWidth={2.4} />
                      ) : (
                        <Clock3 size={11} color="#b45309" strokeWidth={2.4} />
                      )}
                      <Text
                        style={[
                          styles.statusPillText,
                          isApproved
                            ? styles.statusTextApproved
                            : isRejected
                              ? styles.statusTextRejected
                              : styles.statusTextPending,
                        ]}
                      >
                        {(req.status || 'PENDING').toUpperCase()}
                      </Text>
                    </View>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  content: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    borderRadius: radius.md,
    padding: 3,
    marginBottom: spacing.sm,
  },
  tabItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    paddingVertical: 7,
    borderRadius: radius.md - 2,
  },
  tabItemActive: {
    backgroundColor: '#1479ee',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  tabItemText: {
    fontSize: 13,
    fontWeight: fontWeights.semibold,
    color: colors.muted,
  },
  tabItemTextActive: {
    color: '#ffffff',
    fontWeight: fontWeights.bold,
  },
  scrollArea: {
    flex: 1,
    minHeight: 0,
  },
  scrollContent: {
    paddingBottom: spacing.lg,
  },
  summaryCard: {
    overflow: 'hidden',
    borderWidth: 1,
    borderRadius: 16,
    backgroundColor: '#ffffff',
    marginBottom: spacing.md,
  },
  chargeBalanceCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  chargeBalanceCardActive: {
    backgroundColor: '#fef2f2',
    borderColor: '#fecaca',
  },
  chargeBalanceCardClear: {
    backgroundColor: '#f0fdf4',
    borderColor: '#bbf7d0',
  },
  chargeBalanceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  chargeBalanceLabel: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: fontWeights.bold,
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  chargeBalanceValue: {
    fontSize: 24,
    lineHeight: 29,
    fontWeight: fontWeights.heavy,
    marginTop: 4,
    marginBottom: 2,
  },
  chargeBalanceSub: {
    fontSize: 11.5,
    color: colors.muted,
    fontWeight: fontWeights.medium,
  },
  chargeBalanceIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chargeHoldBadge: {
    alignSelf: 'flex-start',
    marginTop: 8,
    backgroundColor: '#fee2e2',
    borderWidth: 1,
    borderColor: '#fca5a5',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  chargeHoldBadgeText: {
    fontSize: 10.5,
    fontWeight: fontWeights.bold,
    color: '#991b1b',
  },
  banner: {
    paddingVertical: 14,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bannerInfo: {
    flex: 1,
  },
  bannerLabel: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: fontWeights.bold,
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  bannerValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 5,
    marginBottom: 4,
    flexWrap: 'wrap',
  },
  bannerValue: {
    fontSize: 25,
    lineHeight: 30,
    fontWeight: fontWeights.heavy,
  },
  bannerBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  bannerBadgeText: {
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  bannerSub: {
    fontSize: 11.5,
    color: colors.muted,
    fontWeight: fontWeights.medium,
  },
  bannerIcon: {
    width: 60,
    height: 60,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.sm,
  },
  loadingContainer: {
    paddingVertical: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  loadingText: {
    fontSize: 13,
    color: colors.muted,
    fontWeight: fontWeights.medium,
  },
  emptyContainer: {
    paddingVertical: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: fontWeights.bold,
    color: colors.text,
    marginBottom: 4,
    textAlign: 'center',
  },
  emptyDescription: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.muted,
    textAlign: 'center',
  },
  txCard: {
    backgroundColor: '#ffffff',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: spacing.md,
    marginBottom: spacing.sm,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  periodHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  txTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  txLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    flex: 1,
  },
  txIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txTitleGroup: {
    flex: 1,
  },
  txTitle: {
    fontSize: 14.5,
    lineHeight: 19,
    fontWeight: fontWeights.bold,
    color: colors.text,
  },
  txSubtitle: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.muted,
    fontWeight: fontWeights.medium,
  },
  txAmountGroup: {
    alignItems: 'flex-end',
    marginLeft: spacing.xs,
  },
  txAmount: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: fontWeights.heavy,
  },
  balanceAfterBadge: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginTop: 2,
  },
  balanceAfterText: {
    fontSize: 10,
    color: '#64748b',
    fontWeight: fontWeights.bold,
  },
  deductionListWrap: {
    backgroundColor: '#f8fafc',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
  },
  deductionItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  deductionItemBorder: {
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
  },
  deductionItemName: {
    fontSize: 12.5,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  deductionItemMeta: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 2,
  },
  deductionItemAmount: {
    fontSize: 12.5,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  reasonBox: {
    backgroundColor: '#f8fafc',
    borderLeftWidth: 2,
    borderLeftColor: '#cbd5e1',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 4,
    marginTop: 10,
  },
  reasonText: {
    fontSize: 12,
    lineHeight: 17,
    color: '#475569',
  },
  txFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  txDate: {
    fontSize: 11,
    color: '#94a3b8',
    fontWeight: fontWeights.medium,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  statusApproved: {
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  statusPending: {
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
  },
  statusRejected: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: fontWeights.heavy,
  },
  statusTextApproved: {
    color: '#047857',
  },
  statusTextPending: {
    color: '#b45309',
  },
  statusTextRejected: {
    color: '#b91c1c',
  },
});
