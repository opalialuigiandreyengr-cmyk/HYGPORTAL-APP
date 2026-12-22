import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { UniversalDateTimePicker } from '../components/UniversalDateTimePicker';
import { AlertTriangle, BadgePercent, CalendarDays, Check, ChevronDown, History, Plus, Receipt, ShoppingCart, WifiOff, X } from 'lucide-react-native';

import { TopBar } from '../components/TopBar';
import { PerkHistoryPage } from '../components/PerkHistoryPage';
import type { AppToastMessage } from '../components/AppToast';
import { colors, fontWeights, radius, spacing } from '../theme';
import { platformAlert } from '../utils/platformAlert';
import type { AssistantDraft } from '../services/assistant';
import {
  DEFAULT_PERK_SERVICE_SETTINGS,
  formatPerkReopenWindowLabel,
  formatPerkReopenWindowsSummary,
  formatPhpAmount,
  isPerkServiceLiftedForDate,
  loadMyPayrollDeductions,
  loadPerkAccessStatus,
  loadPerkServiceSettings,
  loadPerkUsage,
  startPerkRequest,
  verifyPerkRequest,
  type EmployeePayrollDeduction,
  type PerkAccessStatus,
  type PerkProductInput,
  type PerkServiceSettings,
  type PerkUsage,
} from '../services/perks';
import {
  loadMyRequestsCached,
  type MyRequest,
} from '../services/requests';
import { formatDateInput, dateStringToDate } from '../utils/dateTime';
import { getCacheJSON, setCacheJSON } from '../lib/localCache';
import { env } from '../lib/env';
import { isAppOnline, useNetworkStatus } from '../services/network';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getSafeBottomInset, getScreenBottomPadding } from '../utils/safeArea';

type DiscountMode = 'cash' | 'charge';

type ProductLine = {
  id: string;
  productName: string;
  quantity: string;
  unitPrice: string;
};

type ProductOption = {
  name: string;
  price: number;
};

const defaultInventoryUrl = 'https://luigiandreyopalia.pythonanywhere.com/inventory/store_inventory_data';
const configuredInventoryUrl = env.inventoryUrl || defaultInventoryUrl;
const inventoryUrl = Platform.OS === 'web' && configuredInventoryUrl === defaultInventoryUrl
  ? '/api/inventory/store_inventory_data'
  : configuredInventoryUrl;
const inventoryCacheKey = 'inventory_products_v1';
const today = formatDateInput(new Date());

