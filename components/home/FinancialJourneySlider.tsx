import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  useWindowDimensions,
  Platform,
} from 'react-native';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Stop } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import Colors from '@/constants/colors';
import { FinancialPlan } from '@/lib/planStorage';
import { SavingsGoal } from '@/lib/goalStorage';
import { Debt } from '@/lib/debtStorage';
import { Transaction } from '@/lib/storage';
import { formatCurrency, getCategoryById } from '@/lib/categories';
import { getCategoryName } from '@/lib/i18n';
import { getRecurringTransactions, RecurringTransaction } from '@/lib/recurringStorage';
import { getJameyas, Jameya, getJameyaTotalNetBalance } from '@/lib/jameyaStorage';
import { isOperationalExpenseTx } from '@/lib/financialEngine';
import { MaterialCommunityIcons } from '@expo/vector-icons';

interface FinancialJourneySliderProps {
  plan: FinancialPlan | null;
  goals: SavingsGoal[];
  debts: Debt[];
  budgets: Record<string, number>;
  walletTransactions: Transaction[];
  selectedWalletId: string | undefined;
  totalConsolidatedBalance?: number;
  totalIncomeVal?: number;
  totalExpenseVal?: number;
  healthScore?: number;
  currencySymbol: string;
  language: 'ar' | 'en' | 'ml' | 'hi';
  colors: any;
  onOpenConverterModal: () => void;
  onOpenMonthlyReport?: () => void;
}

