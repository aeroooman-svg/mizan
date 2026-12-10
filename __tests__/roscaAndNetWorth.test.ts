/**
 * ROSCA (Jameya), Net Worth & Operational Cashflow Unit Tests
 * (__tests__/roscaAndNetWorth.test.ts)
 */

import {
  RoscaCircleLike,
  computeRoscaPotPerShare,
  computeRoscaNetBalance,
  computeRoscaPayoutPreview,
  calculateNetWorth,
  calculateOperationalCashflow,
  isRoscaPayoutTx,
  isOperationalExpenseTx,
  isOperationalIncomeTx,
} from '../lib/financialEngine';
import { Transaction } from '../lib/storage';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Test Failed: ${message}`);
  }
}

export function runRoscaAndNetWorthTests() {
  const now = new Date().toISOString();

  // -------------------------------------------------------------------------
  // Scenario 1: 8-month ROSCA, 100 KWD/share, 2 shares (200 KWD/mo), turns [5, 8]
  // Full lifecycle conservation of money test (Net Worth must stay 1,000 KWD throughout)
  // -------------------------------------------------------------------------
  let wallet = 1000;
  const circle: RoscaCircleLike = {
    singleShareAmount: 100,
    sharesCount: 2,
    monthlyAmount: 200,
    totalMonths: 8,
    paidMonthsCount: 0,
    payoutMonths: [5, 8],
    receivedPayoutMonths: [],
    isPayoutReceived: false,
  };

  assert(computeRoscaPotPerShare(circle) === 800, 'Pot per share should be 100 * 8 = 800');

  // Months 1..4 paid (4 * 200 = 800)
  for (let m = 1; m <= 4; m++) {
    wallet -= circle.monthlyAmount;
    circle.paidMonthsCount += 1;
  }
  assert(wallet === 200, 'Wallet after 4 months should be 200');
  let nw = calculateNetWorth({ walletBalance: wallet, roscaCircles: [circle] });
  assert(nw.roscaNetBalance === 800, 'ROSCA net balance after 4 months should be +800');
  assert(nw.totalNetWorth === 1000, 'Net worth after 4 months must stay 1000');

  // Month 5: Net payout (deduct full monthly installment of 200 -> receive 600, mark month 5 paid)
  const previewM5 = computeRoscaPayoutPreview(circle, true);
  assert(previewM5.fullPot === 800, 'Month 5 full pot should be 800');
  assert(previewM5.deduction === 200, 'Month 5 deduction for 2 shares must be 200 (not 100)');
  assert(previewM5.netPayout === 600, 'Month 5 net payout must be 600');
  assert(previewM5.willMarkMonthPaid === true, 'Month 5 net payout must mark month paid');
  assert(previewM5.nextPaidMonthsCount === 5, 'paidMonthsCount should increment from 4 to 5');

  wallet += previewM5.netPayout;
  circle.paidMonthsCount = previewM5.nextPaidMonthsCount;
  circle.receivedPayoutMonths = [5];

  nw = calculateNetWorth({ walletBalance: wallet, roscaCircles: [circle] });
  assert(wallet === 800, 'Wallet after Month 5 net payout should be 800');
  assert(nw.roscaNetBalance === 200, 'ROSCA net balance after Month 5 should be +200 (1000 paid - 800 received)');
  assert(nw.totalNetWorth === 1000, 'Net worth after Month 5 net payout must stay 1000 (no double-counting!)');

  // Months 6 & 7 paid
  wallet -= 400;
  circle.paidMonthsCount = 7;
  nw = calculateNetWorth({ walletBalance: wallet, roscaCircles: [circle] });
  assert(nw.roscaNetBalance === 600, 'ROSCA net balance after Month 7 should be +600');
  assert(nw.totalNetWorth === 1000, 'Net worth after Month 7 must stay 1000');

  // Month 8: Final net payout (600 cash + month 8 marked paid)
  const previewM8 = computeRoscaPayoutPreview(circle, true);
  assert(previewM8.netPayout === 600, 'Month 8 net payout must be 600');
  assert(previewM8.nextPaidMonthsCount === 8, 'paidMonthsCount should reach 8');

  wallet += previewM8.netPayout;
  circle.paidMonthsCount = previewM8.nextPaidMonthsCount;
  circle.receivedPayoutMonths = [5, 8];
  circle.isPayoutReceived = true;

  nw = calculateNetWorth({ walletBalance: wallet, roscaCircles: [circle] });
  assert(wallet === 1000, 'Wallet at end of circle should return to 1000');
  assert(nw.roscaNetBalance === 0, 'ROSCA net balance at end of circle must be 0');
  assert(nw.totalNetWorth === 1000, 'Net worth at end of circle must remain 1000');

  // -------------------------------------------------------------------------
  // Scenario 2: Gross Payout (+800) + Separate Pay Month 5 (-200) == Net Payout (+600)
  // -------------------------------------------------------------------------
  const grossCircle: RoscaCircleLike = {
    singleShareAmount: 100,
    sharesCount: 2,
    monthlyAmount: 200,
    totalMonths: 8,
    paidMonthsCount: 4,
    payoutMonths: [5, 8],
    receivedPayoutMonths: [],
  };
  let grossWallet = 200;
  const grossPreview = computeRoscaPayoutPreview(grossCircle, false);
  assert(grossPreview.netPayout === 800 && !grossPreview.willMarkMonthPaid, 'Gross payout should be 800 without marking paid');
  grossWallet += grossPreview.netPayout; // 1000
  grossCircle.receivedPayoutMonths = [5];
  // Then pay Month 5 separately
  grossWallet -= 200; // 800
  grossCircle.paidMonthsCount = 5;
  const grossNw = calculateNetWorth({ walletBalance: grossWallet, roscaCircles: [grossCircle] });
  assert(grossWallet === 800 && grossNw.roscaNetBalance === 200 && grossNw.totalNetWorth === 1000, 'Gross + Pay must equal Net Payout');

  // -------------------------------------------------------------------------
  // Scenario 3: Early Payout (Month 1) creates negative ROSCA obligation (-700)
  // -------------------------------------------------------------------------
  const earlyCircle: RoscaCircleLike = {
    singleShareAmount: 100,
    sharesCount: 1,
    monthlyAmount: 100,
    totalMonths: 8,
    paidMonthsCount: 0,
    payoutMonths: [1],
    receivedPayoutMonths: [],
  };
  const earlyPreview = computeRoscaPayoutPreview(earlyCircle, true);
  assert(earlyPreview.netPayout === 700, 'Early Month 1 net payout should be 700');
  const earlyWallet = 1000 + earlyPreview.netPayout; // 1700
  earlyCircle.paidMonthsCount = earlyPreview.nextPaidMonthsCount; // 1
  earlyCircle.receivedPayoutMonths = [1];
  const earlyNw = calculateNetWorth({ walletBalance: earlyWallet, roscaCircles: [earlyCircle] });
  assert(earlyNw.roscaNetBalance === -700, 'Early payout must show -700 obligation');
  assert(earlyNw.totalNetWorth === 1000, 'Early payout must NOT inflate net worth');

  // -------------------------------------------------------------------------
  // Scenario 4: Guard when all months are already paid
  // -------------------------------------------------------------------------
  const fullyPaidCircle: RoscaCircleLike = {
    singleShareAmount: 100,
    sharesCount: 1,
    monthlyAmount: 100,
    totalMonths: 8,
    paidMonthsCount: 8,
    payoutMonths: [8],
    receivedPayoutMonths: [],
  };
  const fullyPaidPreview = computeRoscaPayoutPreview(fullyPaidCircle, true);
  assert(fullyPaidPreview.deduction === 0 && fullyPaidPreview.netPayout === 800, 'Fully paid circle must not deduct again');
  assert(fullyPaidPreview.nextPaidMonthsCount === 8, 'paidMonthsCount must not exceed totalMonths');

  // -------------------------------------------------------------------------
  // Scenario 5: Operational Cashflow excludes ROSCA deposits, ROSCA payouts, loans & ATM
  // -------------------------------------------------------------------------
  const txs: Transaction[] = [
    { id: 'tx_salary', type: 'income', amount: 500, category: 'salary', description: 'Salary', date: now, createdAt: now, walletId: 'w1' },
    { id: 'jam_payout_tx_1', type: 'income', amount: 600, category: 'other_income', description: 'قبض جمعية: جمعية (دور الشهر الـ 5)', date: now, createdAt: now, walletId: 'w1' },
    { id: 'tx_food', type: 'expense', amount: 120, category: 'food', description: 'Groceries', date: now, createdAt: now, walletId: 'w1' },
    { id: 'jam_tx_1', type: 'expense', amount: 200, category: 'jameya_savings', description: 'ادخار قسط جمعية', date: now, createdAt: now, walletId: 'w1' },
    { id: 'tx_atm', type: 'expense', amount: 50, category: 'atm_withdrawal', description: 'ATM', date: now, createdAt: now, walletId: 'w1', isAtmWithdrawal: true },
    { id: 'tx_loan', type: 'income', amount: 100, category: 'debt_loan', description: 'Borrowed', date: now, createdAt: now, walletId: 'w1' },
  ];

  assert(isRoscaPayoutTx(txs[1]) === true, 'jam_payout_tx_ must be detected as ROSCA payout');
  assert(isOperationalIncomeTx(txs[1]) === false, 'ROSCA payout must not count as operational income');
  assert(isOperationalExpenseTx(txs[3]) === false, 'jameya_savings must not count as operational expense');
  assert(isOperationalExpenseTx(txs[4]) === false, 'ATM withdrawal must not count as operational expense');

  const flow = calculateOperationalCashflow(txs, 'w1');
  assert(flow.income === 500, `Operational income should be 500, got ${flow.income}`);
  assert(flow.expense === 120, `Operational expense should be 120, got ${flow.expense}`);
  assert(flow.net === 380, `Operational net should be 380, got ${flow.net}`);

  // -------------------------------------------------------------------------
  // Scenario 6: Combined Net Worth with Goals, Debts, Loans & ROSCA
  // -------------------------------------------------------------------------
  const fullNw = calculateNetWorth({
    walletBalance: 500,
    goalsSaved: 300,
    roscaCircles: [grossCircle], // +200
    debtsOwedByMe: 150,
    loansOwedToMe: 50,
  });
  assert(fullNw.totalNetWorth === 900, `Combined net worth should be 900, got ${fullNw.totalNetWorth}`);

  console.log('✅ All ROSCA, Net Worth & Operational Cashflow Unit Tests Passed Successfully!');
}