export function ApplyDiscountScreen({
  name,
  username,
  photoUrl,
  initialDraft,
  notificationCount = 0,
  onAssistant,
  onNotifications,
  onBack,
  onToast,
  onSubmitted,
  onRefresh,
}: {
  name?: string | null;
  username?: string | null;
  photoUrl?: string | null;
  initialDraft?: Extract<AssistantDraft, { intent: 'draft_perk_request' }> | null;
  notificationCount?: number;
  onAssistant?: () => void;
  onNotifications?: () => void;
  onBack: () => void;
  onToast?: (toast: AppToastMessage) => void;
  onSubmitted?: () => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const network = useNetworkStatus();
  const isOnline = network.isOnline;
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);

  const handlePullRefresh = async () => {
    setIsPullRefreshing(true);
    try {
      await Promise.allSettled([
        loadPerkUsage().then((res) => setUsage(res)),
        loadPerkServiceSettings().then((settings) => setPerkServiceSettings(settings)),
        loadPerkAccessStatus().then((status) => setPerkAccessStatus(status)),
        loadMyPayrollDeductions().then((rows) => setPayrollDeductions(rows)),
        Promise.resolve(onRefresh?.()),
      ]);
    } finally {
      setIsPullRefreshing(false);
    }
  };
  const [mode, setMode] = useState<DiscountMode>(initialDraft?.fields.mode ?? 'cash');
  const [transactionDate, setTransactionDate] = useState(initialDraft?.fields.transactionDate ?? today);
  const [activePicker, setActivePicker] = useState(false);
  const [showPerksNotes, setShowPerksNotes] = useState(false);
  const [tempPickerDate, setTempPickerDate] = useState(new Date());
  const [activeProductId, setActiveProductId] = useState<string | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [productLines, setProductLines] = useState<ProductLine[]>([
    {
      id: '1',
      productName: initialDraft?.fields.productName ?? 'Select product',
      quantity: initialDraft?.fields.quantity ?? '0',
      unitPrice: initialDraft?.fields.unitPrice ?? '0.00',
    },
  ]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [productStatus, setProductStatus] = useState('');
  const [submitStatus, setSubmitStatus] = useState('');
  const [usage, setUsage] = useState<PerkUsage | null>(null);
  const [perkServiceSettings, setPerkServiceSettings] = useState<PerkServiceSettings>(DEFAULT_PERK_SERVICE_SETTINGS);
  const [perkAccessStatus, setPerkAccessStatus] = useState<PerkAccessStatus | null>(null);
  const [payrollDeductions, setPayrollDeductions] = useState<EmployeePayrollDeduction[]>([]);
  const [perkRequests, setPerkRequests] = useState<MyRequest[]>([]);
  const [showPerkHistory, setShowPerkHistory] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [showEmailInput, setShowEmailInput] = useState(false);
  const [approvalCode, setApprovalCode] = useState('');
  const [pendingVerification, setPendingVerification] = useState<{
    requestId: string;
    email: string;
    requestLabel: string;
  } | null>(null);
  const formScrollRef = useRef<ScrollView>(null);

  const totals = useMemo(() => {
    const purchaseAmount = productLines.reduce((sum, line) => {
      return sum + parseAmount(line.quantity) * parseAmount(line.unitPrice);
    }, 0);
    const discountAmount = purchaseAmount * 0.15;
    const finalAmount = Math.max(purchaseAmount - discountAmount, 0);
    return { purchaseAmount, discountAmount, finalAmount };
  }, [productLines]);

  const activeProduct = productLines.find((line) => line.id === activeProductId) ?? null;
  const initialProductLine = {
    productName: initialDraft?.fields.productName ?? 'Select product',
    quantity: initialDraft?.fields.quantity ?? '0',
    unitPrice: initialDraft?.fields.unitPrice ?? '0.00',
  };
  const hasUnsavedChanges =
    mode !== (initialDraft?.fields.mode ?? 'cash') ||
    transactionDate !== (initialDraft?.fields.transactionDate ?? today) ||
    productLines.length !== 1 ||
    productLines.some((line, index) => {
      if (index > 0) {
        return true;
      }
      return (
        line.productName !== initialProductLine.productName ||
        line.quantity !== initialProductLine.quantity ||
        line.unitPrice !== initialProductLine.unitPrice
      );
    }) ||
    Boolean(emailInput.trim()) ||
    Boolean(approvalCode.trim()) ||
    Boolean(pendingVerification);
  const filteredProducts = useMemo(() => {
    const normalizedQuery = productQuery.trim().toLowerCase();
    if (!normalizedQuery) return products;
    return products.filter((product) => product.name.toLowerCase().includes(normalizedQuery));
  }, [productQuery, products]);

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

  function openPerkHistoryModal() {
    setShowPerkHistory(true);
  }

  useEffect(() => {
    loadInventoryProducts();
    refreshUsage();
    void loadPerkServiceSettings().then((settings) => setPerkServiceSettings(settings));
    void loadPerkAccessStatus().then((status) => setPerkAccessStatus(status));
    void loadMyPayrollDeductions().then((rows) => setPayrollDeductions(rows));
    void loadMyRequestsCached()
      .then((rows) => {
        if (rows.length > 0) setPerkRequests(filterPerkRequests(rows));
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    if (perkAccessStatus?.isBlocked && mode === 'charge') {
      setMode('cash');
    }
  }, [perkAccessStatus?.isBlocked, mode]);

  function confirmDiscard(action: () => void) {
    if (!hasUnsavedChanges || isSubmitting || isVerifying) {
      action();
      return;
    }

    platformAlert('Discard perk request?', 'Your perk request has unsaved changes.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: action },
    ]);
  }

  async function refreshUsage() {
    try {
      setUsage(await loadPerkUsage());
    } catch {
      setUsage(null);
    }
  }

  async function loadInventoryProducts() {
    setIsLoadingProducts(true);
    setProductStatus('Loading products...');
    let cachedProducts: ProductOption[] = [];
    try {
      const cached = await getCacheJSON<ProductOption[]>(inventoryCacheKey);
      if (cached && cached.length > 0) {
        cachedProducts = cached;
        setProducts(cached);
        setProductStatus('');
      }
    } catch (_) { }

    try {
      const response = await fetchWithTimeout(inventoryUrl);
      if (!response.ok) {
        throw new Error(`Inventory returned HTTP ${response.status}.`);
      }
      const payload = await response.json();
      const nextProducts = parseInventoryProducts(payload);

      if (nextProducts.length > 0) {
        setProducts(nextProducts);
        setProductStatus('');
        await setCacheJSON(inventoryCacheKey, nextProducts);
      } else if (cachedProducts.length === 0) {
        setProductStatus('No products loaded.');
      }
    } catch {
      if (cachedProducts.length === 0) {
        setProducts([]);
        setProductStatus('Products unavailable. Inventory server could not be reached.');
      } else {
        setProductStatus('');
      }
    } finally {
      setIsLoadingProducts(false);
    }
  }

  const todayYmd = formatDateInput(new Date());
  const isServiceGloballySuspended = perkServiceSettings.isSuspended;
  const isServiceSuspended = !isPerkServiceLiftedForDate(perkServiceSettings, todayYmd);
  const isChargeBlocked = Boolean(perkAccessStatus?.isBlocked);
  const reopenWindowsSummary = formatPerkReopenWindowsSummary(perkServiceSettings.reopenWindows);

  function showChargeBlockedNotice() {
    const title = perkAccessStatus?.bannerTitle || 'Employee Charge On Hold';
    const baseMessage =
      perkAccessStatus?.bannerMessage ||
      'Employee Charging is currently on hold for your account. You can still apply for Employee Discount (Cash).';
    const message =
      perkAccessStatus?.remainingBalance != null
        ? `${baseMessage} Employee Charge Balance: ${formatPhpAmount(perkAccessStatus.remainingBalance)}.`
        : baseMessage;
    platformAlert(title, message);
  }

  function showSuspendedNotice() {
    const noticeMessage = reopenWindowsSummary
      ? `Employee Charging & Discount is currently on hold and applications are disabled. It will temporarily resume on ${reopenWindowsSummary}.`
      : 'Employee Charging & Discount is currently on hold and applications are disabled until further notice.';
    platformAlert('Service On Hold', noticeMessage);
  }

  function openDatePicker() {
    if (isServiceSuspended) {
      showSuspendedNotice();
      return;
    }

    if (mode === 'charge' && isChargeBlocked) {
      showChargeBlockedNotice();
      return;
    }
    setTempPickerDate(dateStringToDate(transactionDate));
    setActivePicker(true);
  }

  function handleDateChange(event: DateTimePickerEvent, selectedDate?: Date) {
    if (event.type === 'dismissed') {
      setActivePicker(false);
      return;
    }

    if (!selectedDate) return;

    if (Platform.OS === 'ios') {
      setTempPickerDate(selectedDate);
      return;
    }

    setTransactionDate(formatDateInput(selectedDate));
    setActivePicker(false);
  }

  function confirmIosDate() {
    setTransactionDate(formatDateInput(tempPickerDate));
    setActivePicker(false);
  }

  function addProductLine() {
    if (isServiceSuspended) {
      showSuspendedNotice();
      return;
    }

    if (mode === 'charge' && isChargeBlocked) {
      showChargeBlockedNotice();
      return;
    }
    setProductLines((current) => [
      ...current,
      { id: String(Date.now()), productName: 'Select product', quantity: '0', unitPrice: '0.00' },
    ]);
  }

  function removeLastProductLine() {
    if (isServiceSuspended) {
      showSuspendedNotice();
      return;
    }

    if (mode === 'charge' && isChargeBlocked) {
      showChargeBlockedNotice();
      return;
    }
    setProductLines((current) => {
      if (current.length <= 1) {
        return current.map((line) => ({ ...line, productName: 'Select product', quantity: '0', unitPrice: '0.00' }));
      }
      return current.slice(0, -1);
    });
  }

  function updateLine(id: string, patch: Partial<ProductLine>) {
    setProductLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  }

  function selectProduct(product: ProductOption) {
    if (!activeProductId) return;
    const currentLine = productLines.find((line) => line.id === activeProductId);
    updateLine(activeProductId, {
      productName: product.name,
      quantity: currentLine && parseAmount(currentLine.quantity) > 0 ? currentLine.quantity : '1',
      unitPrice: product.price.toFixed(2),
    });
    setActiveProductId(null);
    setProductQuery('');
  }

  function buildProducts() {
    return productLines
      .map((line) => ({
        name: line.productName === 'Select product' ? '' : line.productName.trim(),
        quantity: parseAmount(line.quantity),
        price: parseAmount(line.unitPrice),
      }))
      .filter((line) => line.name && line.quantity > 0 && line.price > 0)
      .map((line) => ({
        name: line.name,
        quantity: Math.floor(line.quantity),
        price: line.price,
      })) satisfies PerkProductInput[];
  }

  async function submit() {
    if (!isAppOnline()) {
      const modeLabel = mode === 'cash' ? 'Cash Discount' : 'Employee Charge';
      setSubmitStatus('Internet connection required to receive approval code via email.');
      platformAlert(
        'Internet Connection Required',
        `Applying for ${modeLabel} generates a one-time 6-digit approval code sent directly to your registered email in real-time.\n\nPlease connect to Wi-Fi or mobile data to proceed.`,
        [{ text: 'OK' }]
      );
      return;
    }

    if (isServiceSuspended) {
      showSuspendedNotice();
      return;
    }

    if (mode === 'charge' && isChargeBlocked) {
      showChargeBlockedNotice();
      return;
    }

    if (!isPerkServiceLiftedForDate(perkServiceSettings, transactionDate)) {
      const dateNotCoveredMsg = reopenWindowsSummary
        ? `Employee Charging & Discount is only open for ${reopenWindowsSummary}.`
        : 'Employee Charging & Discount is currently suspended until further notice.';
      setSubmitStatus(
        reopenWindowsSummary
          ? `Transactions are only allowed for ${reopenWindowsSummary}.`
          : 'Transactions are currently suspended until further notice.'
      );
      onToast?.({
        tone: 'warning',
        title: 'Date Not Covered',
        message: dateNotCoveredMsg,
      });
      return;
    }

    const selectedProducts = buildProducts();
    if (!transactionDate || !selectedProducts.length || totals.purchaseAmount <= 0) {
      setSubmitStatus('Please complete the transaction date and product details.');
      onToast?.({
        tone: 'warning',
        title: 'Incomplete discount',
        message: 'Add at least one product with quantity and unit price.',
      });
      return;
    }

    setIsSubmitting(true);
    setSubmitStatus('Sending approval code...');
    try {
      const started = await startPerkRequest({
        formType: mode === 'cash' ? 'discount' : 'charge',
        transactionDate,
        products: selectedProducts,
        email: emailInput,
      });
      setPendingVerification(started);
      setShowEmailInput(false);
      setSubmitStatus(`Approval code sent to ${started.email}.`);
      onToast?.({
        tone: 'success',
        title: 'Code sent',
        message: 'Check your registered email for the approval code.',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to send approval code.';
      setSubmitStatus(message);
      if (message.toLowerCase().includes('registered email')) {
        setShowEmailInput(true);
      }
      onToast?.({
        tone: 'error',
        title: 'Request not sent',
        message,
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function verifyCode() {
    if (isServiceSuspended) {
      showSuspendedNotice();
      return;
    }

    if (mode === 'charge' && isChargeBlocked) {
      showChargeBlockedNotice();
      return;
    }

    if (!isAppOnline()) {
      setSubmitStatus('Internet connection required to verify approval code.');
      platformAlert(
        'Internet Connection Required',
        'Verifying your approval code and generating your e-receipt requires an active internet connection.\n\nPlease connect to Wi-Fi or mobile data to proceed.',
        [{ text: 'OK' }]
      );
      return;
    }

    if (!pendingVerification || !approvalCode.trim()) {
      setSubmitStatus('Enter the approval code sent to your email.');
      return;
    }

    setIsVerifying(true);
    setSubmitStatus('Verifying approval code...');
    try {
      await verifyPerkRequest(pendingVerification.requestId, approvalCode.trim());
      await refreshUsage();
      setSubmitStatus('Request approved. E-receipt sent to your email.');
      onToast?.({
        tone: 'success',
        title: 'Request approved',
        message: 'Your e-receipt was sent to your registered email.',
      });
      await onSubmitted?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to verify approval code.';
      setSubmitStatus(message);
      onToast?.({
        tone: 'error',
        title: 'Code not accepted',
        message,
      });
    } finally {
      setIsVerifying(false);
    }
  }

  if (showPerkHistory) {
    return (
      <PerkHistoryPage
        name={name}
        username={username}
        photoUrl={photoUrl}
        notificationCount={notificationCount}
        onAssistant={onAssistant}
        onNotifications={onNotifications}
        onClose={() => setShowPerkHistory(false)}
        initialDeductions={payrollDeductions}
        initialRequests={perkRequests}
        initialAccessStatus={perkAccessStatus}
      />
    );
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
        backTitle="Apply Perks"
        backAccessory="info"
        onBackAccessory={() => setShowPerksNotes(true)}
        backRightSlot={
          <Pressable
            style={({ pressed }) => [
              styles.perkHistoryHeaderBtn,
              pressed ? styles.perkHistoryHeaderBtnPressed : null,
            ]}
            onPress={openPerkHistoryModal}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Perk History"
          >
            <History size={20} color="#0f172a" strokeWidth={2.3} />
          </Pressable>
        }
        onMessages={onAssistant ? () => confirmDiscard(onAssistant) : undefined}
        onNotifications={onNotifications ? () => confirmDiscard(onNotifications) : undefined}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
        style={styles.keyboardAvoider}
      >
        <ScrollView
          ref={formScrollRef}
          contentContainerStyle={[
            styles.scroll,
            showEmailInput || pendingVerification ? styles.scrollWithKeyboardPanel : null,
            {
              paddingBottom: showEmailInput || pendingVerification
                ? 280
                : getScreenBottomPadding(insets.bottom, true, 28),
            },
          ]}
          alwaysBounceVertical
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isPullRefreshing}
              onRefresh={handlePullRefresh}
              colors={[colors.brand.gold, colors.primary]}
              tintColor={colors.brand.gold}
              progressBackgroundColor="#ffffff"
            />
          }
        >
          {/* Suspension / Temporary Lift Notice Banner */}
          {isServiceGloballySuspended ? (
            isServiceSuspended ? (
              <View style={styles.suspendedBanner}>
                <View style={styles.suspendedIconBadge}>
                  <AlertTriangle size={18} color="#991b1b" strokeWidth={2.5} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.suspendedBannerTitle}>Service On Hold</Text>
                  <Text style={styles.suspendedBannerText}>
                    {perkServiceSettings.reopenWindows.length > 0 ? (
                      <>
                        Employee Charging &amp; Discount is currently on hold and applications are disabled. It will temporarily resume on{' '}
                        {perkServiceSettings.reopenWindows.map((win, idx) => {
                          const total = perkServiceSettings.reopenWindows.length;
                          const separator =
                            idx === 0
                              ? ''
                              : idx === total - 1
                                ? total === 2
                                  ? ' and '
                                  : ', and '
                                : ', ';
                          return (
                            <Text key={`${win.start}-${win.end}`}>
                              {separator}
                              <Text style={styles.suspendedBannerDateBold}>
                                {formatPerkReopenWindowLabel(win)}
                              </Text>
                            </Text>
                          );
                        })}
                        .
                      </>
                    ) : (
                      'Employee Charging & Discount is currently suspended and applications are disabled until further notice.'
                    )}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.liftedBanner}>
                <View style={styles.liftedIconBadge}>
                  <CalendarDays size={18} color="#15803d" strokeWidth={2.5} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.liftedBannerTitle}>Suspension Temporarily Lifted</Text>
                  <Text style={styles.liftedBannerText}>
                    Employee Charging &amp; Discount is temporarily open for{' '}
                    {perkServiceSettings.reopenWindows.map((win, idx) => {
                      const total = perkServiceSettings.reopenWindows.length;
                      const separator =
                        idx === 0
                          ? ''
                          : idx === total - 1
                            ? total === 2
                              ? ' and '
                              : ', and '
                            : ', ';
                      return (
                        <Text key={`${win.start}-${win.end}`}>
                          {separator}
                          <Text style={styles.liftedBannerDateBold}>
                            {formatPerkReopenWindowLabel(win)}
                          </Text>
                        </Text>
                      );
                    })}
                    .
                  </Text>
                </View>
              </View>
            )
          ) : null}

          {Number(perkAccessStatus?.remainingBalance ?? 0) > 3000 ? (
            <View style={styles.chargeBalanceCard}>
              <View style={styles.chargeBalanceTopRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.chargeBalanceLabel}>TOTAL EMPLOYEE CHARGE BALANCE</Text>
                  <Text style={styles.chargeBalanceValue}>
                    {formatPhpAmount(Number(perkAccessStatus?.remainingBalance ?? 0))}
                  </Text>
                  <Text style={styles.chargeBalanceSub}>
                    Outstanding balance to pay
                  </Text>
                </View>
                <View style={styles.chargeBalanceIconWrap}>
                  <ShoppingCart size={22} color="#b91c1c" strokeWidth={2.2} />
                </View>
              </View>
            </View>
          ) : null}

          <View style={styles.modeGrid}>
            <ModeCard
              active={mode === 'cash'}
              icon={<BadgePercent size={20} color="#f97316" strokeWidth={2.7} />}
              title="Employee Discount (Cash)"
              detail="15% off, PHP 3,000 yearly cap"
              onPress={() => setMode('cash')}
            />
            <ModeCard
              active={mode === 'charge' && !isChargeBlocked}
              icon={<ShoppingCart size={20} color={isChargeBlocked ? '#94a3b8' : colors.primary} strokeWidth={2.7} />}
              title="Employee Charge (Credit)"
              detail={isChargeBlocked ? 'Temporarily on hold for your account' : 'PHP 3,000 per transaction'}
              onPress={isChargeBlocked ? showChargeBlockedNotice : () => setMode('charge')}
            />
          </View>

          {!isServiceSuspended && isChargeBlocked ? (
            <View style={styles.suspendedBanner}>
              <View style={styles.suspendedIconBadge}>
                <AlertTriangle size={18} color="#991b1b" strokeWidth={2.5} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.suspendedBannerTitle}>
                  {perkAccessStatus?.bannerTitle || 'Employee Charge On Hold'}
                </Text>
                <Text style={styles.suspendedBannerText}>
                  {perkAccessStatus?.bannerMessage ||
                    'Employee Charge (Credit) is currently on hold for your account. Employee Discount (Cash) remains available.'}
                  {perkAccessStatus?.remainingBalance != null ? (
                    <>
                      {' '}Employee Charge Balance:{' '}
                      <Text style={styles.suspendedBannerDateBold}>
                        {formatPhpAmount(perkAccessStatus.remainingBalance)}
                      </Text>
                      .
                    </>
                  ) : null}
                </Text>
              </View>
            </View>
          ) : null}

          <View style={styles.formCard}>
            <View style={styles.cardTitleRow}>
              <View style={styles.modeIconSmall}>
                {mode === 'cash' ? (
                  <BadgePercent size={17} color="#f97316" strokeWidth={2.7} />
                ) : (
                  <ShoppingCart size={17} color={colors.primary} strokeWidth={2.7} />
                )}
              </View>
              <View style={styles.cardTitleBlock}>
                <Text style={styles.cardTitle}>
                  {mode === 'cash' ? 'Employee Discount (Cash)' : 'Employee Charge (Credit)'}
                </Text>
                <Text style={styles.cardSubtitle}>
                  15% off, PHP 3,000 yearly cap, max 6 transactions
                </Text>
              </View>
            </View>

            <UsagePanel mode={mode} usage={usage} />

            <FieldLabel label="Transaction date" />
            <Pressable style={styles.dateButton} onPress={openDatePicker}>
              <Text style={transactionDate ? styles.dateText : styles.placeholderText}>
                {formatDateDisplay(transactionDate) || 'mm/dd/yyyy'}
              </Text>
              <CalendarDays size={16} color={colors.text} strokeWidth={2.4} />
            </Pressable>

            <View style={styles.productsHeader}>
              <Text style={styles.productsTitle}>Products</Text>
              <View style={styles.productHeaderActions}>
                <Pressable style={styles.removeProductButton} onPress={removeLastProductLine}>
                  <X size={16} color={colors.semantic.danger} strokeWidth={2.8} />
                </Pressable>
                <Pressable style={styles.addProductButton} onPress={addProductLine}>
                  <Plus size={15} color={colors.text} strokeWidth={2.7} />
                  <Text style={styles.addProductText}>Add product</Text>
                </Pressable>
              </View>
            </View>
            {productStatus ? <Text style={styles.productStatus}>{productStatus}</Text> : null}

            <View style={styles.productColumns}>
              <Text style={[styles.productColumnLabel, styles.productNameColumn]}>Product name</Text>
              <Text style={[styles.productColumnLabel, styles.quantityColumn]}>Quantity</Text>
              <Text style={[styles.productColumnLabel, styles.priceColumn]}>Unit price (PHP)</Text>
            </View>

            {productLines.map((line) => (
              <View key={line.id} style={styles.productRow}>
                <Pressable
                  disabled={!isServiceSuspended && isLoadingProducts}
                  style={[
                    styles.productInput,
                    styles.productNameColumn,
                    (isServiceSuspended || isLoadingProducts) ? styles.productInputDisabled : null,
                  ]}
                  onPress={
                    isServiceSuspended
                      ? showSuspendedNotice
                      : () => {
                        setProductQuery('');
                        setActiveProductId(line.id);
                      }
                  }
                >
                  <Text
                    style={[
                      styles.productInputText,
                      line.productName === 'Select product' ? styles.placeholderText : null,
                      isLoadingProducts ? styles.productInputTextDisabled : null,
                    ]}
                    numberOfLines={1}
                  >
                    {isLoadingProducts ? 'Loading products...' : line.productName}
                  </Text>
                  <ChevronDown size={14} color={colors.muted} strokeWidth={2.5} />
                </Pressable>
                <View style={styles.productNumberRow}>
                  <TextInput
                    value={line.quantity}
                    onChangeText={(value) => updateLine(line.id, { quantity: value })}
                    keyboardType="decimal-pad"
                    placeholder="0"
                    placeholderTextColor={colors.muted}
                    style={[styles.productTextInput, styles.quantityColumn]}
                  />
                  <TextInput
                    value={line.unitPrice}
                    editable={false}
                    placeholder="0.00"
                    placeholderTextColor={colors.muted}
                    style={[
                      styles.productTextInput,
                      styles.priceColumn,
                      styles.productInputDisabled,
                      { backgroundColor: colors.surface },
                    ]}
                  />
                </View>
              </View>
            ))}

            <View style={styles.amountPanel}>
              <AmountRow label="Purchase amount" value={formatMoney(totals.purchaseAmount)} />
              <AmountRow
                label={totals.discountAmount > 0 ? 'Discount 15%' : 'Discount'}
                value={formatMoney(totals.discountAmount)}
              />
              <AmountRow label={mode === 'cash' ? 'Cash total' : 'Charge total'} value={formatMoney(totals.finalAmount)} />
            </View>

            {showEmailInput ? (
              <View style={styles.emailPanel}>
                <Text style={styles.emailTitle}>Email required</Text>
                <Text style={styles.emailHint}>Enter your email address. It will be saved to your employee profile before sending the approval code.</Text>
                <TextInput
                  value={emailInput}
                  onChangeText={setEmailInput}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  placeholder="name@email.com"
                  placeholderTextColor={colors.muted}
                  style={styles.emailInput}
                  onFocus={() => {
                    setTimeout(() => formScrollRef.current?.scrollToEnd({ animated: true }), 120);
                  }}
                />
              </View>
            ) : null}

            {pendingVerification ? (
              <View style={styles.verifyPanel}>
                <Text style={styles.emailTitle}>Approval code</Text>
                <Text style={styles.emailHint}>Code sent to {pendingVerification.email}. Verify it to auto-approve this request and send your e-receipt.</Text>
                <TextInput
                  value={approvalCode}
                  onChangeText={setApprovalCode}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="000000"
                  placeholderTextColor={colors.muted}
                  style={styles.codeInput}
                  onFocus={() => {
                    setTimeout(() => formScrollRef.current?.scrollToEnd({ animated: true }), 120);
                  }}
                />
                <Pressable
                  disabled={isVerifying}
                  style={[styles.submitButton, isVerifying ? styles.submitButtonDisabled : null]}
                  onPress={verifyCode}
                >
                  <Check size={16} color={colors.brand.ink} strokeWidth={2.8} />
                  <Text style={styles.submitText}>{isVerifying ? 'Verifying...' : 'Verify and approve'}</Text>
                </Pressable>
              </View>
            ) : null}

            {!pendingVerification ? (
              <>
                {!isOnline ? (
                  <View style={styles.perksOfflineNotice}>
                    <WifiOff size={16} color="#b91c1c" strokeWidth={2.4} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.perksOfflineNoticeTitle}>Internet Connection Required</Text>
                      <Text style={styles.perksOfflineNoticeText}>
                        Applying for {mode === 'cash' ? 'Cash Discount' : 'Employee Charge'} requires an active internet connection to receive the 6-digit approval code sent to your registered email.
                      </Text>
                    </View>
                  </View>
                ) : null}

                {isServiceSuspended ? (
                  <Pressable
                    style={[
                      styles.submitButton,
                      styles.submitButtonDisabled,
                      styles.submitButtonSuspended,
                    ]}
                    onPress={showSuspendedNotice}
                  >
                    <AlertTriangle size={16} color="#991b1b" strokeWidth={2.5} />
                    <Text style={[styles.submitText, styles.submitTextSuspended]}>
                      Service On Hold
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    disabled={isSubmitting}
                    style={[
                      styles.submitButton,
                      isSubmitting ? styles.submitButtonDisabled : null,
                      !isOnline ? styles.submitButtonOffline : null,
                    ]}
                    onPress={submit}
                  >
                    {!isOnline ? (
                      <WifiOff size={16} color="#991b1b" strokeWidth={2.5} />
                    ) : (
                      <BadgePercent size={16} color={colors.brand.ink} strokeWidth={2.8} />
                    )}
                    <Text style={[styles.submitText, !isOnline ? styles.submitTextOffline : null]}>
                      {isSubmitting
                        ? 'Sending code...'
                        : isOnline
                          ? mode === 'cash'
                            ? 'Apply cash discount'
                            : 'Apply employee charge'
                          : 'Internet required to apply'}
                    </Text>
                  </Pressable>
                )}
              </>
            ) : null}
            {submitStatus ? <Text style={styles.submitStatus}>{submitStatus}</Text> : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {activePicker ? (
        <UniversalDateTimePicker
          value={dateStringToDate(transactionDate)}
          mode="date"
          display="default"
          onChange={handleDateChange}
          onClose={() => setActivePicker(false)}
        />
      ) : null}

      {/* Perks Guidelines / Information Notes Modal */}
      <Modal
        transparent
        animationType="fade"
        visible={showPerksNotes}
        onRequestClose={() => setShowPerksNotes(false)}
      >
        <View style={styles.notesBackdrop}>
          <View style={styles.notesPanel}>
            <View style={styles.notesHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.notesTitle}>Perks Guidelines</Text>
                <Text style={styles.notesSubtitle}>Important information for employee discounts & charges.</Text>
              </View>
              <Pressable style={styles.notesCloseButton} onPress={() => setShowPerksNotes(false)} hitSlop={8}>
                <X size={18} color={colors.text} strokeWidth={2.6} />
              </Pressable>
            </View>

            <ScrollView style={styles.notesListScroll} showsVerticalScrollIndicator={false}>
              <View style={styles.notesList}>
                {perksGuidelinesNotes.map((note, index) => (
                  <View key={note.title} style={styles.timelineNoteRow}>
                    <View style={styles.timelineMarkerColumn}>
                      <View style={styles.timelineDot} />
                      {index < perksGuidelinesNotes.length - 1 ? <View style={styles.timelineLine} /> : null}
                    </View>
                    <View style={styles.timelineNoteContent}>
                      <Text style={styles.timelineNoteTitle}>{note.title}</Text>
                      <Text style={styles.timelineNoteText}>{note.description}</Text>
                    </View>
                  </View>
                ))}
                <View style={styles.deadlineNote}>
                  <CalendarDays size={16} color="#b45309" strokeWidth={2.6} />
                  <Text style={styles.deadlineNoteText}>
                    Employee charge transactions are processed and deducted on the corresponding payroll cutoff period.
                  </Text>
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {activeProduct ? (
        <Modal transparent animationType="fade" visible onRequestClose={() => setActiveProductId(null)}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.modalBackdrop}
          >
            <Pressable style={styles.modalDismissArea} onPress={() => setActiveProductId(null)} />
            <View style={[styles.optionSheet, { paddingBottom: getSafeBottomInset(insets.bottom, spacing.md) }]}>
              <View style={styles.sheetHandle} />
              <Text style={styles.sheetTitle}>Select product</Text>
              <TextInput
                value={productQuery}
                onChangeText={setProductQuery}
                placeholder="Search product..."
                placeholderTextColor={colors.muted}
                style={styles.productSearchInput}
                returnKeyType="search"
              />
              <ScrollView
                style={styles.optionList}
                contentContainerStyle={styles.optionListContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {filteredProducts.map((option) => {
                  const selected = activeProduct.productName === option.name;
                  return (
                    <Pressable
                      key={option.name}
                      style={[styles.optionRow, selected ? styles.optionRowActive : null]}
                      onPress={() => selectProduct(option)}
                    >
                      <View style={styles.optionTextBlock}>
                        <Text style={[styles.optionText, selected ? styles.optionTextActive : null]} numberOfLines={2}>
                          {option.name}
                        </Text>
                        {option.price > 0 ? <Text style={styles.optionMeta}>PHP {formatMoney(option.price)}</Text> : null}
                      </View>
                      {selected ? <Check size={18} color={colors.brand.goldStrong} strokeWidth={3} /> : null}
                    </Pressable>
                  );
                })}
                {!filteredProducts.length && !isLoadingProducts ? (
                  <View style={styles.optionEmpty}>
                    <Text style={styles.optionEmptyText}>
                      {products.length ? 'No products match your search.' : 'No products available from inventory.'}
                    </Text>
                  </View>
                ) : null}
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      ) : null}
    </View>
  );
}

function ModeCard({
  active,
  icon,
  title,
  detail,
  onPress,
}: {
  active: boolean;
  icon: React.ReactNode;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable style={[styles.modeCard, active ? styles.modeCardActive : null]} onPress={onPress}>
      <View style={styles.modeCardTopRow}>
        <View style={styles.modeIcon}>{icon}</View>
        <View style={[styles.modeCheck, active ? styles.modeCheckActive : null]}>
          {active ? <Check size={14} color={colors.brand.ink} strokeWidth={3} /> : null}
        </View>
      </View>
      <View style={styles.modeText}>
        <Text style={styles.modeTitle}>{title}</Text>
        <Text style={styles.modeDetail}>{detail}</Text>
      </View>
    </Pressable>
  );
}

function UsagePanel({ mode, usage }: { mode: DiscountMode; usage: PerkUsage | null }) {
  const sharedDiscountUsed = usage?.sharedDiscountAmountUsed ?? ((usage?.cashAmountUsed ?? 0) + (usage?.creditAmountUsed ?? 0));
  const sharedDiscountLimit = usage?.sharedDiscountAmountLimit ?? 3000;
  const sharedTransactions = usage?.sharedDiscountTransactionsUsed ?? ((usage?.cashTransactionsUsed ?? 0) + (usage?.creditTransactionsUsed ?? 0));
  const sharedTransactionLimit = usage?.sharedDiscountTransactionsLimit ?? 6;

  return (
    <View style={styles.usagePanel}>
      <UsageRow
        label="Yearly 15% discount cap used"
        value={`PHP ${formatMoney(sharedDiscountUsed)} / ${formatMoney(sharedDiscountLimit)}`}
      />
      <UsageRow
        label="Discount transactions used"
        value={`${sharedTransactions} / ${sharedTransactionLimit} this year`}
      />
    </View>
  );
}

function UsageRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.usageRow}>
      <Text style={styles.usageLabel}>{label}</Text>
      <Text style={styles.usageValue}>{value}</Text>
    </View>
  );
}

