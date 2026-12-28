/**
 * Cross-Screen Financial Consistency Automated Test Suite
 * (__tests__/consistency.test.ts)
 *
 * Guarantees that EVERY module in MIZAN (Financial Engine, Executive PDF Analytics,
 * Monthly Digest Report, Quick Glance Widget, Smart Advisor, and AI Advisor)
 * produces IDENTICAL operational income, expense/outflow, and net surplus numbers
 * for the exact same dataset — preventing any future regression or divergence.
 */

import { calculateOperationalCashflow, computeGoalSyncDeltas, isSavingsGoalTx } from '../lib/financialEngine';
import { computeFinancialReportData } from '../lib/financialReportAnalytics';
import { generateMonthlyReport } from '../lib/monthlyReport';
import { getWidgetData } from '../lib/widgetDataProvider';
import { getTodaySummary } from '../lib/smartAdvisor';
import { generateFinancialRecommendations } from '../lib/aiAdvisor';
import { computeQuotaState, FREE_MONTHLY_AI_LIMIT, PLUS_MONTHLY_AI_LIMIT } from '../lib/aiQuota';
import { Transaction, Wallet } from '../lib/storage';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Consistency Check Failed: ${message}`);
  }
}

function assertClose(actual: number, expected: number, label: string) {
  if (Math.abs(actual - expected) > 0.001) {
    throw new Error(`Consistency Check Failed [${label}]: expected ${expected}, got ${actual}`);
  }
}

export function runConsistencyTests() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const todayIso = new Date(year, month, now.getDate(), 12, 0, 0).toISOString();
  const earlierThisMonthIso = new Date(year, month, Math.max(1, now.getDate() === 1 ? 1 : now.getDate() - 1), 10, 0, 0).toISOString();

  const mainWallet: Wallet = {
    id: 'w_main',
    name: 'Main Wallet',
    currency: 'KWD',
    color: '#0D7C66',
    icon: 'account-balance-wallet',
    initialBalance: 100,
    createdAt: earlierThisMonthIso,
  };

  const secondaryWallet: Wallet = {
    id: 'w_rent',
    name: 'Rent Wallet',
    currency: 'KWD',
    color: '#3B82F6',
    icon: 'home',
    initialBalance: 0,
    createdAt: earlierThisMonthIso,
  };

  const wallets = [mainWallet, secondaryWallet];

  const txns: Transaction[] = [
    // --- Operational Income (Total = 1,250 KWD) ---
    {
      id: 'tx_salary',
      type: 'income',
      amount: 1000,
      category: 'salary',
      description: 'Monthly Salary',
      date: earlierThisMonthIso,
      walletId: 'w_main',
      createdAt: earlierThisMonthIso,
    },
    {
      id: 'tx_bonus',
      type: 'income',
      amount: 200,
      category: 'bonus',
      description: 'Bonus',
      date: earlierThisMonthIso,
      walletId: 'w_main',
      createdAt: earlierThisMonthIso,
    },
    {
      id: 'tx_transfer_in',
      type: 'transfer',
      amount: 50,
      category: 'transfer',
      description: 'Transfer from Rent Wallet',
      date: earlierThisMonthIso,
      walletId: 'w_rent',
      toWalletId: 'w_main',
      createdAt: earlierThisMonthIso,
    },

    // --- Operational Expenses (Pure = 250 KWD; Today = 25 KWD) ---
    {
      id: 'tx_food_today',
      type: 'expense',
      amount: 25,
      category: 'food',
      description: 'Lunch today',
      date: todayIso,
      walletId: 'w_main',
      createdAt: todayIso,
    },
    {
      id: 'tx_food_earlier',
      type: 'expense',
      amount: 125,
      category: 'food',
      description: 'Groceries',
      date: earlierThisMonthIso,
      walletId: 'w_main',
      createdAt: earlierThisMonthIso,
    },
    {
      id: 'tx_shopping',
      type: 'expense',
      amount: 100,
      category: 'shopping',
      description: 'Clothes',
      date: earlierThisMonthIso,
      walletId: 'w_main',
      createdAt: earlierThisMonthIso,
    },

    // --- Outgoing Transfer (100 KWD -> Operational Outflow = 350 KWD) ---
    {
      id: 'tx_transfer_out',
      type: 'transfer',
      amount: 100,
      category: 'rent',
      description: 'Rent transfer',
      date: earlierThisMonthIso,
      walletId: 'w_main',
      toWalletId: 'w_rent',
      createdAt: earlierThisMonthIso,
    },

    // --- Non-Operational Capital Movements (MUST be excluded from operational income/expense) ---
    {
      id: 'tx_rosca_deposit',
      type: 'expense',
      amount: 200,
      category: 'jameya_savings',
      description: 'ادخار قسط جمعية (1/8)',
      date: todayIso,
      walletId: 'w_main',
      createdAt: todayIso,
    },
    {
      id: 'jam_payout_tx_5',
      type: 'income',
      amount: 700,
      category: 'other_income',
      description: 'قبض جمعية: جمعية (دور الشهر الـ 5)',
      date: todayIso,
      walletId: 'w_main',
      createdAt: todayIso,
    },
    {
      id: 'tx_loan_given',
      type: 'expense',
      amount: 110,
      category: 'debt_loan',
      description: 'Loan given to friend',
      date: earlierThisMonthIso,
      walletId: 'w_main',
      createdAt: earlierThisMonthIso,
    },
    {
      id: 'tx_loan_collected',
      type: 'income',
      amount: 115,
      category: 'debt_loan',
      description: 'Loan collected from friend',
      date: earlierThisMonthIso,
      walletId: 'w_main',
      createdAt: earlierThisMonthIso,
    },
    {
      id: 'tx_atm',
      type: 'transfer',
      amount: 20,
      category: 'atm_withdrawal',
      isAtmWithdrawal: true,
      description: 'ATM Cash Withdrawal',
      date: todayIso,
      walletId: 'w_main',
      createdAt: todayIso,
    },
    // Legacy savings jar deposit (saved before v1.0.13 with category='investment')
    {
      id: 'tx_jar_legacy_deposit',
      type: 'expense',
      amount: 400,
      category: 'investment',
      description: 'Manual saving for goal: Emergency',
      date: todayIso,
      walletId: 'w_main',
      createdAt: todayIso,
    },
    // New savings jar withdrawal (with goalId + savings_goal category)
    {
      id: 'tx_jar_withdraw',
      type: 'income',
      amount: 50,
      category: 'savings_goal',
      goalId: 'g_emergency',
      description: 'Withdraw savings from goal: Emergency',
      date: todayIso,
      walletId: 'w_main',
      createdAt: todayIso,
    },
  ];

  // Expected canonical operational numbers for w_main
  const EXPECTED_INCOME = 1250; // 1000 + 200 + 50 (excludes 700 ROSCA payout & 115 loan)
  const EXPECTED_PURE_EXPENSE = 250; // 25 + 125 + 100 (excludes 200 ROSCA, 110 loan, 20 ATM)
  const EXPECTED_OUTFLOW = 350; // 250 + 100 outgoing transfer
  const EXPECTED_NET = 900; // 1250 - 350
  const EXPECTED_SAVINGS_RATE = 72; // Math.round(900 / 1250 * 100)
  const EXPECTED_TODAY_SPENT = 25; // Excludes today's 200 ROSCA deposit & 20 ATM
  const EXPECTED_TODAY_EARNED = 0; // Excludes today's 700 ROSCA payout

  // 1. Canonical Financial Engine
  const walletTxns = txns.filter(
    (t) => t.walletId === mainWallet.id || (t.type === 'transfer' && t.toWalletId === mainWallet.id)
  );
  const engineRes = calculateOperationalCashflow(walletTxns, mainWallet.id);
  assertClose(engineRes.income, EXPECTED_INCOME, 'financialEngine.income');
  assertClose(engineRes.expense, EXPECTED_OUTFLOW, 'financialEngine.expense');
  assertClose(engineRes.net, EXPECTED_NET, 'financialEngine.net');

  // 2. Executive PDF & Register Analytics (lib/financialReportAnalytics.ts)
  const pdfReport = computeFinancialReportData(txns, mainWallet, 'en', wallets, []);
  assertClose(pdfReport.totalIncome, EXPECTED_INCOME, 'pdfReport.totalIncome');
  assertClose(pdfReport.totalExpense, EXPECTED_OUTFLOW, 'pdfReport.totalExpense');
  assertClose(pdfReport.pureExpense, EXPECTED_PURE_EXPENSE, 'pdfReport.pureExpense');
  assertClose(pdfReport.netSavings, EXPECTED_NET, 'pdfReport.netSavings');
  assert(pdfReport.savingsRate === EXPECTED_SAVINGS_RATE, `pdfReport.savingsRate expected ${EXPECTED_SAVINGS_RATE}, got ${pdfReport.savingsRate}`);
  // Donut category percentages must sum to ~100% (based on pureExpense, not totalExpense)
  const catPctSum = pdfReport.categories.reduce((s, c) => s + c.percentage, 0);
  assert(catPctSum >= 99.5 && catPctSum <= 100.5, `pdfReport category percentages must sum to ~100%, got ${catPctSum}%`);

  // 3. Monthly Digest Report (lib/monthlyReport.ts)
  const digest = generateMonthlyReport(txns, mainWallet, year, month, 'en');
  assertClose(digest.totalIncome, EXPECTED_INCOME, 'monthlyReport.totalIncome');
  assertClose(digest.pureExpense, EXPECTED_PURE_EXPENSE, 'monthlyReport.pureExpense');
  assertClose(digest.totalExpense, EXPECTED_OUTFLOW, 'monthlyReport.totalExpense');
  assertClose(digest.netSavings, EXPECTED_NET, 'monthlyReport.netSavings');
  assert(digest.savingsRatePercent === EXPECTED_SAVINGS_RATE, `monthlyReport.savingsRatePercent expected ${EXPECTED_SAVINGS_RATE}, got ${digest.savingsRatePercent}`);

  // 4. Quick Glance Widget (lib/widgetDataProvider.ts)
  const widget = getWidgetData(txns, wallets, mainWallet, 85, {}, 'KWD');
  assertClose(widget.balance, EXPECTED_NET, 'widget.balance (monthly operational net)');
  assert(widget.savingsRate === EXPECTED_SAVINGS_RATE, `widget.savingsRate expected ${EXPECTED_SAVINGS_RATE}, got ${widget.savingsRate}`);
  assertClose(widget.todaySpent, EXPECTED_TODAY_SPENT, 'widget.todaySpent');
  assertClose(widget.todayEarned, EXPECTED_TODAY_EARNED, 'widget.todayEarned');

  // 5. Smart Advisor Today Summary (lib/smartAdvisor.ts)
  const advisorToday = getTodaySummary(walletTxns, mainWallet.id);
  assertClose(advisorToday.spent, EXPECTED_TODAY_SPENT, 'smartAdvisor.today.spent');
  assertClose(advisorToday.earned, EXPECTED_TODAY_EARNED, 'smartAdvisor.today.earned');

  // 6. AI Advisor Recommendations (lib/aiAdvisor.ts)
  // With 72% operational savings rate, must recognize high savings (>=20%) and NOT warn about low savings
  const recs = generateFinancialRecommendations(txns, mainWallet, 85);
  assert(recs.some((r) => r.id === 'save_high'), 'aiAdvisor should detect high operational savings rate (72%)');
  assert(!recs.some((r) => r.id === 'save_low'), 'aiAdvisor should NOT warn about low savings');

  // 7. Savings Jar Two-Way Edit/Delete Sync (computeGoalSyncDeltas)
  const mockGoals = [{ id: 'g_emergency', name: 'Emergency', walletId: 'w_main' }];
  const legacyJarTx = txns.find((t) => t.id === 'tx_jar_legacy_deposit')!;
  assert(isSavingsGoalTx(legacyJarTx), 'Legacy jar deposit must be recognized by isSavingsGoalTx');

  // Editing 400 -> 300 on legacy jar deposit must reduce Emergency jar by 100
  const editDeltas = computeGoalSyncDeltas(legacyJarTx, { ...legacyJarTx, amount: 300 }, mockGoals);
  assert(editDeltas.length === 1 && editDeltas[0].goalId === 'g_emergency' && editDeltas[0].delta === -100,
    `Editing legacy jar 400->300 expected delta -100, got ${JSON.stringify(editDeltas)}`);

  // Deleting 400 deposit must reduce Emergency jar by 400
  const deleteDeltas = computeGoalSyncDeltas(legacyJarTx, null, mockGoals);
  assert(deleteDeltas.length === 1 && deleteDeltas[0].goalId === 'g_emergency' && deleteDeltas[0].delta === -400,
    `Deleting jar 400 deposit expected delta -400, got ${JSON.stringify(deleteDeltas)}`);

  // Editing 50 withdrawal -> 20 withdrawal must return +30 to Emergency jar
  const jarWithdrawTx = txns.find((t) => t.id === 'tx_jar_withdraw')!;
  const withdrawEditDeltas = computeGoalSyncDeltas(jarWithdrawTx, { ...jarWithdrawTx, amount: 20 }, mockGoals);
  assert(withdrawEditDeltas.length === 1 && withdrawEditDeltas[0].goalId === 'g_emergency' && withdrawEditDeltas[0].delta === 30,
    `Editing jar withdrawal 50->20 expected delta +30, got ${JSON.stringify(withdrawEditDeltas)}`);

  // 8. AI Usage Quota & Mizan Plus Tier Enforcement (lib/aiQuota.ts)
  const freeFresh = computeQuotaState(0, 'free', '2026-12');
  assert(freeFresh.limit === FREE_MONTHLY_AI_LIMIT && freeFresh.remaining === FREE_MONTHLY_AI_LIMIT && !freeFresh.isExhausted, 'Free quota should start full');
  const freeExhausted = computeQuotaState(FREE_MONTHLY_AI_LIMIT, 'free', '2026-12');
  assert(freeExhausted.remaining === 0 && freeExhausted.isExhausted, 'Free quota must be exhausted at limit');
  const plusActive = computeQuotaState(FREE_MONTHLY_AI_LIMIT, 'plus', '2026-12');
  assert(plusActive.limit === PLUS_MONTHLY_AI_LIMIT && plusActive.remaining === PLUS_MONTHLY_AI_LIMIT - FREE_MONTHLY_AI_LIMIT && !plusActive.isExhausted, 'Plus quota should remain open past free limit');

  console.log('✅ All Cross-Screen Consistency Checks Passed! (Engine = PDF = Digest = Widget = Advisor + AI Quota)');
}
