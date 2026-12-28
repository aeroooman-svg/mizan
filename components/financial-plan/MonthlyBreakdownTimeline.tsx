import React, { useMemo, useRef, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FinancialPlan } from '@/lib/planStorage';
import { formatCurrency } from '@/lib/categories';
import { isJameyaPayoutTransaction } from '@/lib/jameyaStorage';
import { isSavingsGoalTx } from '@/lib/financialEngine';
import { resolveReportCategoryName } from '@/lib/financialReportAnalytics';

interface MonthlyBreakdownTimelineProps {
  plan: FinancialPlan;
  created: Date;
  monthsElapsed: number;
  totalMonths: number;
  walletTransactions: any[];
  selectedWallet: any;
  currencySymbol: string;
  currentNetSavings?: number;
  colors: any;
  styles: any;
  t: any;
  loc: (ar: string, en: string, ml?: string) => string;
  onOpenSingleMonthModal: (monthKey: string, monthNameStr: string, currentPlannedInc: number, currentPlannedExp: number) => void;
}

const CARD_WIDTH = 264;
const CARD_GAP = 12;

export const MonthlyBreakdownTimeline: React.FC<MonthlyBreakdownTimelineProps> = ({
  plan,
  created,
  monthsElapsed,
  totalMonths,
  walletTransactions,
  selectedWallet,
  currencySymbol,
  currentNetSavings,
  colors,
  styles,
  t,
  loc,
  onOpenSingleMonthModal,
}) => {
  const scrollRef = useRef<ScrollView>(null);
  const insets = useSafeAreaInsets();
  const [selectedDetailCard, setSelectedDetailCard] = useState<any | null>(null);
  const currentMonthNumber = Math.min(totalMonths, monthsElapsed + 1);
  const planProgressPct = Math.min(100, Math.max(0, Math.round((currentMonthNumber / totalMonths) * 100)));
  const maxDisplayMonths = Math.min(36, totalMonths);
  const sym = currencySymbol || selectedWallet?.currency || 'EGP';
  const clampedCurrentIndex = Math.max(0, Math.min(maxDisplayMonths - 1, monthsElapsed));

  // Auto-scroll smoothly to the current month card on load or when plan/wallet changes
  const scrollToCurrentMonth = (animated: boolean = true) => {
    if (scrollRef.current) {
      const targetX = Math.max(0, clampedCurrentIndex * (CARD_WIDTH + CARD_GAP));
      scrollRef.current.scrollTo({ x: targetX, animated });
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => scrollToCurrentMonth(false), 120);
    return () => clearTimeout(timer);
  }, [clampedCurrentIndex, selectedWallet?.id, plan.id]);

  // Pre-compute operational flow + asset movements + top categories per YYYY-MM once (O(N))
  const monthlyFlowMap = useMemo(() => {
    const map: Record<
      string,
      {
        hasTx: boolean;
        txCount: number;
        pureIncome: number;
        transfersIn: number;
        income: number;
        pureExpense: number;
        transfersOut: number;
        expense: number;
        net: number;
        roscaDeposits: number;
        roscaPayouts: number;
        loansGiven: number;
        loansCollected: number;
        atmWithdrawals: number;
        catMap: Record<string, number>;
      }
    > = {};

    for (const tx of walletTransactions) {
      const d = new Date(tx.date);
      if (isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!map[key]) {
        map[key] = {
          hasTx: true,
          txCount: 0,
          pureIncome: 0,
          transfersIn: 0,
          income: 0,
          pureExpense: 0,
          transfersOut: 0,
          expense: 0,
          net: 0,
          roscaDeposits: 0,
          roscaPayouts: 0,
          loansGiven: 0,
          loansCollected: 0,
          atmWithdrawals: 0,
          catMap: {},
        };
      }

      const bucket = map[key];
      bucket.txCount++;

      // Track non-operational asset/cash movements separately for transparency
      if (tx.isAtmWithdrawal || tx.category === 'atm_withdrawal') {
        bucket.atmWithdrawals += tx.amount;
        continue;
      }
      if (tx.type === 'expense' && tx.category === 'jameya_savings') {
        bucket.roscaDeposits += tx.amount;
        continue;
      }
      if (tx.type === 'income' && isJameyaPayoutTransaction(tx)) {
        bucket.roscaPayouts += tx.amount;
        continue;
      }
      if (tx.category === 'debt_loan') {
        if (tx.type === 'expense') bucket.loansGiven += tx.amount;
        else if (tx.type === 'income') bucket.loansCollected += tx.amount;
        continue;
      }
      if (isSavingsGoalTx(tx)) {
        continue;
      }

      if (tx.type === 'income') {
        bucket.pureIncome += tx.amount;
        bucket.income += tx.amount;
      } else if (tx.type === 'transfer' && selectedWallet && tx.toWalletId === selectedWallet.id) {
        bucket.transfersIn += tx.amount;
        bucket.income += tx.amount;
      } else if (tx.type === 'expense') {
        bucket.pureExpense += tx.amount;
        bucket.expense += tx.amount;
        bucket.catMap[tx.category] = (bucket.catMap[tx.category] || 0) + tx.amount;
      } else if (tx.type === 'transfer' && selectedWallet && tx.walletId === selectedWallet.id) {
        bucket.transfersOut += tx.amount;
        bucket.expense += tx.amount;
      }
    }

    Object.values(map).forEach((entry) => {
      entry.net = entry.income - entry.expense;
    });

    return map;
  }, [walletTransactions, selectedWallet?.id]);

  // Pre-compute all displayed month cards + anchored cumulative totals
  const monthCards = useMemo(() => {
    const anchorSavings = currentNetSavings !== undefined
      ? currentNetSavings
      : (selectedWallet?.initialBalance || 0);

    const isArLang = loc('ar', 'en') === 'ar';

    const rawMonths = Array.from({ length: maxDisplayMonths }, (_, i) => {
      const monthDate = new Date(created);
      monthDate.setMonth(created.getMonth() + i);
      const m = monthDate.getMonth();
      const y = monthDate.getFullYear();
      const monthName = t.months[m];
      const monthKey = `${y}-${String(m + 1).padStart(2, '0')}`;
      const isPast = i < monthsElapsed;
      const isCurrent = i === monthsElapsed;
      const isFuture = i > monthsElapsed;

      const customOverride = plan.customMonthlyOverrides?.[monthKey];
      const plannedInc = customOverride?.income ?? plan.monthlyIncome;
      const plannedExp = customOverride?.expense ?? plan.monthlyExpense;
      const plannedSaving = plannedInc - plannedExp;

      const flow = monthlyFlowMap[monthKey] || {
        hasTx: false,
        txCount: 0,
        pureIncome: 0,
        transfersIn: 0,
        income: 0,
        pureExpense: 0,
        transfersOut: 0,
        expense: 0,
        net: 0,
        roscaDeposits: 0,
        roscaPayouts: 0,
        loansGiven: 0,
        loansCollected: 0,
        atmWithdrawals: 0,
        catMap: {},
      };

      const topCategories = Object.entries(flow.catMap)
        .map(([catId, amount]) => ({
          id: catId,
          name: resolveReportCategoryName(catId, isArLang ? 'ar' : 'en'),
          amount,
        }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 3);

      return {
        index: i,
        monthName,
        year: y,
        monthKey,
        isPast,
        isCurrent,
        isFuture,
        customOverride,
        plannedInc,
        plannedExp,
        plannedSaving,
        actualInc: flow.income,
        actualPureInc: flow.pureIncome,
        transfersIn: flow.transfersIn,
        actualExp: flow.expense,
        actualPureExp: flow.pureExpense,
        transfersOut: flow.transfersOut,
        actualNet: flow.net,
        txCount: flow.txCount,
        roscaDeposits: flow.roscaDeposits,
        roscaPayouts: flow.roscaPayouts,
        loansGiven: flow.loansGiven,
        loansCollected: flow.loansCollected,
        atmWithdrawals: flow.atmWithdrawals,
        topCategories,
        hasActualData: flow.hasTx,
        openingBalance: anchorSavings,
        cumulativeSavings: anchorSavings,
      };
    });

    // Anchor at monthsElapsed and walk backwards for past months, forwards for future months
    for (let i = Math.min(monthsElapsed, rawMonths.length) - 1; i >= 0; i--) {
      const nextMonth = rawMonths[i + 1];
      if (nextMonth) {
        rawMonths[i].cumulativeSavings = nextMonth.cumulativeSavings - nextMonth.actualNet;
      }
    }
    for (let i = monthsElapsed + 1; i < rawMonths.length; i++) {
      const prevMonth = rawMonths[i - 1];
      if (prevMonth) {
        rawMonths[i].cumulativeSavings = prevMonth.cumulativeSavings + rawMonths[i].plannedSaving;
      }
    }

    // Derive opening balance for each month cleanly
    for (let i = 0; i < rawMonths.length; i++) {
      const c = rawMonths[i];
      const delta = c.isFuture ? c.plannedSaving : c.actualNet;
      c.openingBalance = c.cumulativeSavings - delta;
    }

    return rawMonths;
  }, [maxDisplayMonths, created, monthsElapsed, plan, monthlyFlowMap, currentNetSavings, selectedWallet?.initialBalance, t.months]);

  return (
    <View
      style={[
        styles.timelineSection,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: 1,
          padding: 16,
          borderRadius: 24,
          gap: 14,
        },
      ]}
    >
      {/* Section Header */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
          <LinearGradient
            colors={[colors.primary + '30', '#06B6D420']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              width: 36,
              height: 36,
              borderRadius: 12,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: colors.primary + '35',
            }}
          >
            <Ionicons name="calendar" size={18} color={colors.primary} />
          </LinearGradient>
          <View style={{ flex: 1 }}>
            <Text style={[styles.timelineTitle, { color: colors.text, marginBottom: 0, fontSize: 15 }]}>
              {t.monthlyBreakdown}
            </Text>
            <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 10.5, color: colors.textSecondary }}>
              {loc(
                `الشهر ${currentMonthNumber} من ${totalMonths} • اضغط على أي شهر للتعديل`,
                `Month ${currentMonthNumber} of ${totalMonths} • Tap any month to customize`,
                `മാസം ${currentMonthNumber}/${totalMonths} • മാറ്റാൻ ടാപ്പ് ചെയ്യുക`
              )}
            </Text>
          </View>
        </View>

        <View style={{ backgroundColor: '#10B98118', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, borderWidth: 1, borderColor: '#10B98138' }}>
          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: '#10B981' }}>
            🔥 {planProgressPct}%
          </Text>
        </View>
      </View>

      {/* Progress Bar + Jump-to-Current Pill */}
      <View style={{ gap: 8 }}>
        <View style={{ height: 7, backgroundColor: colors.surfaceAlt, borderRadius: 4, overflow: 'hidden', borderWidth: 1, borderColor: colors.border }}>
          <LinearGradient
            colors={['#10B981', '#06B6D4']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ width: `${Math.max(4, planProgressPct)}%`, height: '100%', borderRadius: 4 }}
          />
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Pressable
            onPress={() => {
              Haptics.selectionAsync();
              scrollToCurrentMonth(true);
            }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              backgroundColor: colors.primary + '16',
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.primary + '35',
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Ionicons name="locate-outline" size={13} color={colors.primary} />
            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10.5, color: colors.primary }}>
              {loc('الشهر الحالي', 'Current Month', 'ഈ മാസം')}
            </Text>
          </Pressable>

          <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 10, color: colors.textSecondary }}>
            {loc('اسحب لاستعراض الأشهر ➔', 'Swipe months ➔', 'സ്വൈപ്പ് ചെയ്യുക ➔')}
          </Text>
        </View>
      </View>

      {/* Horizontal Carousel (LTR container so Android RTL scrolling stays predictable) */}
      <View style={{ direction: 'ltr' } as any}>
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={CARD_WIDTH + CARD_GAP}
          snapToAlignment="start"
          decelerationRate="fast"
          contentContainerStyle={{ paddingVertical: 4, paddingRight: 8 }}
        >
          {monthCards.map((card) => {
            const {
              index: i,
              monthName,
              year: y,
              monthKey,
              isPast,
              isCurrent,
              isFuture,
              customOverride,
              plannedInc,
              plannedExp,
              plannedSaving,
              actualInc,
              actualExp,
              actualNet,
              hasActualData,
              cumulativeSavings,
            } = card;

            const incomePct = plannedInc > 0 ? Math.min(100, Math.round((actualInc / plannedInc) * 100)) : (actualInc > 0 ? 100 : 0);
            const expensePctRaw = plannedExp > 0 ? Math.round((actualExp / plannedExp) * 100) : (actualExp > 0 ? 100 : 0);
            const expenseBarPct = Math.min(100, expensePctRaw);
            const isOverBudget = plannedExp > 0 && actualExp > plannedExp;
            const isNearBudget = plannedExp > 0 && expensePctRaw >= 85 && !isOverBudget;
            const hitSavingsGoal = isPast && hasActualData && actualNet >= plannedSaving;

            const expenseColor = isOverBudget ? '#EF4444' : isNearBudget ? '#F59E0B' : '#10B981';

            return (
              <Pressable
                key={monthKey}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onOpenSingleMonthModal(monthKey, `${monthName} ${y}`, plannedInc, plannedExp);
                }}
                style={({ pressed }) => ({
                  width: CARD_WIDTH,
                  marginRight: CARD_GAP,
                  borderRadius: 22,
                  overflow: 'hidden',
                  borderWidth: isCurrent ? 1.8 : 1,
                  borderColor: isCurrent
                    ? colors.primary
                    : customOverride
                    ? colors.accent + '90'
                    : colors.border,
                  backgroundColor: isCurrent ? colors.surfaceAlt : colors.surfaceAlt + '85',
                  opacity: pressed ? 0.92 : 1,
                })}
              >
                {/* Top Subtle Gradient Accent for Current Month */}
                {isCurrent && (
                  <LinearGradient
                    colors={[colors.primary + '2A', '#06B6D414', 'transparent']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                  />
                )}

                {/* Top Accent Strip */}
                <LinearGradient
                  colors={
                    isCurrent
                      ? ['#10B981', '#06B6D4']
                      : isPast
                      ? (hitSavingsGoal ? ['#10B981', '#059669'] : ['#F59E0B', '#EF4444'])
                      : [colors.border, colors.border]
                  }
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ height: 3.5, width: '100%' }}
                />

                <View style={{ padding: 14, gap: 12, justifyContent: 'space-between', flex: 1 }}>
                  {/* 1. HEADER: Month Title + Smart Status Badge + Edit */}
                  <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: 13,
                            backgroundColor: isCurrent
                              ? colors.primary
                              : isPast
                              ? (hitSavingsGoal ? '#10B98125' : '#F59E0B25')
                              : colors.surface,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderWidth: 1,
                            borderColor: isCurrent
                              ? colors.primary
                              : isPast
                              ? (hitSavingsGoal ? '#10B98155' : '#F59E0B55')
                              : colors.border,
                          }}
                        >
                          {isCurrent ? (
                            <Ionicons name="sparkles" size={13} color="#FFF" />
                          ) : isPast ? (
                            <Ionicons
                              name={hitSavingsGoal ? 'checkmark' : 'alert'}
                              size={14}
                              color={hitSavingsGoal ? '#10B981' : '#F59E0B'}
                            />
                          ) : (
                            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10, color: colors.textSecondary }}>
                              {i + 1}
                            </Text>
                          )}
                        </View>

                        <View>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 14, color: isCurrent ? colors.primary : colors.text }}>
                            {monthName} {y}
                          </Text>
                        </View>
                      </View>

                      <View
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 10,
                          backgroundColor: colors.surface,
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderWidth: 1,
                          borderColor: colors.border,
                        }}
                      >
                        <Ionicons name="create-outline" size={14} color={colors.primary} />
                      </View>
                    </View>

                    {/* Status & Custom Pills */}
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      {isCurrent ? (
                        <View style={{ backgroundColor: colors.primary, paddingHorizontal: 9, paddingVertical: 2.5, borderRadius: 8 }}>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10, color: '#FFF' }}>
                            {loc('الشهر الحالي 🟢', 'Current 🟢', 'ഈ മാസം 🟢')}
                          </Text>
                        </View>
                      ) : isPast ? (
                        <View
                          style={{
                            backgroundColor: !hasActualData
                              ? colors.surface
                              : hitSavingsGoal
                              ? '#10B98120'
                              : '#F59E0B20',
                            paddingHorizontal: 9,
                            paddingVertical: 2.5,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: !hasActualData
                              ? colors.border
                              : hitSavingsGoal
                              ? '#10B98140'
                              : '#F59E0B40',
                          }}
                        >
                          <Text
                            style={{
                              fontFamily: 'Cairo_700Bold',
                              fontSize: 10,
                              color: !hasActualData
                                ? colors.textSecondary
                                : hitSavingsGoal
                                ? '#10B981'
                                : '#F59E0B',
                            }}
                          >
                            {!hasActualData
                              ? loc('بدون معاملات', 'No Activity', 'ഇടപാടുകളില്ല')
                              : hitSavingsGoal
                              ? loc('حققت الهدف 🎯', 'On Track 🎯', 'ലക്ഷ്യം നേടി 🎯')
                              : loc('أقل من الهدف ⚠️', 'Below Target ⚠️', 'ലക്ഷ്യത്തിന് താഴെ ⚠️')}
                          </Text>
                        </View>
                      ) : (
                        <View style={{ backgroundColor: colors.surface, paddingHorizontal: 9, paddingVertical: 2.5, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
                          <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary }}>
                            {loc(`قادم • شهر ${i + 1}`, `Upcoming • Mo ${i + 1}`, `വരാനിരിക്കുന്ന • ${i + 1}`)}
                          </Text>
                        </View>
                      )}

                      {customOverride && (
                        <View style={{ backgroundColor: colors.accent + '20', paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 8, borderWidth: 1, borderColor: colors.accent + '40' }}>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 9.5, color: colors.accent }}>
                            {loc('مخصص ✏️', 'Custom ✏️', 'മാറ്റിയത് ✏️')}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* 2. BODY: Visual Income vs Expense Breakdown */}
                  <View
                    style={{
                      backgroundColor: colors.surface,
                      borderRadius: 14,
                      padding: 11,
                      gap: 10,
                      borderWidth: 1,
                      borderColor: colors.borderLight || colors.border,
                    }}
                  >
                    {!isFuture ? (
                      <>
                        {/* Income Row + Progress Bar */}
                        <View style={{ gap: 4 }}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                              <Ionicons name="arrow-down-circle" size={13} color="#10B981" />
                              <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10.5, color: colors.textSecondary }}>
                                {loc('الدخل', 'Income', 'വരുമാനം')}
                              </Text>
                            </View>
                            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10.5, color: colors.text }} numberOfLines={1}>
                              <Text style={{ color: '#10B981' }}>{formatCurrency(actualInc)}</Text>
                              <Text style={{ color: colors.textSecondary, fontFamily: 'Cairo_400Regular' }}> / {formatCurrency(plannedInc)}</Text>
                            </Text>
                          </View>
                          <View style={{ height: 5, backgroundColor: colors.surfaceAlt, borderRadius: 3, overflow: 'hidden' }}>
                            <View style={{ width: `${incomePct}%`, height: '100%', backgroundColor: '#10B981', borderRadius: 3 }} />
                          </View>
                        </View>

                        {/* Expense Row + Progress Bar */}
                        <View style={{ gap: 4 }}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                              <Ionicons name="arrow-up-circle" size={13} color={expenseColor} />
                              <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10.5, color: colors.textSecondary }}>
                                {loc('المصروف', 'Expense', 'ചെലവ്')}
                              </Text>
                            </View>
                            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10.5, color: colors.text }} numberOfLines={1}>
                              <Text style={{ color: expenseColor }}>{formatCurrency(actualExp)}</Text>
                              <Text style={{ color: colors.textSecondary, fontFamily: 'Cairo_400Regular' }}> / {formatCurrency(plannedExp)}</Text>
                            </Text>
                          </View>
                          <View style={{ height: 5, backgroundColor: colors.surfaceAlt, borderRadius: 3, overflow: 'hidden' }}>
                            <View style={{ width: `${expenseBarPct}%`, height: '100%', backgroundColor: expenseColor, borderRadius: 3 }} />
                          </View>
                        </View>

                        {/* Monthly Net Result vs Target */}
                        <View
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            borderTopWidth: 1,
                            borderTopColor: colors.borderLight || colors.border,
                            paddingTop: 7,
                          }}
                        >
                          <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10.5, color: colors.textSecondary }}>
                            {loc('صافي الشهر', 'Month Net', 'മാസത്തെ അറ്റം')}
                          </Text>
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: actualNet >= 0 ? '#10B981' : '#EF4444' }}>
                              {actualNet >= 0 ? '+' : ''}{formatCurrency(actualNet)} {sym}
                            </Text>
                            <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 9.5, color: colors.textSecondary }}>
                              {loc('المستهدف:', 'Target:', 'ലക്ഷ്യം:')} {plannedSaving >= 0 ? '+' : ''}{formatCurrency(plannedSaving)}
                            </Text>
                          </View>
                        </View>
                      </>
                    ) : (
                      <>
                        {/* Future Month Planned Breakdown */}
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                          <View style={{ flex: 1, backgroundColor: '#10B98112', padding: 8, borderRadius: 10, borderWidth: 1, borderColor: '#10B98125' }}>
                            <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9.5, color: colors.textSecondary }}>
                              {loc('دخل مخطط', 'Plan Income', 'വരുമാനം')}
                            </Text>
                            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11.5, color: '#10B981' }} numberOfLines={1}>
                              +{formatCurrency(plannedInc)}
                            </Text>
                          </View>
                          <View style={{ flex: 1, backgroundColor: '#EF444412', padding: 8, borderRadius: 10, borderWidth: 1, borderColor: '#EF444425' }}>
                            <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9.5, color: colors.textSecondary }}>
                              {loc('مصروف مخطط', 'Plan Expense', 'ചെലവ്')}
                            </Text>
                            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11.5, color: '#EF4444' }} numberOfLines={1}>
                              -{formatCurrency(plannedExp)}
                            </Text>
                          </View>
                        </View>

                        <View
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            borderTopWidth: 1,
                            borderTopColor: colors.borderLight || colors.border,
                            paddingTop: 7,
                          }}
                        >
                          <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10.5, color: colors.textSecondary }}>
                            {loc('ادخار متوقع', 'Expected Saving', 'പ്രതീക്ഷിച്ച സമ്പാദ്യം')}
                          </Text>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: plannedSaving >= 0 ? '#10B981' : '#EF4444' }}>
                            {plannedSaving >= 0 ? '+' : ''}{formatCurrency(plannedSaving)} {sym}
                          </Text>
                        </View>
                      </>
                    )}
                  </View>

                  {/* 3. FOOTER: Interactive Cumulative Total Highlight (Tap for full breakdown) */}
                  <Pressable
                    onPress={(e: any) => {
                      e?.stopPropagation?.();
                      Haptics.selectionAsync();
                      setSelectedDetailCard(card);
                    }}
                    style={({ pressed }) => ({
                      backgroundColor: isCurrent ? colors.primary + '22' : colors.surface,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: isCurrent ? colors.primary + '50' : colors.border,
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9.5, color: colors.textSecondary }}>
                          {isFuture
                            ? loc('التراكمي المتوقع', 'Projected Total', 'പ്രതീക്ഷിച്ച ആകെ')
                            : loc('الرصيد التراكمي', 'Cumulative Total', 'ആകെ സഞ്ചിത തുക')}
                        </Text>
                        <Ionicons name="information-circle-outline" size={12} color={colors.primary} />
                      </View>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 15, color: isCurrent ? colors.primary : colors.text }}>
                        {formatCurrency(cumulativeSavings)} <Text style={{ fontSize: 11 }}>{sym}</Text>
                      </Text>
                    </View>
                    <View style={{ alignItems: 'center', gap: 2 }}>
                      <Ionicons
                        name={isCurrent ? 'trending-up' : isFuture ? 'rocket-outline' : 'wallet-outline'}
                        size={19}
                        color={isCurrent ? colors.primary : colors.textSecondary}
                      />
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 8.5, color: colors.primary }}>
                        {loc('التفاصيل', 'Details', 'വിവരങ്ങൾ')}
                      </Text>
                    </View>
                  </Pressable>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Interactive Cumulative Total Breakdown Bottom Sheet */}
      <Modal
        visible={Boolean(selectedDetailCard)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedDetailCard(null)}
      >
        <Pressable
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' }}
          onPress={() => setSelectedDetailCard(null)}
        >
          <Pressable
            style={{
              backgroundColor: colors.surface,
              borderTopLeftRadius: 26,
              borderTopRightRadius: 26,
              paddingTop: 18,
              paddingHorizontal: 20,
              paddingBottom: Math.max(insets.bottom, 20) + 16,
              maxHeight: '88%',
              borderTopWidth: 1,
              borderTopColor: colors.border,
            }}
            onPress={(e) => e.stopPropagation()}
          >
            {selectedDetailCard && (
              <ScrollView showsVerticalScrollIndicator={false} bounces={false} contentContainerStyle={{ gap: 14, paddingBottom: 8 }}>
                {/* Sheet Header */}
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: colors.primary + '18', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="calculator-outline" size={20} color={colors.primary} />
                    </View>
                    <View>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 16, color: colors.text }}>
                        {selectedDetailCard.monthName} {selectedDetailCard.year}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11, color: colors.textSecondary }}>
                        {loc('تفصيل معادلة الرصيد التراكمي للشهر', 'Cumulative Total Breakdown', 'ആകെ സഞ്ചിത തുകയുടെ വിവരങ്ങൾ')}
                      </Text>
                    </View>
                  </View>
                  <Pressable onPress={() => setSelectedDetailCard(null)} hitSlop={12}>
                    <Ionicons name="close" size={22} color={colors.textSecondary} />
                  </Pressable>
                </View>

                {/* 1. Step-by-Step Balance Bridge */}
                <View style={{ backgroundColor: colors.surfaceAlt, borderRadius: 16, padding: 14, gap: 9, borderWidth: 1, borderColor: colors.border }}>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: colors.text }}>
                    {loc('🧮 كيف تم حساب الرصيد التراكمي؟', '🧮 How Cumulative Total is Calculated', '🧮 കണക്കുകൂട്ടൽ')}
                  </Text>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary }}>
                      {loc('رصيد بداية الشهر', 'Opening Balance', 'തുടക്ക ബാലൻസ്')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: colors.text }}>
                      {formatCurrency(selectedDetailCard.openingBalance)} {sym}
                    </Text>
                  </View>

                  {!selectedDetailCard.isFuture ? (
                    <>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 12, color: '#10B981' }}>
                          {loc('+ الدخل التشغيلي', '+ Operational Income', '+ വരുമാനം')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: '#10B981' }}>
                          +{formatCurrency(selectedDetailCard.actualPureInc)} {sym}
                        </Text>
                      </View>

                      {selectedDetailCard.transfersIn > 0 && (
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 12, color: '#10B981' }}>
                            {loc('+ تحويلات واردة للمحفظة', '+ Incoming Transfers', '+ വന്ന കൈമാറ്റങ്ങൾ')}
                          </Text>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: '#10B981' }}>
                            +{formatCurrency(selectedDetailCard.transfersIn)} {sym}
                          </Text>
                        </View>
                      )}

                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 12, color: '#EF4444' }}>
                          {loc('− المصروفات التشغيلية', '− Operational Expenses', '− ചെലവുകൾ')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: '#EF4444' }}>
                          -{formatCurrency(selectedDetailCard.actualPureExp)} {sym}
                        </Text>
                      </View>

                      {selectedDetailCard.transfersOut > 0 && (
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 12, color: '#F59E0B' }}>
                            {loc('− تحويلات صادرة من المحفظة', '− Outgoing Transfers', '− പോയ കൈമാറ്റങ്ങൾ')}
                          </Text>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: '#F59E0B' }}>
                            -{formatCurrency(selectedDetailCard.transfersOut)} {sym}
                          </Text>
                        </View>
                      )}

                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 7, borderTopWidth: 1, borderTopColor: colors.border }}>
                        <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary }}>
                          {loc('= صافي حركة الشهر', '= Month Net Change', '= മാസത്തെ അറ്റം')} ({selectedDetailCard.txCount})
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: selectedDetailCard.actualNet >= 0 ? '#10B981' : '#EF4444' }}>
                          {selectedDetailCard.actualNet >= 0 ? '+' : ''}{formatCurrency(selectedDetailCard.actualNet)} {sym}
                        </Text>
                      </View>
                    </>
                  ) : (
                    <>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 12, color: '#10B981' }}>
                          {loc('+ الدخل المخطط', '+ Planned Income', '+ പ്ലാൻ വരുമാനം')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: '#10B981' }}>
                          +{formatCurrency(selectedDetailCard.plannedInc)} {sym}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 12, color: '#EF4444' }}>
                          {loc('− المصروف المخطط', '− Planned Expense', '− പ്ലാൻ ചെലവ്')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: '#EF4444' }}>
                          -{formatCurrency(selectedDetailCard.plannedExp)} {sym}
                        </Text>
                      </View>
                    </>
                  )}

                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      backgroundColor: colors.primary + '1C',
                      padding: 12,
                      borderRadius: 12,
                      marginTop: 4,
                      borderWidth: 1,
                      borderColor: colors.primary + '45',
                    }}
                  >
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.text }}>
                      {selectedDetailCard.isFuture
                        ? loc('التراكمي المتوقع بنهاية الشهر', 'Projected Ending Total', 'പ്രതീക്ഷിച്ച ആകെ')
                        : loc('الرصيد التراكمي بنهاية الشهر', 'Ending Cumulative Total', 'ആകെ സഞ്ചിത തുക')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 16, color: colors.primary }}>
                      {formatCurrency(selectedDetailCard.cumulativeSavings)} {sym}
                    </Text>
                  </View>
                </View>

                {/* 2. Non-Operational Asset Movements (ROSCA / Loans / ATM) if any */}
                {(selectedDetailCard.roscaDeposits > 0 ||
                  selectedDetailCard.roscaPayouts > 0 ||
                  selectedDetailCard.loansGiven > 0 ||
                  selectedDetailCard.loansCollected > 0 ||
                  selectedDetailCard.atmWithdrawals > 0) && (
                  <View style={{ backgroundColor: '#0D7C6612', borderRadius: 16, padding: 14, gap: 7, borderWidth: 1, borderColor: '#0D7C6635' }}>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: '#10B981' }}>
                      {loc('🤝 حركات أصول وجمعيات خلال الشهر (محايدة على صافي الثروة)', '🤝 Asset & ROSCA Movements (Net-Worth Neutral)', '🤝 ചിട്ടി & ആസ്തി നീക്കങ്ങൾ')}
                    </Text>
                    {selectedDetailCard.roscaDeposits > 0 && (
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11.5, color: colors.textSecondary }}>
                          {loc('أقساط جمعية مدفوعة', 'ROSCA Installments Paid', 'ചിട്ടി അടവ്')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: colors.text }}>
                          {formatCurrency(selectedDetailCard.roscaDeposits)} {sym}
                        </Text>
                      </View>
                    )}
                    {selectedDetailCard.roscaPayouts > 0 && (
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11.5, color: colors.textSecondary }}>
                          {loc('قبض جمعية مستلم', 'ROSCA Payout Received', 'ചിട്ടി ലഭിച്ചത്')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: '#10B981' }}>
                          {formatCurrency(selectedDetailCard.roscaPayouts)} {sym}
                        </Text>
                      </View>
                    )}
                    {selectedDetailCard.loansGiven > 0 && (
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11.5, color: colors.textSecondary }}>
                          {loc('سلفيات / ديون مدفوعة', 'Loans Given / Debts Paid', 'നൽകിയ കടം')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: colors.text }}>
                          {formatCurrency(selectedDetailCard.loansGiven)} {sym}
                        </Text>
                      </View>
                    )}
                    {selectedDetailCard.loansCollected > 0 && (
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11.5, color: colors.textSecondary }}>
                          {loc('سلفيات مستردة', 'Loans Collected', 'തിരികെ ലഭിച്ചത്')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: '#10B981' }}>
                          {formatCurrency(selectedDetailCard.loansCollected)} {sym}
                        </Text>
                      </View>
                    )}
                    {selectedDetailCard.atmWithdrawals > 0 && (
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11.5, color: colors.textSecondary }}>
                          {loc('سحوبات ATM (نقل للكاش)', 'ATM Withdrawals (to Cash)', 'ATM പിൻവലിക്കൽ')}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: colors.text }}>
                          {formatCurrency(selectedDetailCard.atmWithdrawals)} {sym}
                        </Text>
                      </View>
                    )}
                    <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 10.5, color: colors.textSecondary, marginTop: 2 }}>
                      {loc(
                        'هذه الحركات نقلت أموالاً بين المحفظة والأصول أو الكاش، فلا تُحسب كمصروف أو دخل تشغيلي ولا تغيّر صافي الثروة.',
                        'These moved funds between your wallet, ROSCA equity, or pocket cash, so they stay neutral on net worth.',
                        'ഇവ വാലറ്റും ആസ്തികളും തമ്മിലുള്ള മാറ്റങ്ങളായതിനാൽ അറ്റ സമ്പാദ്യത്തെ ബാധിക്കില്ല.'
                      )}
                    </Text>
                  </View>
                )}

                {/* 3. Top 3 Spending Categories in this Month */}
                {!selectedDetailCard.isFuture && selectedDetailCard.topCategories.length > 0 && (
                  <View style={{ backgroundColor: colors.surfaceAlt, borderRadius: 16, padding: 14, gap: 8, borderWidth: 1, borderColor: colors.border }}>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: colors.text }}>
                      {loc('🏷️ أكبر فئات الصرف في هذا الشهر', '🏷️ Top Spending Categories This Month', '🏷️ പ്രധാന ചെലവുകൾ')}
                    </Text>
                    {selectedDetailCard.topCategories.map((cat: any, idx: number) => (
                      <View key={cat.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary }}>
                          {idx + 1}. {cat.name}
                        </Text>
                        <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: '#EF4444' }}>
                          -{formatCurrency(cat.amount)} {sym}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                {/* Quick Button to Edit This Month's Target */}
                <Pressable
                  onPress={() => {
                    const c = selectedDetailCard;
                    setSelectedDetailCard(null);
                    onOpenSingleMonthModal(c.monthKey, `${c.monthName} ${c.year}`, c.plannedInc, c.plannedExp);
                  }}
                  style={({ pressed }) => ({
                    backgroundColor: colors.primary,
                    paddingVertical: 12,
                    borderRadius: 14,
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexDirection: 'row',
                    gap: 8,
                    opacity: pressed ? 0.85 : 1,
                  })}
                >
                  <Ionicons name="create-outline" size={16} color="#FFF" />
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: '#FFF' }}>
                    {loc('تعديل خطة هذا الشهر', 'Customize This Month Plan', 'ഈ മാസത്തെ പ്ലാൻ മാറ്റുക')}
                  </Text>
                </Pressable>
              </ScrollView>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
};