export default function FinancialJourneySlider({
  plan,
  goals,
  debts,
  budgets,
  walletTransactions,
  selectedWalletId,
  totalConsolidatedBalance = 0,
  totalIncomeVal = 0,
  totalExpenseVal = 0,
  healthScore = 100,
  currencySymbol,
  language,
  colors,
  onOpenConverterModal,
  onOpenMonthlyReport,
}: FinancialJourneySliderProps) {
  const loc = (ar: string, en: string, ml?: string) => {
    if (language === 'ml' || language === 'hi') return ml || en;
    if (language === 'ar') return ar;
    return en;
  };

  const { width: windowWidth } = useWindowDimensions();
  const effectiveWidth = Math.min(windowWidth, 480);
  const cardGap = 16;
  const cardWidth = Math.max(280, effectiveWidth - 32);
  const styles = useMemo(() => getStyles(colors, cardWidth), [colors, cardWidth]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [pulseTab, setPulseTab] = useState<'weekly' | 'monthly'>('weekly');
  const [recurringItems, setRecurringItems] = useState<RecurringTransaction[]>([]);
  const [showAllRecurring, setShowAllRecurring] = useState(false);
  const [isDetailsExpanded, setIsDetailsExpanded] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const isAr = language === 'ar';

  const [jameyaItems, setJameyaItems] = useState<Jameya[]>([]);

  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      getRecurringTransactions().then((items) => {
        if (isMounted) {
          if (selectedWalletId) {
            setRecurringItems(items.filter(i => i.walletId === selectedWalletId || i.toWalletId === selectedWalletId));
          } else {
            setRecurringItems(items);
          }
        }
      });
      getJameyas().then((list) => {
        if (isMounted) {
          if (selectedWalletId) {
            setJameyaItems(list.filter(j => j.walletId === selectedWalletId));
          } else {
            setJameyaItems(list);
          }
        }
      });
      return () => { isMounted = false; };
    }, [selectedWalletId, walletTransactions])
  );

  const pulseStats = useMemo(() => {
    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth();
    const curDay = now.getDate();
    const daysInCurMonth = new Date(curYear, curMonth + 1, 0).getDate();

    const msInDay = 24 * 60 * 60 * 1000;
    const sevenDaysAgo = new Date(now.getTime() - 7 * msInDay);

    const prevMonthDate = new Date(curYear, curMonth - 1, 1);
    const prevYear = prevMonthDate.getFullYear();
    const prevMonth = prevMonthDate.getMonth();

    let thisWeekSpent = 0;
    const weeklyCatMap: Record<string, number> = {};
    let biggestTx: Transaction | null = null;

    let curMonthTotal = 0;
    let prevMonthToDateTotal = 0;

    walletTransactions.forEach(tx => {
      if (!isOperationalExpenseTx(tx)) return;

      const d = new Date(tx.date);
      const txYear = d.getFullYear();
      const txMonth = d.getMonth();
      const txDay = d.getDate();

      // Weekly
      if (d >= sevenDaysAgo && d <= now) {
        thisWeekSpent += tx.amount;
        weeklyCatMap[tx.category] = (weeklyCatMap[tx.category] || 0) + tx.amount;

        if (!biggestTx || tx.amount > biggestTx.amount) {
          biggestTx = tx;
        }
      }

      // Monthly
      if (txYear === curYear && txMonth === curMonth) {
        curMonthTotal += tx.amount;
      } else if (txYear === prevYear && txMonth === prevMonth) {
        if (txDay <= curDay) {
          prevMonthToDateTotal += tx.amount;
        }
      }
    });

    let topCatId: string | null = null;
    let topCatAmount = 0;
    Object.entries(weeklyCatMap).forEach(([catId, amount]) => {
      if (amount > topCatAmount) {
        topCatAmount = amount;
        topCatId = catId;
      }
    });

    const dailyAverage = curDay > 0 ? curMonthTotal / curDay : 0;
    const projectedTotal = dailyAverage * daysInCurMonth;

    return {
      thisWeekSpent,
      topCatId,
      topCatAmount,
      biggestTx: biggestTx as Transaction | null,
      curMonthTotal,
      prevMonthToDateTotal,
      dailyAverage,
      projectedTotal,
    };
  }, [walletTransactions]);

  const pulseTopCategoryObj = pulseStats.topCatId ? getCategoryById(pulseStats.topCatId) : null;

  const totalJameyaSavings = useMemo(() => {
    return getJameyaTotalNetBalance(jameyaItems);
  }, [jameyaItems]);

  const totalSavedInGoals = goals.reduce((s, g) => s + (g.savedAmount || 0), 0);
  const totalOwed = debts
    .filter((d) => d.type === 'debt_to_others' && d.status !== 'paid')
    .reduce((s, d) => s + (d.amount - (d.paidAmount || 0)), 0);
  const totalCollect = debts
    .filter((d) => d.type === 'debt_to_me' && d.status !== 'paid')
    .reduce((s, d) => s + (d.amount - (d.paidAmount || 0)), 0);

  const totalNetSavings = totalConsolidatedBalance + totalSavedInGoals + totalJameyaSavings - totalOwed + totalCollect;

  const totalGoalSaved = goals.reduce((s, g) => s + (g.savedAmount || 0), 0);
  const totalGoalTarget = goals.reduce((s, g) => s + g.targetAmount, 0);
  const goalProgress = totalGoalTarget > 0 ? Math.min(100, Math.round((totalGoalSaved / totalGoalTarget) * 100)) : 0;

  const scrollToIndex = (index: number) => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ x: index * (cardWidth + cardGap), animated: true });
      setActiveIndex(index);
    }
  };

  return (
    <View style={styles.container}>
      {/* Slider Header with Title and Arrows */}
      <View style={styles.sliderHeader}>
        <View style={styles.titleRow}>
          <Ionicons name="sparkles" size={18} color="#F59E0B" />
          <Text style={styles.sliderTitle}>
            {loc('رؤيتك المالية والادخار 🎯', 'Financial & Savings Outlook 🎯', 'സാമ്പത്തിക & സമ്പാദ്യ വീക്ഷണം 🎯')}
          </Text>
        </View>

        <View style={[styles.arrowControls, { direction: 'ltr', flexDirection: 'row' } as any]}>
          {/* Left Button (<) */}
          <Pressable
            onPress={() => {
              Haptics.selectionAsync();
              scrollToIndex(activeIndex === 0 ? 2 : activeIndex - 1);
            }}
            style={({ pressed }) => [
              styles.arrowBtn,
              pressed && { opacity: 0.7 },
            ]}
          >
            <Ionicons
              name="chevron-back"
              size={18}
              color={colors.text}
            />
          </Pressable>

          {/* Right Button (>) */}
          <Pressable
            onPress={() => {
              Haptics.selectionAsync();
              scrollToIndex(activeIndex === 2 ? 0 : activeIndex + 1);
            }}
            style={({ pressed }) => [
              styles.arrowBtn,
              pressed && { opacity: 0.7 },
            ]}
          >
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.text}
            />
          </Pressable>
        </View>
      </View>

      {/* Horizontal Scroll Cards */}
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={cardWidth + cardGap}
        decelerationRate="fast"
        contentContainerStyle={styles.scrollContainer}
        onMomentumScrollEnd={(e) => {
          const offsetX = e.nativeEvent.contentOffset.x;
          const idx = Math.round(offsetX / (cardWidth + cardGap));
          if (idx !== activeIndex && idx >= 0 && idx <= 2) {
            setActiveIndex(idx);
          }
        }}
      >
        {/* CARD 1: النبض المالي ومعدل الصرف */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="flash" size={17} color="#10B981" />
              <Text style={styles.cardTitle}>
                {loc('النبض المالي ومعدل الصرف', 'Financial Pulse & Pace', 'സാമ്പത്തിക പൾസും ചെലവ് വേഗതയും')}
              </Text>
            </View>

            {/* Tab switch */}
            <View style={{ flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderRadius: 10, padding: 2, gap: 2 }}>
              <Pressable
                onPress={() => {
                  try { Haptics.selectionAsync(); } catch {}
                  setPulseTab('weekly');
                }}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 8,
                  backgroundColor: pulseTab === 'weekly' ? colors.primary : 'transparent',
                }}
              >
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10, color: pulseTab === 'weekly' ? '#FFF' : colors.textSecondary }}>
                  {loc('7 أيام', '7 Days', '7 ദിവസങ്ങൾ')}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  try { Haptics.selectionAsync(); } catch {}
                  setPulseTab('monthly');
                }}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 8,
                  backgroundColor: pulseTab === 'monthly' ? colors.primary : 'transparent',
                }}
              >
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10, color: pulseTab === 'monthly' ? '#FFF' : colors.textSecondary }}>
                  {loc('الشهري', 'Monthly', 'പ്രതിമാസം')}
                </Text>
              </Pressable>
            </View>
          </View>

          {pulseTab === 'weekly' ? (
            <View style={{ flex: 1, justifyContent: 'space-between' }}>
              <View style={{ gap: 8 }}>
                {/* 7 Days Spending Box */}
                <View style={{ backgroundColor: colors.surfaceAlt, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View>
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary }}>
                      {loc('منصرف الـ 7 أيام الماضية:', 'Past 7 Days Spending:', 'കഴിഞ്ഞ 7 ദിവസങ്ങളിലെ ചെലവ്:')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 18, color: colors.expense, marginTop: 1 }}>
                      {formatCurrency(pulseStats.thisWeekSpent, language)} <Text style={{ fontSize: 11 }}>{currencySymbol}</Text>
                    </Text>
                  </View>

                  {pulseStats.biggestTx && (
                    <View style={{ alignItems: 'flex-end', backgroundColor: '#EF444412', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 }}>
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9, color: colors.textSecondary }}>
                        {loc('أكبر عملية', 'Largest', 'ഏറ്റവും വലുത്')}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: colors.expense }}>
                        {formatCurrency(pulseStats.biggestTx.amount, language)} {currencySymbol}
                      </Text>
                    </View>
                  )}
                </View>

                {/* Top Category Chip */}
                {pulseStats.topCatId && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surfaceAlt, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border }}>
                    <MaterialIcons
                      name={(pulseTopCategoryObj?.icon as any) || 'local-grocery-store'}
                      size={16}
                      color={pulseTopCategoryObj?.color || colors.primary}
                    />
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 11, color: colors.textSecondary, flex: 1 }}>
                      {loc('أعلى فئة صرف:', 'Top Category:', 'കൂടുതൽ ചെലവായ വിഭാഗം:')}{' '}
                      <Text style={{ fontFamily: 'Cairo_700Bold', color: colors.text }}>
                        {getCategoryName(pulseStats.topCatId, language)}
                      </Text>
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: colors.text }}>
                      {formatCurrency(pulseStats.topCatAmount, language)} {currencySymbol}
                    </Text>
                  </View>
                )}
              </View>

              {/* Monthly Digest Button */}
              {onOpenMonthlyReport && (
                <Pressable
                  onPress={() => {
                    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                    onOpenMonthlyReport();
                  }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: '#10B981',
                    borderRadius: 10,
                    paddingVertical: 8,
                    paddingHorizontal: 12,
                    marginTop: 6,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="sparkles" size={13} color="#FFF" />
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: '#FFF' }}>
                      {loc('عرض التقرير الشهري الشامل', 'View Monthly Digest', 'പ്രതിമാസ റിപ്പോർട്ട് കാണുക')}
                    </Text>
                  </View>
                  <Ionicons name={language === 'ar' ? 'chevron-back' : 'chevron-forward'} size={14} color="#FFF" />
                </Pressable>
              )}
            </View>
          ) : (
            <View style={{ flex: 1, justifyContent: 'space-between' }}>
              <View style={{ gap: 8 }}>
                {/* Daily Pace & Projected Grid */}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: 'center' }}>
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9.5, color: colors.textSecondary }}>
                      {loc('معدل الصرف اليومي', 'Daily Pace', 'പ്രതിദിന ചെലവ് നിരക്ക്')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.text, marginTop: 2 }}>
                      {formatCurrency(pulseStats.dailyAverage, language)} <Text style={{ fontSize: 9 }}>{currencySymbol}{loc('/يوم', '/day', '/ദിവസം')}</Text>
                    </Text>
                  </View>

                  <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: 'center' }}>
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9.5, color: colors.textSecondary }}>
                      {loc('التوقع لنهاية الشهر', 'Projected End', 'മാസാന്ത്യ പ്രവചനം')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.text, marginTop: 2 }}>
                      {formatCurrency(pulseStats.projectedTotal, language)} <Text style={{ fontSize: 9 }}>{currencySymbol}</Text>
                    </Text>
                  </View>
                </View>

                {/* MoM Comparison info */}
                <View style={{ backgroundColor: colors.surfaceAlt, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary }}>
                    {loc('نفس الفترة الشهر الماضي:', 'Same Period Last Month:', 'കഴിഞ്ഞ മാസത്തെ ഇതേ കാലയളവ്:')}
                  </Text>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: colors.textSecondary }}>
                    {formatCurrency(pulseStats.prevMonthToDateTotal, language)} {currencySymbol}
                  </Text>
                </View>
              </View>

              {/* Monthly Digest Button */}
              {onOpenMonthlyReport && (
                <Pressable
                  onPress={() => {
                    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                    onOpenMonthlyReport();
                  }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: '#10B981',
                    borderRadius: 10,
                    paddingVertical: 8,
                    paddingHorizontal: 12,
                    marginTop: 6,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="sparkles" size={13} color="#FFF" />
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: '#FFF' }}>
                      {loc('عرض التقرير الشهري الشامل', 'View Monthly Digest', 'പ്രതിമാസ റിപ്പോർട്ട് കാണുക')}
                    </Text>
                  </View>
                  <Ionicons name={language === 'ar' ? 'chevron-back' : 'chevron-forward'} size={14} color="#FFF" />
                </Pressable>
              )}
            </View>
          )}
        </View>

        {/* CARD 2: الصورة الكاملة للوضع المالي */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>
              {loc('الصورة الكاملة للوضع المالي', 'Full Financial Picture', 'സാമ്പത്തിക നിലയുടെ പൂർണ്ണ രൂപം')}
            </Text>
            <Pressable onPress={() => router.push('/(tabs)/stats')}>
              <Text style={styles.cardAction}>{loc('التحليلات', 'Analytics', 'വിശകലനങ്ങൾ')}</Text>
            </Pressable>
          </View>

          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            <View style={{ backgroundColor: colors.primary + '12', padding: 8, borderRadius: 12, borderWidth: 1, borderColor: colors.primary + '25', alignItems: 'center' }}>
              <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary, marginBottom: 1 }}>
                {loc('إجمالي الرصيد الشامل للمحافظ', 'Total Consolidated Balance', 'മൊത്തം സംയോജിത ബാലൻസ്')}
              </Text>
              <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 20, color: totalConsolidatedBalance >= 0 ? colors.income : colors.expense }}>
                {totalConsolidatedBalance >= 0 ? '' : '-'}
                {formatCurrency(Math.abs(totalConsolidatedBalance), language)} {currencySymbol}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surfaceAlt + '60', padding: 8, borderRadius: 12 }}>
              <View style={{ alignItems: 'center', flex: 1 }}>
                <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary }}>{loc('الدخل', 'Income', 'വരുമാനം')}</Text>
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: '#10B981', marginTop: 1 }}>
                  +{formatCurrency(totalIncomeVal, language)}
                </Text>
              </View>

              <View style={{ width: 1, height: 20, backgroundColor: colors.border }} />

              <View style={{ alignItems: 'center', flex: 1 }}>
                <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary }}>{loc('المصروف', 'Expense', 'ചെലവ്')}</Text>
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: '#EF4444', marginTop: 1 }}>
                  -{formatCurrency(totalExpenseVal, language)}
                </Text>
              </View>

              <View style={{ width: 1, height: 20, backgroundColor: colors.border }} />

              <View style={{ alignItems: 'center', flex: 1 }}>
                <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary }}>{loc('الصحة', 'Health', 'ആരോഗ്യം')}</Text>
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: '#F59E0B', marginTop: 1 }}>
                  {healthScore}%
                </Text>
              </View>
            </View>

            {/* Expandable Dropdown Toggle Button */}
            <Pressable
              onPress={() => {
                try { Haptics.selectionAsync(); } catch {}
                setIsDetailsExpanded(!isDetailsExpanded);
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                paddingVertical: 6,
                paddingHorizontal: 8,
                backgroundColor: colors.primary + '15',
                borderRadius: 10,
                borderWidth: 1,
                borderColor: colors.primary + '30',
              }}
            >
              <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: colors.primary }}>
                {isDetailsExpanded
                  ? loc('إخفاء التفاصيل 🔼', 'Hide Details 🔼', 'വിശദാംശങ്ങൾ മറയ്ക്കുക 🔼')
                  : loc('عرض باقي تفاصيل الوضع المالي 🔽', 'Show Full Breakdown 🔽', 'പൂർണ്ണ വിവരങ്ങൾ കാണുക 🔽')}
              </Text>
            </Pressable>

            {/* Detailed Breakdown List (When Expanded) */}
            {isDetailsExpanded && (
              <View style={{ gap: 6, backgroundColor: colors.surfaceAlt + '40', padding: 8, borderRadius: 12, borderWidth: 1, borderColor: colors.border }}>
                {/* Savings Goals */}
                <Pressable onPress={() => router.push('/savings-goals')} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="gift-outline" size={13} color="#10B981" />
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 11, color: colors.textSecondary }}>
                      {loc(`الحصالات الادخارية (${goals.length}):`, `Savings Jars (${goals.length}):`, `സമ്പാദ്യ ലക്ഷ്യങ്ങൾ (${goals.length}):`)}
                    </Text>
                  </View>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: '#10B981' }}>
                    +{formatCurrency(totalSavedInGoals, language)} {currencySymbol}
                  </Text>
                </Pressable>

                {/* ROSCA Jameya Savings / Obligation */}
                <Pressable onPress={() => router.push('/jameya' as any)} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <MaterialCommunityIcons
                      name="piggy-bank"
                      size={13}
                      color={totalJameyaSavings < 0 ? '#EF4444' : totalJameyaSavings > 0 ? '#0D7C66' : colors.textSecondary}
                    />
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 11, color: totalJameyaSavings < 0 ? '#EF4444' : colors.textSecondary }}>
                      {totalJameyaSavings < 0
                        ? loc(`التزامات الجمعيات (${jameyaItems.length}):`, `ROSCA Obligations (${jameyaItems.length}):`, `ചിട്ടി ബാധ്യതകൾ (${jameyaItems.length}):`)
                        : loc(`صافي مدخرات الجمعيات (${jameyaItems.length}):`, `ROSCA Net Savings (${jameyaItems.length}):`, `ചിട്ടി സമ്പാദ്യം (${jameyaItems.length}):`)}
                    </Text>
                  </View>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: totalJameyaSavings < 0 ? '#EF4444' : totalJameyaSavings > 0 ? '#0D7C66' : colors.textSecondary }}>
                    {totalJameyaSavings > 0 ? '+' : totalJameyaSavings < 0 ? '-' : ''}{formatCurrency(Math.abs(totalJameyaSavings), language)} {currencySymbol}
                  </Text>
                </Pressable>

                {/* Debts I Owe */}
                <Pressable onPress={() => router.push('/debts')} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="receipt-outline" size={13} color={totalOwed > 0 ? '#EF4444' : colors.textSecondary} />
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 11, color: totalOwed > 0 ? '#EF4444' : colors.textSecondary }}>
                      {loc('ديون مستحقة عليّ:', 'Debts I Owe:', 'ഞാൻ നൽകാനുള്ള കടങ്ങൾ:')}
                    </Text>
                  </View>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: totalOwed > 0 ? '#EF4444' : colors.textSecondary }}>
                    {totalOwed > 0 ? '-' : ''}{formatCurrency(totalOwed, language)} {currencySymbol}
                  </Text>
                </Pressable>

                {/* Loans Owed to Me */}
                <Pressable onPress={() => router.push('/debts')} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="cash-outline" size={13} color={totalCollect > 0 ? '#10B981' : colors.textSecondary} />
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 11, color: totalCollect > 0 ? '#10B981' : colors.textSecondary }}>
                      {loc('أموال لي بالخارج:', 'Loans Owed to Me:', 'എനിക്ക് ലഭിക്കാനുള്ളത്:')}
                    </Text>
                  </View>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: totalCollect > 0 ? '#10B981' : colors.textSecondary }}>
                    {totalCollect > 0 ? '+' : ''}{formatCurrency(totalCollect, language)} {currencySymbol}
                  </Text>
                </Pressable>

                <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 1 }} />

                {/* Total Net Savings */}
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: colors.text }}>
                    {loc('الصافي الادخاري الكلي الحقيقي:', 'Total Net Savings:', 'യഥാർത്ഥ ആകെ സമ്പാദ്യം:')}
                  </Text>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: totalNetSavings >= 0 ? colors.income : colors.expense }}>
                    {formatCurrency(totalNetSavings, language)} {currencySymbol}
                  </Text>
                </View>
              </View>
            )}
          </ScrollView>
        </View>

        {/* CARD 3: الأهداف المالية وحصالة الادخار المبتكرة — Premium Vault Redesign */}
        <LinearGradient
          colors={[colors.surface, colors.surface]}
          style={[
            styles.card,
            {
              borderColor: goals.length > 0 ? '#F59E0B45' : colors.border,
              padding: 0,
              overflow: 'hidden',
            },
          ]}
        >
          <LinearGradient
            colors={['rgba(245, 158, 11, 0.14)', 'rgba(16, 185, 129, 0.06)', 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ flex: 1, padding: 16, justifyContent: 'space-between', gap: 12 }}
          >
            {/* Header */}
            <View style={[styles.cardHeader, { marginBottom: 0 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={styles.vaultIconBadge}>
                  <Ionicons name="trophy" size={16} color="#F59E0B" />
                </View>
                <View>
                  <Text style={styles.cardTitle}>
                    {loc('أهداف الادخار والحصالات', 'Savings Goals & Jars', 'സമ്പാദ്യ ലക്ഷ്യങ്ങളും ഹുണ്ടികകളും')}
                  </Text>
                  {goals.length > 0 && (
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary, marginTop: -2 }}>
                      {loc(
                        `${goals.length} ${goals.length === 1 ? 'حصالة نشطة' : 'حصالات نشطة'} • خزنة ذكية`,
                        `${goals.length} Active ${goals.length === 1 ? 'Jar' : 'Jars'} • Smart Vault`,
                        `${goals.length} സജീവ ലക്ഷ്യങ്ങൾ`
                      )}
                    </Text>
                  )}
                </View>
              </View>
              <Pressable
                onPress={() => {
                  try { Haptics.selectionAsync(); } catch {}
                  router.push('/savings-goals');
                }}
                style={styles.vaultManagePill}
              >
                <Text style={styles.vaultManagePillText}>{loc('إدارة', 'Manage', 'മാനേജ്')}</Text>
                <Ionicons name={isAr ? 'chevron-back' : 'chevron-forward'} size={13} color="#F59E0B" />
              </Pressable>
            </View>

            {goals.length > 0 ? (
              <>
                {/* Hero Progress Panel */}
                <View style={styles.vaultHeroPanel}>
                  <View style={styles.vaultRingWrapper}>
                    <Svg width={86} height={86}>
                      <Defs>
                        <SvgLinearGradient id="vaultRingGrad" x1="0" y1="0" x2="1" y2="1">
                          <Stop offset="0%" stopColor="#F59E0B" />
                          <Stop offset="100%" stopColor="#10B981" />
                        </SvgLinearGradient>
                      </Defs>
                      <Circle
                        cx={43}
                        cy={43}
                        r={34}
                        fill="none"
                        stroke={colors.border}
                        strokeWidth={7}
                        opacity={0.55}
                      />
                      <Circle
                        cx={43}
                        cy={43}
                        r={34}
                        fill="none"
                        stroke="url(#vaultRingGrad)"
                        strokeWidth={7}
                        strokeDasharray={`${(goalProgress / 100) * 2 * Math.PI * 34} ${2 * Math.PI * 34}`}
                        strokeLinecap="round"
                        transform="rotate(-90 43 43)"
                      />
                    </Svg>
                    <View style={styles.svgCenterText}>
                      <Text style={styles.vaultRingPct}>{goalProgress}%</Text>
                      <Text style={styles.vaultRingSub}>{loc('مكتمل', 'done', 'പൂർത്തിയായി')}</Text>
                    </View>
                  </View>

                  <View style={{ flex: 1, gap: 6 }}>
                    <View>
                      <Text style={styles.vaultSavedLabel}>
                        {loc('إجمالي المدخرات في الحصالات', 'Total Saved in Jars', 'ആകെ സമ്പാദ്യം')}
                      </Text>
                      <Text style={styles.vaultSavedValue} numberOfLines={1} adjustsFontSizeToFit>
                        {formatCurrency(totalGoalSaved, language)}{' '}
                        <Text style={{ fontSize: 13, color: '#F59E0B' }}>{currencySymbol}</Text>
                      </Text>
                    </View>

                    <View style={styles.vaultMiniStatsRow}>
                      <View style={styles.vaultMiniStat}>
                        <Text style={styles.vaultMiniStatLabel}>{loc('المستهدف', 'Target', 'ലക്ഷ്യം')}</Text>
                        <Text style={styles.vaultMiniStatVal} numberOfLines={1}>
                          {formatCurrency(totalGoalTarget, language)}
                        </Text>
                      </View>
                      <View style={styles.vaultMiniDivider} />
                      <View style={styles.vaultMiniStat}>
                        <Text style={styles.vaultMiniStatLabel}>{loc('المتبقي', 'Left', 'ബാക്കി')}</Text>
                        <Text style={[styles.vaultMiniStatVal, { color: '#10B981' }]} numberOfLines={1}>
                          {formatCurrency(Math.max(0, totalGoalTarget - totalGoalSaved), language)}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                {/* Active Jars Breakdown (up to 2 jars) */}
                <View style={{ gap: 7 }}>
                  {goals.slice(0, 2).map((goal, idx) => {
                    const pct = goal.targetAmount > 0
                      ? Math.min(100, Math.round((goal.savedAmount / goal.targetAmount) * 100))
                      : 0;
                    const accent = idx === 0 ? '#F59E0B' : '#10B981';
                    return (
                      <Pressable
                        key={goal.id}
                        onPress={() => {
                          try { Haptics.selectionAsync(); } catch {}
                          router.push('/savings-goals');
                        }}
                        style={({ pressed }) => [styles.vaultJarRow, pressed && { opacity: 0.85 }]}
                      >
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                            <View style={[styles.vaultJarDot, { backgroundColor: accent }]} />
                            <Text style={styles.vaultJarName} numberOfLines={1}>
                              {goal.name}
                            </Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={styles.vaultJarAmounts}>
                              {formatCurrency(goal.savedAmount, language)} / {formatCurrency(goal.targetAmount, language)}
                            </Text>
                            <View style={[styles.vaultJarPctPill, { backgroundColor: accent + '22' }]}>
                              <Text style={[styles.vaultJarPctText, { color: accent }]}>{pct}%</Text>
                            </View>
                          </View>
                        </View>
                        <View style={styles.vaultProgressTrack}>
                          <LinearGradient
                            colors={idx === 0 ? ['#F59E0B', '#FBBF24'] : ['#10B981', '#34D399']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={[styles.vaultProgressFill, { width: `${Math.max(pct, 2)}%` }]}
                          />
                        </View>
                      </Pressable>
                    );
                  })}
                </View>

                {/* Primary Action CTA */}
                <Pressable
                  onPress={() => {
                    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                    router.push('/savings-goals');
                  }}
                  style={({ pressed }) => [pressed && { opacity: 0.9, transform: [{ scale: 0.99 }] }]}
                >
                  <LinearGradient
                    colors={['#F59E0B', '#D97706']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.vaultCtaBtn}
                  >
                    <Ionicons name="add-circle" size={16} color="#090E17" />
                    <Text style={styles.vaultCtaText}>
                      {goals.length > 2
                        ? loc(`عرض كل الحصالات (${goals.length}) وإيداع`, `View All ${goals.length} Jars & Deposit`, `എല്ലാ ലക്ഷ്യങ്ങളും കാണുക`)
                        : loc('إيداع أو تعديل الحصالات', 'Deposit or Manage Jars', 'നിക്ഷേപിക്കുക / മാനേജ് ചെയ്യുക')}
                    </Text>
                    <Ionicons name={isAr ? 'arrow-back' : 'arrow-forward'} size={15} color="#090E17" />
                  </LinearGradient>
                </Pressable>
              </>
            ) : (
              <View style={styles.emptyCardContent}>
                <LinearGradient
                  colors={['#F59E0B30', '#10B98120']}
                  style={{ width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#F59E0B45' }}
                >
                  <Ionicons name="trophy" size={26} color="#F59E0B" />
                </LinearGradient>
                <Text style={[styles.cardTitle, { fontSize: 14, marginTop: 4 }]}>
                  {loc('ابدأ أول حصالة ادخار لك اليوم', 'Start Your First Savings Jar', 'ആദ്യ സമ്പാദ്യ ലക്ഷ്യം തുടങ്ങുക')}
                </Text>
                <Text style={styles.emptyCardText}>
                  {loc('خصّص مبالغ للطوارئ أو السفر بدون ما تتحسب عليك كمصاريف', 'Set aside money for emergencies or travel separately from spending', 'ചെലവുകളിൽ നിന്ന് മാറ്റി സമ്പാദിക്കുക')}
                </Text>
                <Pressable
                  onPress={() => router.push('/savings-goals')}
                  style={({ pressed }) => [pressed && { opacity: 0.85 }, { width: '100%', marginTop: 4 }]}
                >
                  <LinearGradient
                    colors={['#F59E0B', '#D97706']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.vaultCtaBtn}
                  >
                    <Ionicons name="add-circle" size={16} color="#090E17" />
                    <Text style={styles.vaultCtaText}>{loc('إنشاء أول حصالة ادخار', 'Create First Savings Jar', 'പുതിയ ലക്ഷ്യം സൃഷ്ടിക്കുക')}</Text>
                  </LinearGradient>
                </Pressable>
              </View>
            )}
          </LinearGradient>
        </LinearGradient>
      </ScrollView>

      {/* Pagination Dots */}
      <View style={styles.paginationDots}>
        {[0, 1, 2].map((idx) => (
          <Pressable
            key={idx}
            onPress={() => scrollToIndex(idx)}
            style={[
              styles.dot,
              activeIndex === idx && styles.dotActive,
            ]}
          />
        ))}
      </View>
    </View>
  );
}

const getStyles = (colors: any, cardWidth: number) =>
  StyleSheet.create({
    container: {
      marginVertical: 16,
    },
    sliderHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      marginBottom: 12,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    sliderTitle: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 16,
      color: colors.text,
    },
    arrowControls: {
      flexDirection: 'row',
      gap: 8,
    },
    arrowBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    arrowBtnDisabled: {
      opacity: 0.3,
    },
    scrollContainer: {
      paddingHorizontal: 16,
      gap: 16,
    },
    card: {
      width: cardWidth,
      backgroundColor: colors.surface,
      borderRadius: 24,
      padding: 16,
      borderWidth: 1.5,
      borderColor: colors.border,
      justifyContent: 'space-between',
      shadowColor: '#000',
      shadowOpacity: 0.08,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    cardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 12,
    },
    cardTitle: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 15,
      color: colors.text,
    },
    cardAction: {
      fontFamily: 'Cairo_600SemiBold',
      fontSize: 12,
      color: colors.primary,
    },
    budgetsList: {
      gap: 10,
    },
    budgetItem: {
      gap: 4,
    },
    budgetMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    budgetName: {
      fontFamily: 'Cairo_600SemiBold',
      fontSize: 12,
      color: colors.text,
    },
    budgetAmount: {
      fontFamily: 'Cairo_400Regular',
      fontSize: 11,
      color: colors.textSecondary,
    },
    barBg: {
      height: 6,
      backgroundColor: colors.surfaceAlt,
      borderRadius: 3,
      overflow: 'hidden',
    },
    barFill: {
      height: '100%',
      borderRadius: 3,
    },
    emptyCardContent: {
      alignItems: 'center',
      paddingVertical: 16,
      gap: 8,
    },
    emptyCardText: {
      fontFamily: 'Cairo_400Regular',
      fontSize: 12,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    cardBtn: {
      backgroundColor: colors.primary + '18',
      paddingHorizontal: 16,
      paddingVertical: 6,
      borderRadius: 10,
    },
    cardBtnText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 12,
      color: colors.primary,
    },
    goalContentRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },
    svgRingContainer: {
      width: 76,
      height: 76,
      alignItems: 'center',
      justifyContent: 'center',
    },
    svgCenterText: {
      position: 'absolute',
    },
    svgPctText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 13,
      color: colors.text,
    },
    goalCountText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 13,
      color: colors.text,
    },
    goalSavedSub: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 15,
      color: '#F59E0B',
    },
    goalTargetSub: {
      fontFamily: 'Cairo_400Regular',
      fontSize: 11,
      color: colors.textSecondary,
    },
    subsList: {
      gap: 8,
    },
    subItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.surfaceAlt,
      padding: 10,
      borderRadius: 12,
    },
    subName: {
      fontFamily: 'Cairo_600SemiBold',
      fontSize: 12,
      color: colors.text,
      flex: 1,
    },
    subStatusBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
    },
    subStatusText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 10,
    },
    remittanceCardBody: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginBottom: 12,
    },
    remittanceIconCircle: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: '#10B98118',
      alignItems: 'center',
      justifyContent: 'center',
    },
    remittanceTotalText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 18,
      color: colors.text,
    },
    remittanceSubText: {
      fontFamily: 'Cairo_400Regular',
      fontSize: 11,
      color: colors.textSecondary,
    },
    remittanceBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      backgroundColor: '#10B981',
      paddingVertical: 10,
      borderRadius: 12,
    },
    remittanceBtnText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 12,
      color: '#FFF',
    },
    paginationDots: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: 6,
      marginTop: 10,
    },
    dot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.border,
    },
    dotActive: {
      width: 20,
      backgroundColor: colors.primary,
    },
    vaultIconBadge: {
      width: 32,
      height: 32,
      borderRadius: 11,
      backgroundColor: 'rgba(245, 158, 11, 0.16)',
      borderWidth: 1,
      borderColor: 'rgba(245, 158, 11, 0.35)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    vaultManagePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: 'rgba(245, 158, 11, 0.14)',
      borderWidth: 1,
      borderColor: 'rgba(245, 158, 11, 0.32)',
    },
    vaultManagePillText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 11,
      color: '#F59E0B',
    },
    vaultHeroPanel: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      backgroundColor: colors.surfaceAlt + 'CC',
      borderRadius: 16,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
    },
    vaultRingWrapper: {
      width: 86,
      height: 86,
      alignItems: 'center',
      justifyContent: 'center',
    },
    vaultRingPct: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 17,
      color: colors.text,
      textAlign: 'center',
      lineHeight: 20,
    },
    vaultRingSub: {
      fontFamily: 'Cairo_600SemiBold',
      fontSize: 9,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    vaultSavedLabel: {
      fontFamily: 'Cairo_600SemiBold',
      fontSize: 10,
      color: colors.textSecondary,
    },
    vaultSavedValue: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 20,
      color: colors.text,
      marginTop: -2,
    },
    vaultMiniStatsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surface + 'CC',
      borderRadius: 10,
      paddingVertical: 5,
      paddingHorizontal: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    vaultMiniStat: {
      flex: 1,
    },
    vaultMiniStatLabel: {
      fontFamily: 'Cairo_600SemiBold',
      fontSize: 9,
      color: colors.textSecondary,
    },
    vaultMiniStatVal: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 11,
      color: colors.text,
    },
    vaultMiniDivider: {
      width: 1,
      height: 22,
      backgroundColor: colors.border,
      marginHorizontal: 8,
    },
    vaultJarRow: {
      backgroundColor: colors.surfaceAlt + 'B0',
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 6,
    },
    vaultJarDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    vaultJarName: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 12,
      color: colors.text,
      flex: 1,
    },
    vaultJarAmounts: {
      fontFamily: 'Cairo_600SemiBold',
      fontSize: 10,
      color: colors.textSecondary,
    },
    vaultJarPctPill: {
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 6,
    },
    vaultJarPctText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 10,
    },
    vaultProgressTrack: {
      height: 5,
      borderRadius: 3,
      backgroundColor: colors.border,
      overflow: 'hidden',
    },
    vaultProgressFill: {
      height: '100%',
      borderRadius: 3,
    },
    vaultCtaBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: 13,
    },
    vaultCtaText: {
      fontFamily: 'Cairo_700Bold',
      fontSize: 12,
      color: '#090E17',
    },
  });
