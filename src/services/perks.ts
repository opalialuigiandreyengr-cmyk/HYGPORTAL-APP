import { supabase } from '../lib/supabase';
import { env } from '../lib/env';
import { getCacheJSON, removeCacheItem, setCacheJSON } from '../lib/localCache';
import { getPerkUsageCacheKey } from '../utils/userCache';

export type PerkFormType = 'discount' | 'charge';

export type PerkProductInput = {
  name: string;
  quantity: number;
  price: number;
};

export type StartPerkRequestInput = {
  formType: PerkFormType;
  transactionDate: string;
  products: PerkProductInput[];
  email?: string;
};

export type StartedPerkRequest = {
  requestId: string;
  email: string;
  requestLabel: string;
};

export type VerifiedPerkRequest = {
  requestId: string;
  email: string;
  requestLabel: string;
  productName: string;
  transactionDate: string;
  amount: number;
  finalAmount: number;
};

export type PerkUsage = {
  cashAmountUsed: number;
  cashAmountLimit: number;
  cashTransactionsUsed: number;
  cashTransactionsLimit: number;
  creditAmountUsed: number;
  creditAmountLimit: number;
  creditFirstDiscountUsed: boolean;
  creditTransactionsUsed: number;
  sharedDiscountAmountUsed: number;
  sharedDiscountAmountLimit: number;
  sharedDiscountTransactionsUsed: number;
  sharedDiscountTransactionsLimit: number;
  creditTransactionLimit: number;
};

export async function loadPerkUsage(): Promise<PerkUsage | null> {
  const cacheKey = await getPerkUsageCacheKey();
  try {
    const { data, error } = await supabase.rpc('get_my_perk_usage');

    if (error) {
      throw error;
    }

    const row = Array.isArray(data) ? data[0] : data;
    const fallbackSharedUsed = Number(row?.cash_amount_used ?? 0) + Number(row?.credit_amount_used ?? 0);
    const fallbackSharedTransactions = Number(row?.cash_transactions_used ?? 0)
      + (Boolean(row?.credit_first_discount_used) ? 1 : 0);
    const result = {
      cashAmountUsed: Number(row?.cash_amount_used ?? 0),
      cashAmountLimit: Number(row?.cash_amount_limit ?? 3000),
      cashTransactionsUsed: Number(row?.cash_transactions_used ?? 0),
      cashTransactionsLimit: Number(row?.cash_transactions_limit ?? 6),
      creditAmountUsed: Number(row?.credit_amount_used ?? 0),
      creditAmountLimit: Number(row?.credit_amount_limit ?? 3000),
      creditFirstDiscountUsed: Boolean(row?.credit_first_discount_used),
      creditTransactionsUsed: Number(row?.credit_transactions_used ?? 0),
      sharedDiscountAmountUsed: Number(row?.shared_discount_amount_used ?? fallbackSharedUsed),
      sharedDiscountAmountLimit: Number(row?.shared_discount_amount_limit ?? 3000),
      sharedDiscountTransactionsUsed: Number(row?.shared_discount_transactions_used ?? fallbackSharedTransactions),
      sharedDiscountTransactionsLimit: Number(row?.shared_discount_transactions_limit ?? 6),
      creditTransactionLimit: Number(row?.credit_transaction_limit ?? 3000),
    } satisfies PerkUsage;

    await setCacheJSON(cacheKey, result);
    await removeCacheItem('my_perk_usage_v1').catch(() => {});
    return result;
  } catch (err) {
    const cached = await getCacheJSON<PerkUsage>(cacheKey);
    if (cached) {
      return cached;
    }
    return null;
  }
}

export async function startPerkRequest(input: StartPerkRequestInput) {
  const data = await invokePerkEmail({
    action: 'start',
    formType: input.formType,
    transactionDate: input.transactionDate,
    products: input.products,
    email: input.email?.trim() || undefined,
  });

  return {
    requestId: String(data.requestId),
    email: String(data.email),
    requestLabel: String(data.requestLabel),
  } satisfies StartedPerkRequest;
}

export async function verifyPerkRequest(requestId: string, approvalCode: string) {
  const data = await invokePerkEmail({
    action: 'verify',
    requestId,
    approvalCode,
  });

  return {
    requestId: String(data.requestId),
    email: String(data.email),
    requestLabel: String(data.requestLabel),
    productName: String(data.productName),
    transactionDate: String(data.transactionDate),
    amount: Number(data.amount ?? 0),
    finalAmount: Number(data.finalAmount ?? 0),
  } satisfies VerifiedPerkRequest;
}

async function invokePerkEmail(body: Record<string, unknown>) {
  const { data: sessionResult } = await supabase.auth.getSession();
  const accessToken = sessionResult.session?.access_token;
  if (!accessToken) {
    throw new Error('Login session expired. Please sign in again.');
  }

  const functionUrl = `${env.supabaseUrl.replace(/\/$/, '')}/functions/v1/perk-email`;
  let response: Response;
  try {
    response = await fetch(functionUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: env.supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(`Cannot reach perk-email Edge Function. Check deployment and connection: ${functionUrl}`);
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  const message = (payload as { error?: unknown })?.error;
  if (!response.ok || message) {
    throw new Error(typeof message === 'string' && message.trim()
      ? message
      : `Edge Function returned HTTP ${response.status}.`);
  }

  return payload as Record<string, unknown>;
}

export type PerkAccessStatus = {
  isBlocked: boolean;
  bannerTitle: string;
  bannerMessage: string;
};

const DEFAULT_PERK_HOLD_TITLE = 'Perks Access On Hold';
const DEFAULT_PERK_HOLD_MESSAGE =
  'Product Charging and Discount is currently on hold. You are temporarily suspended from applying perks due to observed abuse of privilege.';

export async function loadPerkAccessStatus(): Promise<PerkAccessStatus> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const userId = session?.user?.id ?? 'anon';
  const cacheKey = `perk_access_status_v1_${userId}`;

  try {
    const { data, error } = await supabase.rpc('get_my_perk_access_status');
    if (error) {
      throw error;
    }

    const row = Array.isArray(data) ? data[0] : data;
    const isBlocked = Boolean(row?.is_blocked);
    const result: PerkAccessStatus = {
      isBlocked,
      bannerTitle:
        typeof row?.banner_title === 'string' && row.banner_title.trim()
          ? row.banner_title.trim()
          : DEFAULT_PERK_HOLD_TITLE,
      bannerMessage:
        typeof row?.banner_message === 'string' && row.banner_message.trim()
          ? row.banner_message.trim()
          : DEFAULT_PERK_HOLD_MESSAGE,
    };
    await setCacheJSON(cacheKey, result);
    return result;
  } catch {
    const cached = await getCacheJSON<PerkAccessStatus>(cacheKey);
    if (cached) {
      return cached;
    }
    return {
      isBlocked: false,
      bannerTitle: DEFAULT_PERK_HOLD_TITLE,
      bannerMessage: DEFAULT_PERK_HOLD_MESSAGE,
    };
  }
}