function FieldLabel({ label }: { label: string }) {
  return <Text style={styles.fieldLabel}>{label}</Text>;
}

function AmountRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.amountRow}>
      <Text style={styles.amountLabel}>{label}</Text>
      <Text style={styles.amountValue}>{value}</Text>
    </View>
  );
}

function parseAmount(value: string) {
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : 0;
}

const perksGuidelinesNotes = [
  {
    title: 'Employee Discount (Cash)',
    description: 'Enjoy 15% discount on store purchases when paying in cash. Limited to a PHP 3,000 yearly discount cap and a maximum of 6 transactions per calendar year.',
  },
  {
    title: 'Employee Charge (Salary Deduction)',
    description: 'Purchase store items on credit deducted from your upcoming salary. Subject to a PHP 3,000 yearly credit cap. Your first credit transaction of the year also receives a 15% discount!',
  },
  {
    title: 'Approval Code Verification',
    description: 'Submitting a perk request sends a 6-digit approval code to your company email. Enter the code in the app to immediately authorize and complete the request.',
  },
  {
    title: 'Live Store Inventory',
    description: 'Select products directly from live store inventory with verified unit prices. You can add multiple product lines in a single transaction.',
  },
  {
    title: 'E-Receipt & Payroll Settlement',
    description: 'Upon verification, an official e-receipt is generated and emailed to you. Charge purchases are settled through regular payroll deductions.',
  },
];

