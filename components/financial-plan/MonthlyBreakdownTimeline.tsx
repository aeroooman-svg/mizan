import React, { useMemo, useRef, useEffect } from 'react';
import { View, Text, ScrollView, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { FinancialPlan } from '@/lib/planStorage';
import { formatCurrency } from '@/lib/categories';
import { isJameyaPayoutTransaction } from '@/lib/jameyaStorage';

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

  // Pre-compute operational flow per YYYY-MM once (O(N)) for fast rendering
  const monthlyFlowMap = useMemo(() => {
    const map: Record<string, { hasTx: boolean; income: number; expense: number; net: number }> = {};

    for (const tx of walletTransactions) {
      const d = new Date(tx.date);
      if (isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!map[key]) {
        map[key] = { hasTx: true, income: 0, expense: 0, net: 0 };
      }

      const isOpIncome =
        (tx.type === 'income' && tx.category !== 'debt_loan' && !isJameyaPayoutTransaction(tx)) ||
        (tx.type === 'transfer' && selectedWallet && tx.toWalletId === selectedWallet.id && !tx.isAtmWithdrawal && tx.category !== 'atm_withdrawal');

      const isOpExpense =
        (tx.type === 'expense' && tx.category !== 'jameya_savings' && tx.category !== 'debt_loan' && !tx.isAtmWithdrawal && tx.category !== 'atm_withdrawal') ||
        (tx.type === 'transfer' && selectedWallet && tx.walletId === selectedWallet.id && !tx.isAtmWithdrawal && tx.category !== 'atm_withdrawal');

      if (isOpIncome) map[key].income += tx.amount;
      if (isOpExpense) map[key].expense += tx.amount;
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

      const flow = monthlyFlowMap[monthKey] || { hasTx: false, income: 0, expense: 0, net: 0 };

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
        actualExp: flow.expense,
        actualNet: flow.net,
        hasActualData: flow.hasTx,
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

                  {/* 3. FOOTER: Cumulative Total Highlight */}
                  <View
                    style={{
                      backgroundColor: isCurrent ? colors.primary + '22' : colors.surface,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: isCurrent ? colors.primary + '50' : colors.border,
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <View>
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9.5, color: colors.textSecondary }}>
                        {isFuture
                          ? loc('التراكمي المتوقع', 'Projected Total', 'പ്രതീക്ഷിച്ച ആകെ')
                          : loc('الرصيد التراكمي', 'Cumulative Total', 'ആകെ സഞ്ചിത തുക')}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 15, color: isCurrent ? colors.primary : colors.text }}>
                        {formatCurrency(cumulativeSavings)} <Text style={{ fontSize: 11 }}>{sym}</Text>
                      </Text>
                    </View>
                    <Ionicons
                      name={isCurrent ? 'trending-up' : isFuture ? 'rocket-outline' : 'wallet-outline'}
                      size={20}
                      color={isCurrent ? colors.primary : colors.textSecondary}
                    />
                  </View>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
};
