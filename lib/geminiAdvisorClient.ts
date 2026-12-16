/**
 * Gemini Financial Advisor Client (lib/geminiAdvisorClient.ts)
 *
 * Builds a privacy-safe, unified financial summary from financialEngine
 * and calls the secure server-side endpoint POST /api/ai/advisor.
 */

import { Platform } from 'react-native';
import { Transaction, Wallet } from './storage';
import { calculateOperationalCashflow, isOperationalExpenseTx } from './financialEngine';
import { getCategoryName } from './i18n';
import { getJameyas, getJameyaTotalNetBalance } from './jameyaStorage';

const DEFAULT_PRODUCTION_ADVISOR_URL = 'https://mizan-vert.vercel.app/api/ai/advisor';

function getAdvisorEndpointUrl(): string {
  if (Platform.OS === 'web') {
    return '/api/ai/advisor';
  }
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain) {
    const base = domain.startsWith('http') ? domain : `https://${domain}`;
    return `${base.replace(/\/$/, '')}/api/ai/advisor`;
  }
  return DEFAULT_PRODUCTION_ADVISOR_URL;
}

export interface AdvisorChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface GeminiAdvisorResult {
  ok: boolean;
  reply?: string;
  model?: string;
  errorCode?: 'MISSING_API_KEY' | 'NETWORK_ERROR' | 'SERVER_ERROR';
}

export async function askGeminiAdvisor(params: {
  question: string;
  language: 'ar' | 'en';
  transactions: Transaction[];
  selectedWallet: Wallet | null;
  cashBalance: number;
  budgets: Record<string, number>;
  history: AdvisorChatTurn[];
}): Promise<GeminiAdvisorResult> {
  const { question, language, transactions, selectedWallet, cashBalance, budgets, history } = params;
  const walletId = selectedWallet?.id;
  const currency = selectedWallet?.currency || 'KWD';
  const walletName = selectedWallet?.name || (language === 'ar' ? 'كل المحافظ' : 'All Wallets');

  const walletTxns = walletId
    ? transactions.filter(
        (t) => t.walletId === walletId || (t.type === 'transfer' && t.toWalletId === walletId)
      )
    : transactions;

  const now = new Date();
  const monthlyTxns = walletTxns.filter((t) => {
    const d = new Date(t.date);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });

  // Unified operational metrics from financialEngine
  const monthly = calculateOperationalCashflow(monthlyTxns, walletId);
  const allTime = calculateOperationalCashflow(walletTxns, walletId);
  const savingsRate =
    monthly.income > 0 ? Math.max(-100, Math.min(100, Math.round((monthly.net / monthly.income) * 100))) : 0;

  // Top spending categories (pure operational expenses this month)
  const monthlyPureExpenses = monthlyTxns.filter((t) => isOperationalExpenseTx(t));
  const pureTotal = monthlyPureExpenses.reduce((s, t) => s + t.amount, 0);
  const catMap = new Map<string, number>();
  for (const tx of monthlyPureExpenses) {
    catMap.set(tx.category, (catMap.get(tx.category) || 0) + tx.amount);
  }
  const topCategories = Array.from(catMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([catId, amount]) => ({
      name: getCategoryName(catId, language),
      amount: Math.round(amount * 1000) / 1000,
      percent: pureTotal > 0 ? Math.round((amount / pureTotal) * 100) : 0,
    }));

  // Active budgets snapshot
  const budgetList = Object.entries(budgets || {})
    .filter(([, limit]) => limit > 0)
    .slice(0, 8)
    .map(([catId, limit]) => ({
      category: getCategoryName(catId, language),
      spent: Math.round((catMap.get(catId) || 0) * 1000) / 1000,
      limit,
    }));

  // ROSCA snapshot
  let roscaNetBalance = 0;
  let activeCirclesCount = 0;
  try {
    const allJameyas = await getJameyas();
    const scoped = walletId ? allJameyas.filter((j) => j.walletId === walletId) : allJameyas;
    roscaNetBalance = Math.round(getJameyaTotalNetBalance(scoped) * 1000) / 1000;
    activeCirclesCount = scoped.filter((j) => j.paidMonthsCount < j.totalMonths).length;
  } catch {}

  const summary = {
    walletName,
    currency,
    cashBalance: Math.round(cashBalance * 1000) / 1000,
    monthlyIncome: Math.round(monthly.income * 1000) / 1000,
    monthlyExpense: Math.round(monthly.expense * 1000) / 1000,
    monthlyNet: Math.round(monthly.net * 1000) / 1000,
    savingsRate,
    allTimeIncome: Math.round(allTime.income * 1000) / 1000,
    allTimeExpense: Math.round(allTime.expense * 1000) / 1000,
    allTimeNet: Math.round(allTime.net * 1000) / 1000,
    roscaNetBalance,
    activeCirclesCount,
    topCategories,
    budgets: budgetList,
  };

  try {
    const response = await fetch(getAdvisorEndpointUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        language,
        summary,
        history: history.slice(-6),
      }),
    });

    if (!response.ok) {
      let code: GeminiAdvisorResult['errorCode'] = 'SERVER_ERROR';
      try {
        const errBody = await response.json();
        if (errBody?.code === 'MISSING_API_KEY') code = 'MISSING_API_KEY';
      } catch {}
      return { ok: false, errorCode: code };
    }

    const data = await response.json();
    if (data?.reply && typeof data.reply === 'string') {
      return { ok: true, reply: data.reply, model: data.model || 'gemini-2.5-flash' };
    }
    return { ok: false, errorCode: 'SERVER_ERROR' };
  } catch {
    return { ok: false, errorCode: 'NETWORK_ERROR' };
  }
}