function formatMoney(value: number) {
  return value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDateDisplay(value: string) {
  if (!value) return '';
  const [year, month, day] = value.split('-');
  if (!year || !month || !day) return value;
  return `${month}/${day}/${year}`;
}

function fetchWithTimeout(url: string, timeoutMs = 12000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, {
    headers: { Accept: 'application/json' },
    signal: controller.signal,
  }).finally(() => clearTimeout(timeout));
}

function parseInventoryProducts(payload: unknown) {
  const data = payload as { inventories?: unknown; products?: unknown };
  const rows = Array.isArray(data.products)
    ? data.products
    : Array.isArray(data.inventories)
      ? data.inventories
      : [];
  const seen = new Set<string>();

  return rows
    .map((item) => {
      const row = item as { name?: unknown; item_name?: unknown; price?: unknown };
      const productName = typeof row.name === 'string'
        ? row.name.trim()
        : typeof row.item_name === 'string'
          ? row.item_name.trim()
          : '';
      const price = Number(row.price ?? 0);
      if (!productName || seen.has(productName.toLowerCase())) {
        return null;
      }
      seen.add(productName.toLowerCase());
      return { name: productName, price: Number.isFinite(price) ? price : 0 };
    })
    .filter((item: ProductOption | null): item is ProductOption => Boolean(item));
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
    paddingBottom: 140,
  },
  scrollWithKeyboardPanel: {
    paddingBottom: 280,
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
  title: {
    fontSize: 21,
    lineHeight: 26,
    color: colors.text,
    fontWeight: fontWeights.heavy,
  },
  modeGrid: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  modeCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'space-between',
    gap: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 12,
  },
  modeCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modeCardActive: {
    borderColor: colors.brand.goldStrong,
    backgroundColor: '#fffbeb',
  },
  modeIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeText: {
    flex: 1,
    minWidth: 0,
  },
  modeCheck: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeCheckActive: {
    borderColor: colors.brand.goldStrong,
    backgroundColor: colors.brand.gold,
  },
  modeTitle: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: fontWeights.heavy,
  },
  modeDetail: {
    marginTop: 2,
    color: colors.muted,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: fontWeights.medium,
  },
  formCard: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  modeIconSmall: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: '#fffbeb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitleBlock: {
    flex: 1,
    minWidth: 0,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: fontWeights.heavy,
  },
  cardSubtitle: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
  },
  usagePanel: {
    borderRadius: radius.md,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    marginBottom: spacing.md,
  },
  usageRow: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  usageLabel: {
    flex: 1,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
  },
  usageValue: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.heavy,
  },
  fieldLabel: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.bold,
    marginBottom: 8,
  },
  dateButton: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  dateText: {
    flex: 1,
    color: colors.text,
    fontSize: 15,
    fontWeight: fontWeights.bold,
  },
  placeholderText: {
    color: '#94a3b8',
  },
  productsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  productsTitle: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: fontWeights.heavy,
  },
  productHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  removeProductButton: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addProductButton: {
    minHeight: 38,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
  },
  addProductText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: fontWeights.heavy,
  },
  productStatus: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
    marginTop: -4,
    marginBottom: spacing.sm,
  },
  productColumns: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 5,
    marginBottom: 5,
  },
  productColumnLabel: {
    color: colors.text,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: fontWeights.bold,
  },
  productNameColumn: {
    flex: 1,
    minWidth: 0,
  },
  quantityColumn: {
    flex: 0.85,
    minWidth: 0,
  },
  priceColumn: {
    flex: 1,
    minWidth: 0,
  },
  productRow: {
    gap: 7,
    marginBottom: spacing.sm,
  },
  productNumberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  productInput: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    width: '100%',
  },
  productInputDisabled: {
    opacity: 0.62,
  },
  productInputText: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 13,
    fontWeight: fontWeights.medium,
  },
  productInputTextDisabled: {
    color: colors.muted,
  },
  productTextInput: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    color: colors.text,
    fontSize: Platform.OS === 'web' ? 16 : 13,
    fontWeight: fontWeights.medium,
    paddingHorizontal: 9,
    paddingVertical: 0,
  },
  amountPanel: {
    borderRadius: radius.md,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.md,
  },
  amountRow: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  amountLabel: {
    flex: 1,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
  },
  amountValue: {
    color: colors.text,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: fontWeights.heavy,
  },
  submitButton: {
    minHeight: 50,
    borderRadius: radius.md,
    backgroundColor: colors.brand.gold,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  submitButtonDisabled: {
    opacity: 0.65,
  },
  submitText: {
    color: colors.brand.ink,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: fontWeights.heavy,
  },
  submitStatus: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.bold,
    marginTop: spacing.sm,
  },
  perksOfflineNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  perksOfflineNoticeTitle: {
    color: '#991b1b',
    fontSize: 14,
    fontWeight: fontWeights.heavy,
    marginBottom: 2,
  },
  perksOfflineNoticeText: {
    color: '#b91c1c',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.medium,
  },
  submitButtonOffline: {
    backgroundColor: '#fee2e2',
    borderColor: '#fca5a5',
    borderWidth: 1,
  },
  submitTextOffline: {
    color: '#991b1b',
  },
  suspendedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  suspendedIconBadge: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: '#fee2e2',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  suspendedBannerTitle: {
    color: '#991b1b',
    fontSize: 14,
    fontWeight: fontWeights.heavy,
    marginBottom: 2,
  },
  suspendedBannerText: {
    color: '#b91c1c',
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: fontWeights.medium,
  },
  suspendedBannerDateBold: {
    color: '#991b1b',
    fontWeight: fontWeights.heavy,
  },
  suspendedDatesBox: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#fecaca',
  },
  suspendedDatesTitle: {
    color: '#991b1b',
    fontSize: 12,
    fontWeight: fontWeights.bold,
    marginBottom: 2,
  },
  suspendedDatesText: {
    color: '#991b1b',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.semibold,
  },
  liftedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  liftedIconBadge: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: '#dcfce7',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  liftedBannerTitle: {
    color: '#166534',
    fontSize: 14,
    fontWeight: fontWeights.heavy,
    marginBottom: 2,
  },
  liftedBannerText: {
    color: '#15803d',
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: fontWeights.medium,
  },
  liftedBannerDateBold: {
    color: '#166534',
    fontWeight: fontWeights.heavy,
  },
  submitButtonSuspended: {
    backgroundColor: '#fee2e2',
    borderColor: '#fca5a5',
    borderWidth: 1,
  },
  submitTextSuspended: {
    color: '#991b1b',
  },
  emailPanel: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.semantic.warning,
    backgroundColor: '#fffbeb',
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  verifyPanel: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    padding: spacing.md,
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  emailTitle: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: fontWeights.heavy,
  },
  emailHint: {
    marginTop: 3,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
  },
  emailInput: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 15,
    fontWeight: fontWeights.medium,
    paddingHorizontal: spacing.md,
    paddingVertical: 0,
    marginTop: spacing.sm,
  },
  codeInput: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: fontWeights.heavy,
    letterSpacing: 4,
    textAlign: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 0,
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
  cancelText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: fontWeights.heavy,
  },
  doneText: {
    color: colors.surface,
    fontSize: 14,
    fontWeight: fontWeights.heavy,
  },
  optionSheet: {
    maxHeight: '85%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  keyboardSheetWrap: {
    width: '100%',
    justifyContent: 'flex-end',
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
  productSearchInput: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    color: colors.text,
    fontSize: 15,
    fontWeight: fontWeights.medium,
    paddingHorizontal: spacing.md,
    paddingVertical: 0,
    marginBottom: spacing.sm,
  },
  optionList: {
    maxHeight: 360,
    flexShrink: 1,
  },
  optionListContent: {
    paddingBottom: spacing.xs,
  },
  optionRow: {
    minHeight: 64,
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
    color: colors.text,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: fontWeights.bold,
    textAlign: 'center',
  },
  optionTextActive: {
    color: '#92400e',
  },
  optionTextBlock: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionMeta: {
    marginTop: 2,
    color: colors.brand.goldStrong,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: fontWeights.heavy,
    textAlign: 'center',
  },
  optionEmpty: {
    minHeight: 50,
    borderRadius: radius.md,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  optionEmptyText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: fontWeights.medium,
    textAlign: 'center',
  },
  notesBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(7, 20, 38, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.md,
  },
  notesPanel: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '85%',
    borderRadius: radius.lg,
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
    marginBottom: spacing.md,
  },
  notesTitle: {
    color: colors.text,
    fontSize: 20,
    lineHeight: 25,
    fontWeight: fontWeights.heavy,
  },
  notesSubtitle: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 19,
    marginTop: 2,
  },
  notesCloseButton: {
    width: 34,
    height: 34,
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
  timelineNoteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    minHeight: 44,
  },
  timelineMarkerColumn: {
    width: 18,
    alignItems: 'center',
    alignSelf: 'stretch',
    marginRight: 8,
  },
  timelineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: colors.brand.goldStrong,
    backgroundColor: colors.surface,
    marginTop: 5,
  },
  timelineLine: {
    flex: 1,
    width: 1,
    backgroundColor: '#e2e8f0',
    marginTop: 3,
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
  timelineNoteText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.medium,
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
    marginTop: spacing.xs,
  },
  deadlineNoteText: {
    flex: 1,
    color: '#b45309',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: fontWeights.medium,
  },
  deadlineStrong: {
    fontWeight: fontWeights.heavy,
  },
  historyBannerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ffffff',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    marginBottom: spacing.md,
  },
  historyIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyBannerTitle: {
    fontSize: 13.5,
    fontWeight: fontWeights.heavy,
    color: colors.brand.ink,
  },
  historyBannerSubtitle: {
    fontSize: 11.5,
    fontWeight: fontWeights.medium,
    color: colors.muted,
    marginTop: 1,
  },
  historyEmptyText: {
    fontSize: 13,
    color: colors.muted,
    textAlign: 'center',
    paddingVertical: spacing.lg,
  },
  historyPeriodCard: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    marginBottom: 12,
    overflow: 'hidden',
  },
  historyPeriodHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f8fafc',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  historyPeriodTitle: {
    fontSize: 12.5,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
    flex: 1,
  },
  historyPeriodTotal: {
    fontSize: 12.5,
    fontWeight: fontWeights.heavy,
    color: '#991b1b',
  },
  historyItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  historyItemName: {
    fontSize: 12.5,
    fontWeight: fontWeights.bold,
    color: '#0f172a',
  },
  historyItemMeta: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 2,
  },
  historyItemAmount: {
    fontSize: 12.5,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  perkHistoryHeaderBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  perkHistoryHeaderBtnPressed: {
    opacity: 0.76,
    transform: [{ scale: 0.98 }],
  },
  chargeBalanceCard: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 16,
    padding: 14,
    marginBottom: spacing.md,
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
    fontSize: 22,
    lineHeight: 27,
    fontWeight: fontWeights.heavy,
    color: '#b91c1c',
    marginTop: 4,
    marginBottom: 2,
  },
  chargeBalanceSub: {
    fontSize: 11.5,
    color: '#991b1b',
    fontWeight: fontWeights.medium,
  },
  chargeBalanceIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#fee2e2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyTabBar: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    borderRadius: radius.md,
    padding: 3,
    marginBottom: spacing.sm,
  },
  historyTabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: radius.md - 2,
  },
  historyTabItemActive: {
    backgroundColor: colors.primary,
  },
  historyTabText: {
    fontSize: 12.5,
    fontWeight: fontWeights.bold,
    color: colors.muted,
  },
  historyTabTextActive: {
    color: '#ffffff',
  },
  historyLoadingWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    gap: 6,
  },
  perkReqCard: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    backgroundColor: '#ffffff',
  },
  perkReqHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  perkReqTitle: {
    fontSize: 13,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
  perkReqDate: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 2,
  },
  perkReqStatusPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  perkReqStatusApproved: {
    backgroundColor: '#ecfdf5',
    borderColor: '#a7f3d0',
  },
  perkReqStatusPending: {
    backgroundColor: '#fffbeb',
    borderColor: '#fde68a',
  },
  perkReqStatusRejected: {
    backgroundColor: '#fef2f2',
    borderColor: '#fecaca',
  },
  perkReqStatusText: {
    fontSize: 9.5,
    fontWeight: fontWeights.heavy,
  },
  perkReqStatusTextApproved: {
    color: '#047857',
  },
  perkReqStatusTextPending: {
    color: '#b45309',
  },
  perkReqStatusTextRejected: {
    color: '#b91c1c',
  },
  perkReqItems: {
    fontSize: 12,
    color: '#475569',
    marginTop: 8,
    backgroundColor: '#f8fafc',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  perkReqTotalsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  perkReqMeta: {
    fontSize: 11,
    color: colors.muted,
    fontWeight: fontWeights.medium,
  },
  perkReqFinalAmount: {
    fontSize: 13,
    fontWeight: fontWeights.heavy,
    color: '#0f172a',
  },
});
