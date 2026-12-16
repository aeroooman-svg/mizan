/**
 * AI Usage Quota & Mizan Plus Tier Manager (lib/aiQuota.ts)
 *
 * Enforces monthly usage limits for Gemini AI Advisor:
 * - Free tier: 10 real Gemini AI questions / month (resets automatically each calendar month)
 * - Mizan Plus (Paid): 300 real Gemini AI questions / month + priority insights
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const FREE_MONTHLY_AI_LIMIT = 10;
export const PLUS_MONTHLY_AI_LIMIT = 300;

const AI_QUOTA_STORAGE_KEY = '@mizan_ai_quota_v1';
const MIZAN_PLUS_STORAGE_KEY = '@mizan_plus_active_v1';

export type SubscriptionTier = 'free' | 'plus';

export interface AiQuotaStatus {
  tier: SubscriptionTier;
  used: number;
  limit: number;
  remaining: number;
  monthKey: string; // YYYY-MM
  isExhausted: boolean;
}

export function getCurrentMonthKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/**
 * Pure quota state calculator (unit-testable).
 */
export function computeQuotaState(
  used: number,
  tier: SubscriptionTier,
  monthKey: string
): AiQuotaStatus {
  const limit = tier === 'plus' ? PLUS_MONTHLY_AI_LIMIT : FREE_MONTHLY_AI_LIMIT;
  const safeUsed = Math.max(0, Math.floor(used || 0));
  const remaining = Math.max(0, limit - safeUsed);
  return {
    tier,
    used: safeUsed,
    limit,
    remaining,
    monthKey,
    isExhausted: remaining <= 0,
  };
}

export async function getMizanPlusStatus(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(MIZAN_PLUS_STORAGE_KEY);
    return val === 'true';
  } catch {
    return false;
  }
}

export async function setMizanPlusStatus(active: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(MIZAN_PLUS_STORAGE_KEY, active ? 'true' : 'false');
  } catch {}
}

export async function getAiQuotaStatus(now: Date = new Date()): Promise<AiQuotaStatus> {
  const monthKey = getCurrentMonthKey(now);
  const isPlus = await getMizanPlusStatus();
  const tier: SubscriptionTier = isPlus ? 'plus' : 'free';

  try {
    const raw = await AsyncStorage.getItem(AI_QUOTA_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.monthKey === monthKey && typeof parsed.used === 'number') {
        return computeQuotaState(parsed.used, tier, monthKey);
      }
    }
  } catch {}

  return computeQuotaState(0, tier, monthKey);
}

export async function consumeAiQuota(now: Date = new Date()): Promise<AiQuotaStatus> {
  const current = await getAiQuotaStatus(now);
  const nextUsed = current.used + 1;
  try {
    await AsyncStorage.setItem(
      AI_QUOTA_STORAGE_KEY,
      JSON.stringify({ monthKey: current.monthKey, used: nextUsed })
    );
  } catch {}
  return computeQuotaState(nextUsed, current.tier, current.monthKey);
}
