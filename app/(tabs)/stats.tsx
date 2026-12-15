import React, { useMemo, useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  Platform,
  Dimensions,
  Modal,
  TextInput,
  SafeAreaView,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons, Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { useTransactions } from '@/lib/TransactionContext';
import { formatCurrency, expenseCategories, incomeCategories, Category, getCategoryById } from '@/lib/categories';
import { useLanguage } from '@/lib/LanguageContext';
import { useTheme } from '@/lib/ThemeContext';
import { getCategoryName } from '@/lib/i18n';
import MonthlyDigestModal from '@/components/MonthlyDigestModal';
import Svg, { Circle, Rect, Text as SvgText, Path, Defs, LinearGradient as SvgGradient, Stop, G } from 'react-native-svg';
import { getBudgetsForWallet, setCategoryBudget, removeCategoryBudget } from '@/lib/budgetStorage';
import { getJameyas, Jameya, getJameyaTotalNetBalance, isJameyaPayoutTransaction } from '@/lib/jameyaStorage';
import { getDebts, Debt } from '@/lib/debtStorage';
import { getGoals, SavingsGoal } from '@/lib/goalStorage';
import { getFinancialPlan, FinancialPlan } from '@/lib/planStorage';
import { router, useFocusEffect } from 'expo-router';
import { getAllTags, Tag, parseTransactionTags } from '@/lib/tagStorage';
import { getExchangeRates, convertAmount } from '@/lib/currencyApi';
import { BarChartMonthly } from '@/components/stats/BarChartMonthly';
import { YearlyOverview, YearlyFinancialInsights } from '@/components/stats/YearlyOverview';
import { TagBreakdown } from '@/components/stats/TagBreakdown';
import { DonutChart } from '@/components/stats/DonutChart';
import { BudgetManagerModal } from '@/components/stats/BudgetManagerModal';
import { getStatsStyles } from '@/components/stats/statsStyles';
import { MonthlyBreakdownModal } from '@/components/stats/MonthlyBreakdownModal';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CHART_SIZE = 180;
const STROKE_WIDTH = 26;
const RADIUS = (CHART_SIZE - STROKE_WIDTH) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const BAR_CHART_HEIGHT = 160;
const BAR_CHART_WIDTH = SCREEN_WIDTH - 64;

const HIGH_CONTRAST_DISTINCT_COLORS = [
  '#FF6B6B', // 🔴 Coral Red
  '#10B981', // 🟢 Emerald Green
  '#F59E0B', // 🟡 Golden Amber
  '#3B82F6', // 🔵 Electric Blue
  '#EC4899', // 🌸 Hot Pink
  '#8B5CF6', // 🟣 Vivid Purple
  '#14B8A6', // 🌊 Dark Teal
  '#F97316', // 🟠 Bright Orange
  '#06B6D4', // 🌐 Cyan
];

const generateSparklinePath = (points: { day: number; netWorth: number }[], width = 140, height = 38) => {
  if (!points || points.length === 0) {
    return { pathD: `M 0,${height/2} L ${width},${height/2}`, areaD: `M 0,${height/2} L ${width},${height/2} L ${width},${height} L 0,${height} Z`, lastX: width, lastY: height/2, min: 0, max: 0, actualMin: 0, actualMax: 0, coords: [] };
  }

  const values = points.map(p => p.netWorth);
  const actualMin = Math.min(...values);
  const actualMax = Math.max(...values);

  let min = actualMin;
  let max = actualMax;

  if (min === max) {
    min = min - Math.max(10, Math.abs(min) * 0.1 || 10);
    max = max + Math.max(10, Math.abs(max) * 0.1 || 10);
  } else {
    const range = max - min;
    min = min - range * 0.08;
    max = max + range * 0.08;
  }

  const paddingX = 16;
  const usableW = Math.max(10, width - paddingX * 2);
  const paddingY = 14;
  const usableH = Math.max(10, height - paddingY * 2);

  const coords = points.map((p, i) => {
    const x = paddingX + (i / (points.length - 1 || 1)) * usableW;
    const normY = max === min ? 0.5 : (p.netWorth - min) / (max - min);
    const y = height - paddingY - (normY * usableH);
    return { x, y };
  });

  let pathD = `M ${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const cpX = (prev.x + curr.x) / 2;
    pathD += ` C ${cpX.toFixed(1)},${prev.y.toFixed(1)} ${cpX.toFixed(1)},${curr.y.toFixed(1)} ${curr.x.toFixed(1)},${curr.y.toFixed(1)}`;
  }

  const lastCoord = coords[coords.length - 1];
  const areaD = `${pathD} L ${lastCoord.x.toFixed(1)},${height} L ${coords[0].x.toFixed(1)},${height} Z`;

  return { pathD, areaD, lastX: lastCoord.x, lastY: lastCoord.y, min, max, actualMin, actualMax, coords };
};

interface CategoryStat {
  category: Category;
  total: number;
  percentage: number;
}

interface DailyData {
  day: number;
  income: number;
  expense: number;
}

export default function StatsScreen() {
  const { colors, theme } = useTheme();
  const styles = useMemo(() => getStatsStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const webTopInset = Platform.OS === 'web' ? 10 : 0;
  const { walletTransactions, transactions, totalIncome, totalExpense, allTimeIncome, allTimeExpense, currencySymbol, selectedWallet, customCategories, wallets, selectWallet } = useTransactions();
  const { t, language } = useLanguage();
  const isAr = language === 'ar';
  const isMl = language === 'ml' || language === 'hi';

  const loc = (ar: string, en: string, ml?: string) => {
    if (isMl) return ml || en;
    if (isAr) return ar;
    return en;
  };

  const [viewType, setViewType] = useState<'expense' | 'income'>('expense');
  const [scope, setScope] = useState<'monthly' | 'yearly'>('monthly');
  const [netWorthScope, setNetWorthScope] = useState<'current' | 'all'>('current');
  const [rates, setRates] = useState<Record<string, number>>({});

  useEffect(() => {
    async function loadRates() {
      try {
        const r = await getExchangeRates();
        setRates(r);
      } catch (e) {}
    }
    loadRates();
  }, []);

  const now = new Date();
  const [viewMonth, setViewMonth] = useState(now.getMonth());
  const [viewYear, setViewYear] = useState(now.getFullYear());

  // Budgets state
  const [budgets, setBudgets] = useState<Record<string, number>>({});
  const [manageBudgetsVisible, setManageBudgetsVisible] = useState(false);
  const [availableTags, setAvailableTags] = useState<Tag[]>([]);
  const [isMonthlyDigestOpen, setIsMonthlyDigestOpen] = useState(false);

  const isCurrentMonth = viewMonth === now.getMonth() && viewYear === now.getFullYear();

  const loadBudgets = async () => {
    if (selectedWallet) {
      const b = await getBudgetsForWallet(selectedWallet.id);
      setBudgets(b);
    }
  };

  useEffect(() => {
    loadBudgets();
  }, [selectedWallet]);

  useEffect(() => {
    async function loadTags() {
      try {
        const tList = await getAllTags();
        setAvailableTags(tList);
      } catch (e) {}
    }
    loadTags();
  }, []);

  const handlePrevMonth = () => {
    Haptics.selectionAsync();
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear(y => y - 1);
    } else {
      setViewMonth(m => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (isCurrentMonth) return;
    Haptics.selectionAsync();
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear(y => y + 1);
    } else {
      setViewMonth(m => m + 1);
    }
  };

  const handlePrevYear = () => {
    Haptics.selectionAsync();
    setViewYear(y => y - 1);
  };

  const handleNextYear = () => {
    if (viewYear >= now.getFullYear()) return;
    Haptics.selectionAsync();
    setViewYear(y => y + 1);
  };

  const currentMonth = viewMonth;
  const currentYear = viewYear;

  const monthlyTransactions = useMemo(() => {
    return walletTransactions.filter(t => {
      const d = new Date(t.date);
      return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
    });
  }, [walletTransactions, currentMonth, currentYear]);

  const yearlyTransactions = useMemo(() => {
    return walletTransactions.filter(t => {
      const d = new Date(t.date);
      return d.getFullYear() === currentYear;
    });
  }, [walletTransactions, currentYear]);

  const activeTransactions = useMemo(() => {
    return scope === 'monthly' ? monthlyTransactions : yearlyTransactions;
  }, [scope, monthlyTransactions, yearlyTransactions]);

  const yearlyMonthsData = useMemo(() => {
    const months = [];
    for (let m = 0; m < 12; m++) {
      const txns = walletTransactions.filter(t => {
        const d = new Date(t.date);
        return d.getMonth() === m && d.getFullYear() === currentYear;
      });

      const income = txns
        .filter(t =>
          (t.type === 'income' && t.category !== 'debt_loan' && !isJameyaPayoutTransaction(t)) ||
          (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
        )
        .reduce((s, t) => s + t.amount, 0);

      const expense = txns
        .filter(t => t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan' && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
        .reduce((s, t) => s + t.amount, 0);

      const transfersOut = txns
        .filter(t => t.type === 'transfer' && (!selectedWallet || t.walletId === selectedWallet.id) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
        .reduce((s, t) => s + t.amount, 0);

      const savings = income - expense - transfersOut;

      months.push({
        monthIndex: m,
        monthName: t.months[m],
        income,
        expense,
        transfersOut,
        savings,
        txCount: txns.length,
      });
    }
    return months;
  }, [walletTransactions, currentYear, selectedWallet, t]);

  const yearlyTotals = useMemo(() => {
    const totalIncome = yearlyMonthsData.reduce((s, m) => s + m.income, 0);
    const totalExpense = yearlyMonthsData.reduce((s, m) => s + m.expense, 0);
    const totalTransfersOut = yearlyMonthsData.reduce((s, m) => s + m.transfersOut, 0);
    const totalOutflow = totalExpense + totalTransfersOut;
    const totalSavings = totalIncome - totalOutflow;
    const rawRate = totalIncome > 0 ? Math.round((totalSavings / totalIncome) * 100) : 0;
    const savingsRate = Math.max(-100, Math.min(100, rawRate));
    const maxVal = Math.max(...yearlyMonthsData.map(m => Math.max(m.income, m.expense + m.transfersOut)), 1);

    return {
      totalIncome,
      totalExpense,
      totalTransfersOut,
      totalOutflow,
      totalSavings,
      savingsRate,
      maxVal,
    };
  }, [yearlyMonthsData]);

  const categoryStats = useMemo((): CategoryStat[] => {
    const isExpense = viewType === 'expense';
    const filtered = activeTransactions.filter(t => {
      if (isExpense) {
        return t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan';
      } else {
        return t.type === 'income' && t.category !== 'debt_loan' && !isJameyaPayoutTransaction(t);
      }
    });

    const categorizedTransfersOut = isExpense
      ? activeTransactions.filter(t => t.type === 'transfer' && (!selectedWallet || t.walletId === selectedWallet.id) && t.category && t.category !== 'transfer' && t.category !== 'transfers_out' && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      : [];

    const uncategorizedTransfersOut = isExpense
      ? activeTransactions.filter(t => t.type === 'transfer' && (!selectedWallet || t.walletId === selectedWallet.id) && (!t.category || t.category === 'transfer' || t.category === 'transfers_out') && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      : [];

    const uncategorizedTransferOutTotal = uncategorizedTransfersOut.reduce((sum, t) => sum + t.amount, 0);
    const transferOutTotal = activeTransactions
      .filter(t => t.type === 'transfer' && (!selectedWallet || t.walletId === selectedWallet.id) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      .reduce((sum, t) => sum + t.amount, 0);

    const baseTotal = filtered.reduce((sum, t) => sum + t.amount, 0);
    const total = isExpense ? baseTotal + transferOutTotal : baseTotal;
    const catMap = new Map<string, number>();

    filtered.forEach(t => {
      catMap.set(t.category, (catMap.get(t.category) || 0) + t.amount);
    });

    categorizedTransfersOut.forEach(t => {
      catMap.set(t.category, (catMap.get(t.category) || 0) + t.amount);
    });

    const staticCategories = isExpense ? expenseCategories : incomeCategories;
    const userCategories = customCategories.filter(c => c.type === viewType);
    const allCategories = [...staticCategories, ...userCategories];

    const stats: CategoryStat[] = [];

    catMap.forEach((catTotal, catId) => {
      const category = allCategories.find(c => c.id === catId);
      if (category) {
        stats.push({
          category,
          total: catTotal,
          percentage: total > 0 ? (catTotal / total) * 100 : 0,
        });
      }
    });

    if (isExpense && uncategorizedTransferOutTotal > 0) {
      stats.push({
        category: {
          id: 'transfers_out',
          name: 'Transfers',
          nameAr: 'تحويلات مالية',
          nameHi: 'ട്രാൻസ്ഫറുകൾ',
          nameMl: 'ട്രാൻസ്ഫറുകൾ',
          icon: 'swap-horiz',
          iconFamily: 'MaterialIcons',
          color: '#6366F1',
        },
        total: uncategorizedTransferOutTotal,
        percentage: total > 0 ? (uncategorizedTransferOutTotal / total) * 100 : 0,
      });
    }

    stats.sort((a, b) => b.total - a.total);
    return stats;
  }, [activeTransactions, viewType, customCategories, selectedWallet, language]);

  const categoryStatsWithColors = useMemo(() => {
    return categoryStats.map((stat, idx) => {
      const distinctColor = HIGH_CONTRAST_DISTINCT_COLORS[idx % HIGH_CONTRAST_DISTINCT_COLORS.length];
      return {
        ...stat,
        displayColor: distinctColor,
      };
    });
  }, [categoryStats]);

  const [netWorthModalVisible, setNetWorthModalVisible] = useState(false);
  const [detailedBreakdownVisible, setDetailedBreakdownVisible] = useState(false);
  const [breakdownType, setBreakdownType] = useState<'expense' | 'income' | 'rosca' | 'transfer'>('expense');
  const [breakdownSearchQuery, setBreakdownSearchQuery] = useState('');
  const [jameyaList, setJameyaList] = useState<Jameya[]>([]);
  const [debtList, setDebtList] = useState<Debt[]>([]);
  const [goalList, setGoalList] = useState<SavingsGoal[]>([]);
  const [walletPlan, setWalletPlan] = useState<FinancialPlan | null>(null);
  const [selectedChartPointIndex, setSelectedChartPointIndex] = useState<number | null>(null);
  const [netWorthChartRange, setNetWorthChartRange] = useState<'1M' | '3M' | 'ALL'>('1M');
  const netWorthChartScrollRef = React.useRef<ScrollView>(null);

  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      async function loadExtraAssets() {
        try {
          const [jData, dData, gData, pData] = await Promise.all([
            getJameyas(),
            getDebts(),
            getGoals(),
            getFinancialPlan(selectedWallet?.id),
          ]);
          if (!isMounted) return;
          setWalletPlan(pData);
          if (selectedWallet) {
            setJameyaList(jData.filter(j => j.walletId === selectedWallet.id));
            setDebtList(dData.filter(d => d.walletId === selectedWallet.id));
            setGoalList(gData.filter(g => g.walletId === selectedWallet.id));
          } else {
            setJameyaList(jData);
            setDebtList(dData);
            setGoalList(gData);
          }
        } catch (e) {
          console.error('Error loading extra assets in stats:', e);
        }
      }
      loadExtraAssets();
      return () => { isMounted = false; };
    }, [selectedWallet, walletTransactions.length])
  );

  const totalJameyaSavings = useMemo(() => {
    return getJameyaTotalNetBalance(jameyaList);
  }, [jameyaList]);

  const totalSavedInGoals = useMemo(() => {
    return goalList.reduce((sum, g) => sum + (g.savedAmount || 0), 0);
  }, [goalList]);

  const totalLoansOwedToMe = useMemo(() => {
    return debtList
      .filter(d => d.type === 'debt_to_me' && d.status !== 'paid')
      .reduce((sum, d) => sum + Math.max(0, d.amount - (d.paidAmount || 0)), 0);
  }, [debtList]);

  const totalDebtsOwedByMe = useMemo(() => {
    return debtList
      .filter(d => d.type === 'debt_to_others' && d.status !== 'paid')
      .reduce((sum, d) => sum + Math.max(0, d.amount - (d.paidAmount || 0)), 0);
  }, [debtList]);

  const totalExtraNetAssets = useMemo(() => {
    return totalSavedInGoals + totalJameyaSavings + totalLoansOwedToMe - totalDebtsOwedByMe;
  }, [totalSavedInGoals, totalJameyaSavings, totalLoansOwedToMe, totalDebtsOwedByMe]);

  const targetCurrency = selectedWallet?.currency || 'KWD';

  const includedWallets = useMemo(() => {
    return (wallets || []).filter(w => !w.excludeFromTotal);
  }, [wallets]);

  const excludedWallets = useMemo(() => {
    return (wallets || []).filter(w => !!w.excludeFromTotal);
  }, [wallets]);

  const consolidatedInitialBalance = useMemo(() => {
    return includedWallets.reduce((sum, w) => {
      const init = w.initialBalance || 0;
      return sum + (Object.keys(rates).length > 0 ? convertAmount(init, w.currency, targetCurrency, rates) : init);
    }, 0);
  }, [includedWallets, rates, targetCurrency]);

  const consolidatedAllTimeIncome = useMemo(() => {
    const includedIds = new Set(includedWallets.map(w => w.id));
    return (transactions || []).filter(t => {
      if (t.type === 'income' && includedIds.has(t.walletId)) return true;
      if (t.type === 'transfer' && t.toWalletId && includedIds.has(t.toWalletId) && !includedIds.has(t.walletId)) return true;
      return false;
    }).reduce((sum, t) => {
      const fromW = wallets.find(w => w.id === t.walletId);
      const fromCurr = fromW ? fromW.currency : targetCurrency;
      return sum + (Object.keys(rates).length > 0 ? convertAmount(t.amount, fromCurr, targetCurrency, rates) : t.amount);
    }, 0);
  }, [transactions, includedWallets, wallets, rates, targetCurrency]);

  const consolidatedAllTimeExpense = useMemo(() => {
    const includedIds = new Set(includedWallets.map(w => w.id));
    return (transactions || []).filter(t => {
      if (t.isAtmWithdrawal || t.category === 'atm_withdrawal') return false;
      if (t.type === 'expense' && includedIds.has(t.walletId)) return true;
      if (t.type === 'transfer' && includedIds.has(t.walletId) && (!t.toWalletId || !includedIds.has(t.toWalletId))) return true;
      return false;
    }).reduce((sum, t) => {
      const fromW = wallets.find(w => w.id === t.walletId);
      const fromCurr = fromW ? fromW.currency : targetCurrency;
      return sum + (Object.keys(rates).length > 0 ? convertAmount(t.amount, fromCurr, targetCurrency, rates) : t.amount);
    }, 0);
  }, [transactions, includedWallets, wallets, rates, targetCurrency]);

  const currentWalletNetWorth = useMemo(() => {
    const raw = (selectedWallet?.initialBalance || 0) + allTimeIncome - allTimeExpense;
    return raw + totalExtraNetAssets;
  }, [selectedWallet, allTimeIncome, allTimeExpense, totalExtraNetAssets]);

  const consolidatedNetWorth = useMemo(() => {
    const raw = consolidatedInitialBalance + consolidatedAllTimeIncome - consolidatedAllTimeExpense;
    return raw + totalExtraNetAssets;
  }, [consolidatedInitialBalance, consolidatedAllTimeIncome, consolidatedAllTimeExpense, totalExtraNetAssets]);

  const activeNetWorth = netWorthScope === 'all' ? consolidatedNetWorth : currentWalletNetWorth;
  const activeInitialBalance = netWorthScope === 'all' ? consolidatedInitialBalance : (selectedWallet?.initialBalance || 0);
  const activeAllTimeIncome = netWorthScope === 'all' ? consolidatedAllTimeIncome : allTimeIncome;
  const activeAllTimeExpense = netWorthScope === 'all' ? consolidatedAllTimeExpense : allTimeExpense;

  // Unified operational vs capital-movement breakdown for Net Worth modal (matches Stats Yearly & Executive PDF)
  const activeSolvencyBreakdown = useMemo(() => {
    let operationalIncome = 0;
    let operationalOutflow = 0;
    let roscaNetFlow = 0; // received - paid (cash effect on wallet)
    let loansNetFlow = 0; // collected - given (cash effect on wallet)

    const includedIds = new Set(includedWallets.map(w => w.id));
    const sourceTxns = netWorthScope === 'all' ? (transactions || []) : walletTransactions;

    const toTarget = (amt: number, walletId: string) => {
      if (netWorthScope !== 'all') {
        if (selectedWallet && walletId !== selectedWallet.id) {
          const fromW = wallets.find(w => w.id === walletId);
          const fromCurr = fromW ? fromW.currency : selectedWallet.currency;
          return Object.keys(rates).length > 0 ? convertAmount(amt, fromCurr, selectedWallet.currency, rates) : amt;
        }
        return amt;
      }
      const fromW = wallets.find(w => w.id === walletId);
      const fromCurr = fromW ? fromW.currency : targetCurrency;
      return Object.keys(rates).length > 0 ? convertAmount(amt, fromCurr, targetCurrency, rates) : amt;
    };

    for (const t of sourceTxns) {
      if (t.isAtmWithdrawal || t.category === 'atm_withdrawal') continue;

      if (netWorthScope === 'all') {
        if (t.type === 'income' && includedIds.has(t.walletId)) {
          const v = toTarget(t.amount, t.walletId);
          if (isJameyaPayoutTransaction(t)) roscaNetFlow += v;
          else if (t.category === 'debt_loan') loansNetFlow += v;
          else operationalIncome += v;
        } else if (t.type === 'expense' && includedIds.has(t.walletId)) {
          const v = toTarget(t.amount, t.walletId);
          if (t.category === 'jameya_savings') roscaNetFlow -= v;
          else if (t.category === 'debt_loan') loansNetFlow -= v;
          else operationalOutflow += v;
        } else if (t.type === 'transfer') {
          if (t.toWalletId && includedIds.has(t.toWalletId) && !includedIds.has(t.walletId)) {
            operationalIncome += toTarget(t.amount, t.walletId);
          } else if (includedIds.has(t.walletId) && (!t.toWalletId || !includedIds.has(t.toWalletId))) {
            operationalOutflow += toTarget(t.amount, t.walletId);
          }
        }
      } else {
        if (t.type === 'income') {
          if (isJameyaPayoutTransaction(t)) roscaNetFlow += t.amount;
          else if (t.category === 'debt_loan') loansNetFlow += t.amount;
          else operationalIncome += t.amount;
        } else if (t.type === 'expense') {
          if (t.category === 'jameya_savings') roscaNetFlow -= t.amount;
          else if (t.category === 'debt_loan') loansNetFlow -= t.amount;
          else operationalOutflow += t.amount;
        } else if (t.type === 'transfer') {
          if (selectedWallet && t.toWalletId === selectedWallet.id) {
            operationalIncome += toTarget(t.amount, t.walletId);
          } else if (!selectedWallet || t.walletId === selectedWallet.id) {
            operationalOutflow += t.amount;
          }
        }
      }
    }

    return {
      operationalIncome,
      operationalOutflow,
      roscaNetFlow,
      loansNetFlow,
    };
  }, [netWorthScope, includedWallets, transactions, walletTransactions, selectedWallet, wallets, rates, targetCurrency]);

  const realNetWorthPoints = useMemo(() => {
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const isCurrent = currentMonth === now.getMonth() && currentYear === now.getFullYear();
    const maxDay = isCurrent ? Math.max(1, now.getDate()) : daysInMonth;

    const points: { day: number; netWorth: number }[] = [];

    if (netWorthScope === 'all') {
      const includedIds = new Set(includedWallets.map(w => w.id));

      const priorTxns = (transactions || []).filter(t => {
        const d = new Date(t.date);
        return d.getFullYear() < currentYear || (d.getFullYear() === currentYear && d.getMonth() < currentMonth);
      });

      const priorIncome = priorTxns
        .filter(t => {
          if (t.type === 'income' && includedIds.has(t.walletId)) return true;
          if (t.type === 'transfer' && t.toWalletId && includedIds.has(t.toWalletId) && !includedIds.has(t.walletId)) return true;
          return false;
        })
        .reduce((s, t) => {
          const fromW = wallets.find(w => w.id === t.walletId);
          const fromCurr = fromW ? fromW.currency : targetCurrency;
          return s + (Object.keys(rates).length > 0 ? convertAmount(t.amount, fromCurr, targetCurrency, rates) : t.amount);
        }, 0);

      const priorExpense = priorTxns
        .filter(t => {
          if (t.isAtmWithdrawal || t.category === 'atm_withdrawal') return false;
          if (t.type === 'expense' && includedIds.has(t.walletId)) return true;
          if (t.type === 'transfer' && includedIds.has(t.walletId) && (!t.toWalletId || !includedIds.has(t.toWalletId))) return true;
          return false;
        })
        .reduce((s, t) => {
          const fromW = wallets.find(w => w.id === t.walletId);
          const fromCurr = fromW ? fromW.currency : targetCurrency;
          return s + (Object.keys(rates).length > 0 ? convertAmount(t.amount, fromCurr, targetCurrency, rates) : t.amount);
        }, 0);

      let running = consolidatedInitialBalance + priorIncome - priorExpense + totalExtraNetAssets;

      const monthlyAllTxns = (transactions || []).filter(t => {
        const d = new Date(t.date);
        return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
      });

      for (let day = 1; day <= maxDay; day++) {
        const dayTxns = monthlyAllTxns.filter(t => new Date(t.date).getDate() === day);
        const inc = dayTxns
          .filter(t => {
            if (t.type === 'income' && includedIds.has(t.walletId)) return true;
            if (t.type === 'transfer' && t.toWalletId && includedIds.has(t.toWalletId) && !includedIds.has(t.walletId)) return true;
            return false;
          })
          .reduce((s, t) => {
            const fromW = wallets.find(w => w.id === t.walletId);
            const fromCurr = fromW ? fromW.currency : targetCurrency;
            return s + (Object.keys(rates).length > 0 ? convertAmount(t.amount, fromCurr, targetCurrency, rates) : t.amount);
          }, 0);

        const exp = dayTxns
          .filter(t => {
            if (t.isAtmWithdrawal || t.category === 'atm_withdrawal') return false;
            if (t.type === 'expense' && includedIds.has(t.walletId)) return true;
            if (t.type === 'transfer' && includedIds.has(t.walletId) && (!t.toWalletId || !includedIds.has(t.toWalletId))) return true;
            return false;
          })
          .reduce((s, t) => {
            const fromW = wallets.find(w => w.id === t.walletId);
            const fromCurr = fromW ? fromW.currency : targetCurrency;
            return s + (Object.keys(rates).length > 0 ? convertAmount(t.amount, fromCurr, targetCurrency, rates) : t.amount);
          }, 0);

        running += (inc - exp);
        points.push({ day, netWorth: running });
      }
    } else {
      const priorTxns = walletTransactions.filter(t => {
        const d = new Date(t.date);
        return d.getFullYear() < currentYear || (d.getFullYear() === currentYear && d.getMonth() < currentMonth);
      });

      const priorIncome = priorTxns
        .filter(t => t.type === 'income' || (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id))
        .reduce((s, t) => {
          if (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id) {
            const fromW = wallets.find(w => w.id === t.walletId);
            const fromCurr = fromW ? fromW.currency : selectedWallet.currency;
            return s + (Object.keys(rates).length > 0 ? convertAmount(t.amount, fromCurr, selectedWallet.currency, rates) : t.amount);
          }
          return s + t.amount;
        }, 0);

      const priorExpense = priorTxns
        .filter(t => (t.type === 'expense' || (t.type === 'transfer' && selectedWallet && t.walletId === selectedWallet.id)) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
        .reduce((s, t) => s + t.amount, 0);

      let running = (selectedWallet?.initialBalance || 0) + priorIncome - priorExpense + totalExtraNetAssets;

      for (let day = 1; day <= maxDay; day++) {
        const dayTxns = monthlyTransactions.filter(t => new Date(t.date).getDate() === day);
        const inc = dayTxns
          .filter(t => t.type === 'income' || (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id))
          .reduce((s, t) => {
            if (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id) {
              const fromW = wallets.find(w => w.id === t.walletId);
              const fromCurr = fromW ? fromW.currency : selectedWallet.currency;
              return s + (Object.keys(rates).length > 0 ? convertAmount(t.amount, fromCurr, selectedWallet.currency, rates) : t.amount);
            }
            return s + t.amount;
          }, 0);

        const exp = dayTxns
          .filter(t => (t.type === 'expense' || (t.type === 'transfer' && selectedWallet && t.walletId === selectedWallet.id)) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
          .reduce((s, t) => s + t.amount, 0);

        running += (inc - exp);
        points.push({ day, netWorth: running });
      }
    }

    return points;
  }, [walletTransactions, monthlyTransactions, transactions, currentYear, currentMonth, now, selectedWallet, totalExtraNetAssets, netWorthScope, includedWallets, consolidatedInitialBalance, wallets, rates, targetCurrency]);

  const realSparkline = useMemo(() => {
    return generateSparklinePath(realNetWorthPoints, 140, 38);
  }, [realNetWorthPoints]);

  // Multi-range scrollable trajectory points for the Net Worth Breakdown modal (1M / 3M / ALL)
  const modalTrajectoryPoints = useMemo(() => {
    const shortMonthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const shortMonthsAr = ['ينا', 'فبر', 'مار', 'أبر', 'ماي', 'يون', 'يول', 'أغس', 'سبت', 'أكت', 'نوف', 'ديس'];
    const mNames = language === 'ar' ? shortMonthsAr : shortMonthsEn;

    if (netWorthChartRange === '1M') {
      return realNetWorthPoints.map((pt, idx) => ({
        day: pt.day,
        label: `${pt.day} ${mNames[currentMonth]}`,
        shortLabel: `${pt.day}`,
        netWorth: pt.netWorth,
        delta: idx > 0 ? pt.netWorth - realNetWorthPoints[idx - 1].netWorth : 0,
      }));
    }

    // For 3M / ALL: build chronological daily snapshots anchored backwards from current net worth
    const sourceTxns = netWorthScope === 'all' ? transactions : walletTransactions;
    const anchorEnd = realNetWorthPoints.length > 0
      ? realNetWorthPoints[realNetWorthPoints.length - 1].netWorth
      : 0;

    const cutoffMs = netWorthChartRange === '3M'
      ? now.getTime() - 90 * 24 * 60 * 60 * 1000
      : 0;

    // Group net cash flow by YYYY-MM-DD
    const dayFlowMap = new Map<string, { date: Date; flow: number }>();
    const includedIds = new Set(includedWallets.map(w => w.id));

    for (const t of sourceTxns) {
      if (t.isAtmWithdrawal || t.category === 'atm_withdrawal') continue;
      const d = new Date(t.date);
      if (isNaN(d.getTime())) continue;
      if (d.getTime() > now.getTime()) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

      let delta = 0;
      if (netWorthScope === 'all') {
        if (t.type === 'income' && includedIds.has(t.walletId)) {
          const w = wallets.find(x => x.id === t.walletId);
          delta = w && Object.keys(rates).length > 0 ? convertAmount(t.amount, w.currency, targetCurrency, rates) : t.amount;
        } else if (t.type === 'expense' && includedIds.has(t.walletId)) {
          const w = wallets.find(x => x.id === t.walletId);
          delta = -(w && Object.keys(rates).length > 0 ? convertAmount(t.amount, w.currency, targetCurrency, rates) : t.amount);
        }
      } else {
        if (t.type === 'income' || (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id)) {
          delta = t.amount;
        } else if (t.type === 'expense' || (t.type === 'transfer' && selectedWallet && t.walletId === selectedWallet.id)) {
          delta = -t.amount;
        }
      }

      if (!dayFlowMap.has(key)) {
        dayFlowMap.set(key, { date: new Date(d.getFullYear(), d.getMonth(), d.getDate()), flow: 0 });
      }
      dayFlowMap.get(key)!.flow += delta;
    }

    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (!dayFlowMap.has(todayKey)) {
      dayFlowMap.set(todayKey, { date: new Date(now.getFullYear(), now.getMonth(), now.getDate()), flow: 0 });
    }

    const allSortedKeys = Array.from(dayFlowMap.keys()).sort();
    // Walk backwards from anchorEnd to compute exact netWorth on each active date
    const computed: { key: string; date: Date; netWorth: number; flow: number }[] = [];
    let running = anchorEnd;
    for (let i = allSortedKeys.length - 1; i >= 0; i--) {
      const k = allSortedKeys[i];
      const entry = dayFlowMap.get(k)!;
      computed.unshift({ key: k, date: entry.date, netWorth: running, flow: entry.flow });
      running -= entry.flow;
    }

    const filtered = computed.filter(c => c.date.getTime() >= cutoffMs);
    const finalList = filtered.length > 0 ? filtered : computed.slice(-1);

    return finalList.map((item, idx) => ({
      day: item.date.getDate(),
      label: `${item.date.getDate()} ${mNames[item.date.getMonth()]} ${item.date.getFullYear()}`,
      shortLabel: `${item.date.getDate()}/${item.date.getMonth() + 1}`,
      netWorth: item.netWorth,
      delta: idx > 0 ? item.netWorth - finalList[idx - 1].netWorth : item.flow,
    }));
  }, [netWorthChartRange, realNetWorthPoints, netWorthScope, transactions, walletTransactions, currentMonth, language, now, includedWallets, wallets, rates, targetCurrency, selectedWallet]);

  // Auto-scroll Net Worth graph to latest day when modal opens or range changes
  useEffect(() => {
    if (netWorthModalVisible) {
      setSelectedChartPointIndex(null);
      const timer = setTimeout(() => {
        netWorthChartScrollRef.current?.scrollToEnd({ animated: false });
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [netWorthModalVisible, netWorthChartRange, netWorthScope]);

  const dailyData = useMemo((): DailyData[] => {
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const displayDays = Math.min(daysInMonth, now.getDate());
    const lastDays = Math.min(displayDays, 14);
    const startDay = displayDays - lastDays + 1;

    const data: DailyData[] = [];
    for (let d = startDay; d <= displayDays; d++) {
      const dayTxns = monthlyTransactions.filter(t => {
        const date = new Date(t.date);
        return date.getDate() === d;
      });
      data.push({
        day: d,
        income: dayTxns.filter(t => (t.type === 'income' && t.category !== 'debt_loan' && !isJameyaPayoutTransaction(t)) || (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id)).reduce((s, t) => s + t.amount, 0),
        expense: dayTxns.filter(t => ((t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan') || (t.type === 'transfer' && selectedWallet && t.walletId === selectedWallet.id)) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal').reduce((s, t) => s + t.amount, 0),
      });
    }
    return data;
  }, [monthlyTransactions, currentYear, currentMonth, now]);

  const momStats = useMemo(() => {
    const prevMonthIndex = currentMonth === 0 ? 11 : currentMonth - 1;
    const prevMonthYear = currentMonth === 0 ? currentYear - 1 : currentYear;

    const prevMonthTxns = walletTransactions.filter(t => {
      const d = new Date(t.date);
      return d.getMonth() === prevMonthIndex && d.getFullYear() === prevMonthYear;
    });

    const currentMonthExpense = monthlyTransactions
      .filter(t => ((t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan') || (t.type === 'transfer' && selectedWallet && t.walletId === selectedWallet.id)) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      .reduce((s, t) => s + t.amount, 0);

    const prevMonthExpense = prevMonthTxns
      .filter(t => ((t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan') || (t.type === 'transfer' && selectedWallet && t.walletId === selectedWallet.id)) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      .reduce((s, t) => s + t.amount, 0);

    const currentMonthIncome = monthlyTransactions
      .filter(t =>
        (t.type === 'income' && t.category !== 'debt_loan' && !isJameyaPayoutTransaction(t)) ||
        (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      )
      .reduce((s, t) => s + t.amount, 0);

    const prevMonthIncome = prevMonthTxns
      .filter(t =>
        (t.type === 'income' && t.category !== 'debt_loan' && !isJameyaPayoutTransaction(t)) ||
        (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      )
      .reduce((s, t) => s + t.amount, 0);

    let expenseChangePercent = 0;
    if (prevMonthExpense > 0) {
      expenseChangePercent = Math.round(((currentMonthExpense - prevMonthExpense) / prevMonthExpense) * 100);
    } else if (currentMonthExpense > 0) {
      expenseChangePercent = 100;
    }

    let incomeChangePercent = 0;
    if (prevMonthIncome > 0) {
      incomeChangePercent = Math.round(((currentMonthIncome - prevMonthIncome) / prevMonthIncome) * 100);
    } else if (currentMonthIncome > 0) {
      incomeChangePercent = 100;
    }

    const lastYearTxns = walletTransactions.filter(t => {
      const d = new Date(t.date);
      return d.getMonth() === currentMonth && d.getFullYear() === currentYear - 1;
    });

    const lastYearExpense = lastYearTxns
      .filter(t => (t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan') || (t.type === 'transfer' && selectedWallet && t.walletId === selectedWallet.id))
      .reduce((s, t) => s + t.amount, 0);

    let yoyExpenseChangePercent = 0;
    if (lastYearExpense > 0) {
      yoyExpenseChangePercent = Math.round(((currentMonthExpense - lastYearExpense) / lastYearExpense) * 100);
    }

    return {
      currentMonthExpense,
      prevMonthExpense,
      expenseChangePercent,
      currentMonthIncome,
      prevMonthIncome,
      incomeChangePercent,
      lastYearExpense,
      yoyExpenseChangePercent,
      prevMonthName: t.months[prevMonthIndex],
    };
  }, [walletTransactions, currentMonth, currentYear, monthlyTransactions, selectedWallet, t]);

  const maxDailyValue = useMemo(() => {
    return Math.max(...dailyData.map(d => Math.max(d.income, d.expense)), 1);
  }, [dailyData]);

  // Recalculate income/expense totals for selected month
  const monthlyIncome = useMemo(() => {
    return monthlyTransactions.filter(t => t.type === 'income' && t.category !== 'debt_loan' && !isJameyaPayoutTransaction(t)).reduce((s, t) => s + t.amount, 0);
  }, [monthlyTransactions]);

  const monthlyExpense = useMemo(() => {
    return monthlyTransactions.filter(t => t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan' && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal').reduce((s, t) => s + t.amount, 0);
  }, [monthlyTransactions]);

  const monthlyJameyaSavings = useMemo(() => {
    return monthlyTransactions.filter(t => t.category === 'jameya_savings').reduce((s, t) => s + t.amount, 0);
  }, [monthlyTransactions]);

  const monthlyTransfersOut = useMemo(() => {
    return monthlyTransactions
      .filter(t => t.type === 'transfer' && (!selectedWallet || t.walletId === selectedWallet.id) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      .reduce((s, t) => s + t.amount, 0);
  }, [monthlyTransactions, selectedWallet]);

  const monthlyGoalSavings = useMemo(() => {
    return monthlyTransactions
      .filter(t => t.category === 'savings_goal' || t.category === 'goal_deposit')
      .reduce((s, t) => s + t.amount, 0);
  }, [monthlyTransactions]);

  const monthlyTotalSavings = useMemo(() => {
    return monthlyJameyaSavings + monthlyGoalSavings;
  }, [monthlyJameyaSavings, monthlyGoalSavings]);

  // Yearly aggregates and comprehensive insights
  const yearlyIncome = useMemo(() => {
    return yearlyTransactions
      .filter(t => t.type === 'income' && t.category !== 'debt_loan' && !isJameyaPayoutTransaction(t))
      .reduce((s, t) => s + t.amount, 0);
  }, [yearlyTransactions]);

  const yearlyExpense = useMemo(() => {
    return yearlyTransactions
      .filter(t => t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan' && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      .reduce((s, t) => s + t.amount, 0);
  }, [yearlyTransactions]);

  const yearlyTransfersOut = useMemo(() => {
    return yearlyTransactions
      .filter(t => t.type === 'transfer' && (!selectedWallet || t.walletId === selectedWallet.id) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      .reduce((s, t) => s + t.amount, 0);
  }, [yearlyTransactions, selectedWallet]);

  const yearlyJameyaSavings = useMemo(() => {
    return yearlyTransactions.filter(t => t.category === 'jameya_savings').reduce((s, t) => s + t.amount, 0);
  }, [yearlyTransactions]);

  const yearlyGoalSavings = useMemo(() => {
    return yearlyTransactions
      .filter(t => t.category === 'savings_goal' || t.category === 'goal_deposit')
      .reduce((s, t) => s + t.amount, 0);
  }, [yearlyTransactions]);

  const yearlyTotalSavings = useMemo(() => {
    return yearlyJameyaSavings + yearlyGoalSavings;
  }, [yearlyJameyaSavings, yearlyGoalSavings]);

  const prevYearTransactions = useMemo(() => {
    return walletTransactions.filter(t => {
      const d = new Date(t.date);
      return d.getFullYear() === currentYear - 1;
    });
  }, [walletTransactions, currentYear]);

  const prevYearExpense = useMemo(() => {
    return prevYearTransactions
      .filter(t => ((t.type === 'expense' && t.category !== 'jameya_savings' && t.category !== 'debt_loan') || (t.type === 'transfer' && selectedWallet && t.walletId === selectedWallet.id)) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      .reduce((s, t) => s + t.amount, 0);
  }, [prevYearTransactions, selectedWallet]);

  const prevYearIncome = useMemo(() => {
    return prevYearTransactions
      .filter(t =>
        (t.type === 'income' && t.category !== 'debt_loan' && !isJameyaPayoutTransaction(t)) ||
        (t.type === 'transfer' && selectedWallet && t.toWalletId === selectedWallet.id && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')
      )
      .reduce((s, t) => s + t.amount, 0);
  }, [prevYearTransactions, selectedWallet]);

  const financialInsights = useMemo((): YearlyFinancialInsights => {
    const activeMonthsWithData = yearlyMonthsData.filter(m => m.txCount > 0).length;
    const elapsedMonths = Math.max(1, activeMonthsWithData);
    const monthlyAvgExpense = Math.round((yearlyTotals.totalOutflow / elapsedMonths) * 100) / 100;
    const monthlyAvgIncome = Math.round((yearlyTotals.totalIncome / elapsedMonths) * 100) / 100;
    const monthlyAvgSavings = Math.round((yearlyTotals.totalSavings / elapsedMonths) * 100) / 100;

    // Peak expense month (operational outflow = pure expenses + outgoing transfers)
    const validExpenseMonths = yearlyMonthsData.filter(m => (m.expense + m.transfersOut) > 0);
    let peakExpenseMonth: { monthName: string; amount: number } | null = null;
    if (validExpenseMonths.length > 0) {
      const sortedByExpense = [...validExpenseMonths].sort((a, b) => (b.expense + b.transfersOut) - (a.expense + a.transfersOut));
      peakExpenseMonth = {
        monthName: sortedByExpense[0].monthName,
        amount: sortedByExpense[0].expense + sortedByExpense[0].transfersOut,
      };
    }

    // Lowest expense month among active months
    let lowestExpenseMonth: { monthName: string; amount: number } | null = null;
    if (validExpenseMonths.length > 0) {
      const sortedLowest = [...validExpenseMonths].sort((a, b) => (a.expense + a.transfersOut) - (b.expense + b.transfersOut));
      lowestExpenseMonth = {
        monthName: sortedLowest[0].monthName,
        amount: sortedLowest[0].expense + sortedLowest[0].transfersOut,
      };
    }

    // Best savings month
    const validSavingsMonths = yearlyMonthsData.filter(m => m.savings > 0);
    let bestSavingsMonth: { monthName: string; amount: number } | null = null;
    if (validSavingsMonths.length > 0) {
      const sortedSavings = [...validSavingsMonths].sort((a, b) => b.savings - a.savings);
      bestSavingsMonth = {
        monthName: sortedSavings[0].monthName,
        amount: sortedSavings[0].savings,
      };
    }

    let yoyExpenseChangePercent = 0;
    if (prevYearExpense > 0) {
      yoyExpenseChangePercent = Math.round(((yearlyTotals.totalOutflow - prevYearExpense) / prevYearExpense) * 100);
    } else if (yearlyTotals.totalOutflow > 0) {
      yoyExpenseChangePercent = 100;
    }

    let yoyIncomeChangePercent = 0;
    if (prevYearIncome > 0) {
      yoyIncomeChangePercent = Math.round(((yearlyTotals.totalIncome - prevYearIncome) / prevYearIncome) * 100);
    } else if (yearlyTotals.totalIncome > 0) {
      yoyIncomeChangePercent = 100;
    }

    return {
      monthlyAvgExpense,
      monthlyAvgIncome,
      monthlyAvgSavings,
      peakExpenseMonth,
      lowestExpenseMonth,
      bestSavingsMonth,
      elapsedMonths,
      yearlyTransfersOut,
      yearlyTotalSavings,
      yoyExpenseChangePercent,
      yoyIncomeChangePercent,
      prevYearExpense,
      prevYearIncome,
      prevYear: currentYear - 1,
    };
  }, [
    currentYear,
    now,
    yearlyTotals,
    yearlyExpense,
    yearlyIncome,
    yearlyMonthsData,
    prevYearExpense,
    prevYearIncome,
    yearlyTransfersOut,
    yearlyTotalSavings,
  ]);

  const activeIncome = scope === 'monthly' ? monthlyIncome : yearlyIncome;
  const activeExpense = scope === 'monthly' ? monthlyExpense : yearlyExpense;
  const activeTransfersOut = scope === 'monthly' ? monthlyTransfersOut : yearlyTransfersOut;

  const totalExpenseWithTransfers = activeExpense + activeTransfersOut;
  const totalAmount = viewType === 'expense' ? totalExpenseWithTransfers : activeIncome;
  const totalAll = activeIncome + totalExpenseWithTransfers;

  const netWorth = activeNetWorth;

  const savingsRate = useMemo(() => {
    if (monthlyIncome <= 0) return 0;
    const directSavings = monthlyTotalSavings;
    const netDisposable = Math.max(0, monthlyIncome - monthlyExpense - monthlyTransfersOut);
    const effectiveSaved = Math.max(directSavings, netDisposable);
    return Math.max(0, Math.min(100, Math.round((effectiveSaved / monthlyIncome) * 100)));
  }, [monthlyIncome, monthlyExpense, monthlyTransfersOut, monthlyTotalSavings]);

  const tagStats = useMemo(() => {
    const map: Record<string, number> = {};

    activeTransactions.forEach(tx => {
      if (tx.type !== viewType) return;
      const tagsList = parseTransactionTags(tx.tags);
      tagsList.forEach(tagId => {
        map[tagId] = (map[tagId] || 0) + tx.amount;
      });
    });

    const entries = Object.entries(map).map(([tagId, amount]) => {
      const tagObj = availableTags.find(t => t.id === tagId);
      const percentage = totalAmount > 0 ? (amount / totalAmount) * 100 : 0;
      return {
        tagId,
        tagObj,
        amount,
        percentage,
      };
    });

    entries.sort((a, b) => b.amount - a.amount);
    return entries;
  }, [activeTransactions, viewType, totalAmount, availableTags]);

  const allExpenseCategories = useMemo(() => {
    const userCats = customCategories.filter(c => c.type === 'expense');
    return [...expenseCategories, ...userCats];
  }, [customCategories]);

  return (
    <LinearGradient
      colors={theme === 'dark' ? ['#070B14', '#0D1424', '#05070B'] : ['#F8FAFC', '#F1F5F9', '#E2E8F0']}
      style={styles.container}
      start={{ x: 0.1, y: 0.1 }}
      end={{ x: 0.9, y: 0.9 }}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 180 + (insets.bottom || 20) }}
      >
        {/* Header Row */}
        <View style={[styles.header, { paddingTop: (insets.top || webTopInset) + 12 }]}>
          <View style={styles.headerRow}>
            <Text style={styles.headerTitle}>{t.stats}</Text>
            <Pressable
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: colors.primary + '18',
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.primary + '35',
              }}
              onPress={() => {
                Haptics.selectionAsync();
                setIsMonthlyDigestOpen(true);
              }}
            >
              <Ionicons name="sparkles" size={15} color={colors.primary} />
              <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: colors.primary }}>
                {loc('التقرير الشهري 📊', 'Monthly Digest 📊', 'പ്രതിമാസ റിപ്പോർട്ട് 📊')}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Wallet Selector Row */}
        <View style={{ marginBottom: 4 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.walletSelectorScroll}
          >
            {wallets.map((wallet) => {
              const isSelected = selectedWallet?.id === wallet.id;
              return (
                <Pressable
                  key={wallet.id}
                  onPress={() => {
                    Haptics.selectionAsync();
                    selectWallet(wallet.id);
                  }}
                  style={[
                    styles.walletChip,
                    isSelected && { borderColor: wallet.color, backgroundColor: wallet.color + '15' }
                  ]}
                >
                  <MaterialIcons name={wallet.icon as any} size={16} color={isSelected ? wallet.color : colors.textSecondary} />
                  <Text style={[styles.walletChipText, { color: isSelected ? wallet.color : colors.textSecondary }]}>
                    {wallet.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Executive Financial Status Hero Banner (Inspired by Image 2) */}
        <View style={{ marginHorizontal: 20, marginTop: 4, marginBottom: 16 }}>
          <LinearGradient
            colors={theme === 'dark' ? ['#0A2E28', '#071F1C', '#0A0F1D'] : ['#ECFDF5', '#D1FAE5', '#F1F5F9']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              borderRadius: 24,
              padding: 16,
              borderWidth: 1.5,
              borderColor: theme === 'dark' ? 'rgba(16, 185, 129, 0.3)' : 'rgba(16, 185, 129, 0.2)',
              shadowColor: '#10B981',
              shadowOffset: { width: 0, height: 6 },
              shadowOpacity: theme === 'dark' ? 0.35 : 0.1,
              shadowRadius: 14,
              gap: 14,
            }}
          >
            {/* Top Greeting Row */}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 18, color: colors.text, textAlign: 'left' }}>
                  {loc(`أهلاً بك، ${selectedWallet?.name || 'في ميزان'}`, `Welcome, ${selectedWallet?.name || 'Mizan'}`, `സ്വാഗതം, ${selectedWallet?.name || 'Mizan'}`)}
                </Text>
                <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11, color: colors.textSecondary, textAlign: 'left' }}>
                  {loc('ملخص الملاءة والوضع المالي الشامل', 'Your Financial Status & Wealth Overview', 'സാമ്പത്തിക സ്ഥിതിയും ആസ്തി വിവരങ്ങളും')}
                </Text>
              </View>
              <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: '#10B98120', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#10B98140' }}>
                <Ionicons name="wallet-outline" size={20} color="#10B981" />
              </View>
            </View>

            {/* 3-Card Grid (Image 2 Replica) */}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {/* Left Card: Real Net Worth & Smooth Sparkline Wave Curve */}
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setNetWorthModalVisible(true);
                }}
                style={({ pressed }) => [
                  { flex: 1, backgroundColor: theme === 'dark' ? 'rgba(15, 23, 42, 0.85)' : '#FFFFFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: colors.border, justifyContent: 'space-between', minHeight: 135 },
                  pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] }
                ]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 11, color: colors.textSecondary, textAlign: 'left' }}>
                    {loc('صافي الملاءة', 'Net Worth', 'ആകെ ആസ്തി')}
                  </Text>
                  <View style={{ backgroundColor: '#10B98115', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 9, color: '#10B981' }}>
                      {loc('تفاصيل 🔍', 'Details 🔍', 'വിശദാംശങ്ങൾ 🔍')}
                    </Text>
                  </View>
                </View>

                {/* Real Dynamic Bezier Wave SVG Calculated from Transactions */}
                <View style={{ marginVertical: 2, height: 42 }}>
                  <Svg width="100%" height="42" viewBox="0 0 140 42">
                    <Defs>
                      <SvgGradient id="netWorthGrad" x1="0" y1="0" x2="0" y2="1">
                        <Stop offset="0" stopColor="#10B981" stopOpacity="0.45" />
                        <Stop offset="1" stopColor="#10B981" stopOpacity="0.0" />
                      </SvgGradient>
                    </Defs>
                    <Path
                      d={realSparkline.areaD}
                      fill="url(#netWorthGrad)"
                    />
                    <Path
                      d={realSparkline.pathD}
                      fill="none"
                      stroke="#10B981"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                    <Circle cx={realSparkline.lastX} cy={realSparkline.lastY} r="3.5" fill="#10B981" />
                  </Svg>
                </View>

                <View style={{ alignItems: 'flex-start' }}>
                  <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 9, color: colors.textSecondary }}>
                    {loc('النمو الحقيقي الصافي', 'Real Net Assets', 'യഥാർത്ഥ അറ്റ ആസ്തി')}
                  </Text>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 14, color: colors.text }} numberOfLines={1} adjustsFontSizeToFit>
                    {netWorth >= 0 ? '+' : ''}{formatCurrency(netWorth)} <Text style={{ fontSize: 10, fontFamily: 'Cairo_600SemiBold' }}>{currencySymbol}</Text>
                  </Text>
                </View>
              </Pressable>

              {/* Right Column: Monthly Spending Donut & Savings Goal Bar */}
              <View style={{ flex: 1, gap: 10 }}>
                {/* Right Top Card: Monthly Spending Ring */}
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync();
                    setBreakdownType('expense');
                    setBreakdownSearchQuery('');
                    setDetailedBreakdownVisible(true);
                  }}
                  style={({ pressed }) => [
                    { backgroundColor: theme === 'dark' ? 'rgba(15, 23, 42, 0.85)' : '#FFFFFF', borderRadius: 16, padding: 10, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 10 },
                    pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] }
                  ]}
                >
                  {/* Mini Donut Segment SVG */}
                  <Svg width={38} height={38}>
                    <Circle cx={19} cy={19} r={13} stroke={colors.borderLight} strokeWidth={5} fill="none" />
                    <Circle cx={19} cy={19} r={13} stroke="#10B981" strokeWidth={5} strokeDasharray="45 35" fill="none" strokeLinecap="round" transform="rotate(-90 19 19)" />
                    <Circle cx={19} cy={19} r={13} stroke="#F59E0B" strokeWidth={5} strokeDasharray="20 60" strokeDashoffset={-45} fill="none" strokeLinecap="round" transform="rotate(-90 19 19)" />
                    <Circle cx={19} cy={19} r={13} stroke="#FB7185" strokeWidth={5} strokeDasharray="14 66" strokeDashoffset={-65} fill="none" strokeLinecap="round" transform="rotate(-90 19 19)" />
                  </Svg>
                  <View style={{ flex: 1, alignItems: 'flex-start' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 9, color: colors.textSecondary }}>
                        {scope === 'monthly'
                          ? loc('مصاريف الشهر', 'Monthly Spending', 'പ്രതിമാസ ചെലവ്')
                          : loc('مصاريف السنة', 'Yearly Spending', 'വാർഷിക ചെലവ്')}
                      </Text>
                      <Ionicons name="chevron-forward" size={10} color={colors.textTertiary} />
                    </View>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.text }} numberOfLines={1} adjustsFontSizeToFit>
                      {formatCurrency(scope === 'monthly' ? monthlyExpense : yearlyExpense)} <Text style={{ fontSize: 9, fontFamily: 'Cairo_600SemiBold' }}>{currencySymbol}</Text>
                    </Text>
                  </View>
                </Pressable>

                {/* Right Bottom Card: Interactive Real Savings Goal Progress */}
                {(() => {
                  const totalGoalTarget = goalList.reduce((s, g) => s + (g.targetAmount || 0), 0);
                  const latestNetWorth = realNetWorthPoints.length > 0 ? realNetWorthPoints[realNetWorthPoints.length - 1].netWorth : 0;
                  let goalTitle = loc('معدل الادخار', 'Savings Rate', 'സമ്പാദ്യ നിരക്ക്');
                  let goalPct = Math.max(0, scope === 'monthly' ? savingsRate : yearlyTotals.savingsRate);
                  let targetRoute = '/savings-goals';
                  let subHint = '';

                  if (totalGoalTarget > 0) {
                    goalTitle = loc('أهداف الادخار', 'Savings Goals', 'സമ്പാദ്യ ലക്ഷ്യങ്ങൾ');
                    goalPct = Math.min(100, Math.max(0, Math.round((totalSavedInGoals / totalGoalTarget) * 100)));
                    targetRoute = '/savings-goals';
                    subHint = `${formatCurrency(totalSavedInGoals)} / ${formatCurrency(totalGoalTarget)}`;
                  } else if (walletPlan && walletPlan.savingsGoal > 0) {
                    goalTitle = loc('هدف الخطة', 'Savings Goal', 'സമ്പാദ്യ ലക്ഷ്യം');
                    goalPct = Math.min(100, Math.max(0, Math.round((Math.max(0, latestNetWorth) / walletPlan.savingsGoal) * 100)));
                    targetRoute = '/(tabs)/financial-plan';
                    subHint = `${formatCurrency(Math.max(0, latestNetWorth))} / ${formatCurrency(walletPlan.savingsGoal)}`;
                  }

                  return (
                    <Pressable
                      onPress={() => {
                        Haptics.selectionAsync();
                        router.push(targetRoute as any);
                      }}
                      style={({ pressed }) => ({
                        backgroundColor: theme === 'dark' ? 'rgba(15, 23, 42, 0.85)' : '#FFFFFF',
                        borderRadius: 16,
                        padding: 10,
                        borderWidth: 1,
                        borderColor: colors.border,
                        gap: 5,
                        opacity: pressed ? 0.82 : 1,
                      })}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.textSecondary }}>
                          {goalTitle}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: '#10B981' }}>
                            {goalPct}%
                          </Text>
                          <Ionicons name="chevron-forward" size={11} color={colors.textTertiary} />
                        </View>
                      </View>

                      {/* Progress Bar */}
                      <View style={{ height: 6, backgroundColor: colors.borderLight, borderRadius: 3, overflow: 'hidden' }}>
                        <LinearGradient
                          colors={['#10B981', '#06B6D4']}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={{ width: `${Math.min(100, Math.max(goalPct > 0 ? 5 : 0, goalPct))}%`, height: '100%', borderRadius: 3 }}
                        />
                      </View>

                      {Boolean(subHint) && (
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 9, color: colors.textTertiary }} numberOfLines={1}>
                          {subHint} {currencySymbol}
                        </Text>
                      )}
                    </Pressable>
                  );
                })()}
              </View>
            </View>
          </LinearGradient>
        </View>

        {/* Control Center: Scope Switcher (Zoom In / Zoom Out) + Nav in a Glass Card */}
        <View style={styles.controlCard}>
          {Platform.OS === 'ios' && (
            <BlurView intensity={theme === 'dark' ? 20 : 45} tint={theme === 'dark' ? 'dark' : 'light'} style={[StyleSheet.absoluteFill, { borderRadius: 18 }]} />
          )}

          {/* Scope Segmented Switcher */}
          <View style={{ flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderRadius: 14, padding: 3, marginBottom: 12, borderWidth: 1, borderColor: colors.border }}>
            <Pressable
              onPress={() => {
                Haptics.selectionAsync();
                setScope('monthly');
              }}
              style={[
                { flex: 1, paddingVertical: 8, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
                scope === 'monthly' && { backgroundColor: colors.primary }
              ]}
            >
              <Ionicons name="calendar-outline" size={16} color={scope === 'monthly' ? '#FFF' : colors.textSecondary} />
              <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: scope === 'monthly' ? '#FFF' : colors.textSecondary }}>
                {loc('شهري', 'Monthly', 'പ്രതിമാസം')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                Haptics.selectionAsync();
                setScope('yearly');
              }}
              style={[
                { flex: 1, paddingVertical: 8, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
                scope === 'yearly' && { backgroundColor: colors.primary }
              ]}
            >
              <Ionicons name="stats-chart-outline" size={16} color={scope === 'yearly' ? '#FFF' : colors.textSecondary} />
              <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: scope === 'yearly' ? '#FFF' : colors.textSecondary }}>
                {loc('سنوي', 'Yearly', 'വാർഷികം')}
              </Text>
            </Pressable>
          </View>

          {/* Navigation Controls */}
          {scope === 'monthly' ? (
            <View style={styles.monthNav}>
              <Pressable onPress={handlePrevMonth} style={styles.monthNavBtn} hitSlop={8}>
                <Ionicons name="chevron-back" size={20} color={colors.primary} />
              </Pressable>
              <Text style={styles.monthNavLabel}>{t.months[currentMonth]} {currentYear}</Text>
              <Pressable
                onPress={handleNextMonth}
                style={[styles.monthNavBtn, isCurrentMonth && styles.monthNavBtnDisabled]}
                hitSlop={8}
              >
                <Ionicons name="chevron-forward" size={20} color={isCurrentMonth ? colors.textTertiary : colors.primary} />
              </Pressable>
            </View>
          ) : (
            <View style={styles.monthNav}>
              <Pressable onPress={handlePrevYear} style={styles.monthNavBtn} hitSlop={8}>
                <Ionicons name="chevron-back" size={20} color={colors.primary} />
              </Pressable>
              <Text style={styles.monthNavLabel}>{loc(`عام ${currentYear}`, `Year ${currentYear}`, `${currentYear} വർഷം`)}</Text>
              <Pressable
                onPress={handleNextYear}
                style={[styles.monthNavBtn, currentYear >= now.getFullYear() && styles.monthNavBtnDisabled]}
                hitSlop={8}
              >
                <Ionicons name="chevron-forward" size={20} color={currentYear >= now.getFullYear() ? colors.textTertiary : colors.primary} />
              </Pressable>
            </View>
          )}

          <View style={styles.segmentedControl}>
            <Pressable
              onPress={() => {
                Haptics.selectionAsync();
                setViewType('expense');
              }}
              style={[styles.segmentBtn, viewType === 'expense' && styles.segmentBtnActiveExpense]}
            >
              <Text style={[styles.segmentText, viewType === 'expense' && styles.segmentTextActive]}>
                {t.expenses}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                Haptics.selectionAsync();
                setViewType('income');
              }}
              style={[styles.segmentBtn, viewType === 'income' && styles.segmentBtnActiveIncome]}
            >
              <Text style={[styles.segmentText, viewType === 'income' && styles.segmentTextActive]}>
                {t.income}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* YEARLY ZOOM OUT VIEW */}
        {scope === 'yearly' ? (
          <YearlyOverview
            yearlyTotals={yearlyTotals}
            yearlyMonthsData={yearlyMonthsData}
            financialInsights={financialInsights}
            categoryStatsWithColors={categoryStatsWithColors}
            tagStats={tagStats}
            viewType={viewType}
            totalAmount={totalAmount}
            budgets={budgets}
            theme={theme}
            t={t}
            currentYear={currentYear}
            currentMonth={currentMonth}
            currencySymbol={currencySymbol}
            language={language}
            colors={colors}
            onSelectMonth={(monthIndex) => {
              setViewMonth(monthIndex);
              setScope('monthly');
            }}
            onCardPress={(type) => {
              setBreakdownType(type);
              setBreakdownSearchQuery('');
              setDetailedBreakdownVisible(true);
            }}
          />
        ) : null}

        {/* MONTHLY ZOOM IN VIEW */}
        {scope === 'monthly' && (
          <>
            {/* MoM & YoY Comparison Banner */}
            <View style={{ marginHorizontal: 20, marginBottom: 12, backgroundColor: colors.surface, padding: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.border, gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="trending-up" size={18} color={colors.primary} />
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.text }}>
                    {loc('مقارنة بالشهر السابق (MoM)', 'Month-over-Month (MoM)', 'കഴിഞ്ഞ മാസവുമായി താരതമ്യം (MoM)')}
                  </Text>
                </View>
                <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, backgroundColor: momStats.expenseChangePercent <= 0 ? '#10B98118' : '#EF444418' }}>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: momStats.expenseChangePercent <= 0 ? '#10B981' : '#EF4444' }}>
                    {momStats.expenseChangePercent <= 0 ? `${momStats.expenseChangePercent}%` : `+${momStats.expenseChangePercent}%`}
                  </Text>
                </View>
              </View>

              <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary, lineHeight: 18 }}>
                {momStats.expenseChangePercent <= 0
                  ? loc(
                      `ممتاز! مصاريفك هذا الشهر أقل بنسبة ${Math.abs(momStats.expenseChangePercent)}% مقارنة بشهر ${momStats.prevMonthName}.`,
                      `Great! Your expenses this month are ${Math.abs(momStats.expenseChangePercent)}% lower than ${momStats.prevMonthName}.`,
                      `മികച്ചത്! നിങ്ങളുടെ ചെലവുകൾ ${momStats.prevMonthName}-നെ അപേക്ഷിച്ച് ${Math.abs(momStats.expenseChangePercent)}% കുറവാണ്.`
                    )
                  : loc(
                      `تنبيه: مصاريفك هذا الشهر ارتفعت بنسبة ${momStats.expenseChangePercent}% مقارنة بشهر ${momStats.prevMonthName}.`,
                      `Notice: Your expenses increased by ${momStats.expenseChangePercent}% compared to ${momStats.prevMonthName}.`,
                      `ശ്രദ്ധിക്കുക: നിങ്ങളുടെ ചെലവുകൾ ${momStats.prevMonthName}-നെ അപേക്ഷിച്ച് ${momStats.expenseChangePercent}% വർദ്ധിച്ചു.`
                    )}
              </Text>

              {momStats.lastYearExpense > 0 && (
                <View style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.borderLight, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11, color: colors.textSecondary }}>
                    {loc(`مقارنة بنتيجة العام الماضي (${currentYear - 1}):`, `YoY (vs ${currentYear - 1}):`, `കഴിഞ്ഞ വർഷത്തെ താരതമ്യം (${currentYear - 1}):`)}
                  </Text>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: momStats.yoyExpenseChangePercent <= 0 ? '#10B981' : '#EF4444' }}>
                    {momStats.yoyExpenseChangePercent <= 0 ? `${momStats.yoyExpenseChangePercent}%` : `+${momStats.yoyExpenseChangePercent}%`}
                  </Text>
                </View>
              )}
            </View>

            {/* Overview Row Cards with dynamic ambient shadows */}
            {/* Overview Grid Cards: Income, Expenses, Savings (ROSCA/Goals), Transfers */}
            <View style={styles.overviewCards}>
              {/* 1. Income Card */}
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setBreakdownType('income');
                  setBreakdownSearchQuery('');
                  setDetailedBreakdownVisible(true);
                }}
                style={({ pressed }) => [
                  styles.overviewCard, 
                  { 
                    shadowColor: colors.income, 
                    shadowOpacity: theme === 'dark' ? 0.25 : 0.08, 
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 }
                  },
                  pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] }
                ]}
              >
                {Platform.OS === 'ios' && (
                  <BlurView intensity={theme === 'dark' ? 15 : 40} tint={theme === 'dark' ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
                )}
                <View style={styles.overviewRow}>
                  <View style={[styles.overviewIconWrap, { backgroundColor: colors.income + '12' }]}>
                    <Ionicons name="arrow-down" size={16} color={colors.income} />
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flex: 1 }}>
                    <Text style={styles.overviewLabel} numberOfLines={1}>{t.income}</Text>
                    <Ionicons name="chevron-forward" size={10} color={colors.textTertiary} />
                  </View>
                </View>
                <Text style={[styles.overviewValue, { color: colors.income }]} numberOfLines={1}>
                  {formatCurrency(monthlyIncome)} <Text style={styles.overviewCurrency}>{currencySymbol}</Text>
                </Text>
              </Pressable>

              {/* 2. Expenses Card */}
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setBreakdownType('expense');
                  setBreakdownSearchQuery('');
                  setDetailedBreakdownVisible(true);
                }}
                style={({ pressed }) => [
                  styles.overviewCard, 
                  { 
                    shadowColor: colors.expense, 
                    shadowOpacity: theme === 'dark' ? 0.25 : 0.08, 
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 }
                  },
                  pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] }
                ]}
              >
                {Platform.OS === 'ios' && (
                  <BlurView intensity={theme === 'dark' ? 15 : 40} tint={theme === 'dark' ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
                )}
                <View style={styles.overviewRow}>
                  <View style={[styles.overviewIconWrap, { backgroundColor: colors.expense + '12' }]}>
                    <Ionicons name="arrow-up" size={16} color={colors.expense} />
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flex: 1 }}>
                    <Text style={styles.overviewLabel} numberOfLines={1}>{t.expenses}</Text>
                    <Ionicons name="chevron-forward" size={10} color={colors.textTertiary} />
                  </View>
                </View>
                <Text style={[styles.overviewValue, { color: colors.expense }]} numberOfLines={1}>
                  {formatCurrency(monthlyExpense)} <Text style={styles.overviewCurrency}>{currencySymbol}</Text>
                </Text>
              </Pressable>

              {/* 3. Savings Card (Includes Jam'eyat & Goals) */}
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setBreakdownType('rosca');
                  setBreakdownSearchQuery('');
                  setDetailedBreakdownVisible(true);
                }}
                style={({ pressed }) => [
                  styles.overviewCard, 
                  { 
                    shadowColor: '#0D7C66', 
                    shadowOpacity: theme === 'dark' ? 0.25 : 0.08, 
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 }
                  },
                  pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] }
                ]}
              >
                {Platform.OS === 'ios' && (
                  <BlurView intensity={theme === 'dark' ? 15 : 40} tint={theme === 'dark' ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
                )}
                <View style={styles.overviewRow}>
                  <View style={[styles.overviewIconWrap, { backgroundColor: '#0D7C6615' }]}>
                    <Ionicons name="wallet-outline" size={16} color="#0D7C66" />
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flex: 1 }}>
                    <Text style={styles.overviewLabel} numberOfLines={1}>
                      {loc('الادخار (سيفينج)', 'Savings', 'സമ്പാദ്യം')}
                    </Text>
                    <Ionicons name="chevron-forward" size={10} color={colors.textTertiary} />
                  </View>
                </View>
                <Text style={[styles.overviewValue, { color: '#0D7C66' }]} numberOfLines={1}>
                  +{formatCurrency(monthlyTotalSavings)} <Text style={styles.overviewCurrency}>{currencySymbol}</Text>
                </Text>
              </Pressable>

              {/* 4. Transfers Card (Separate slot in expenses overview) */}
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setBreakdownType('transfer');
                  setBreakdownSearchQuery('');
                  setDetailedBreakdownVisible(true);
                }}
                style={({ pressed }) => [
                  styles.overviewCard, 
                  { 
                    shadowColor: '#6366F1', 
                    shadowOpacity: theme === 'dark' ? 0.25 : 0.08, 
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: 4 }
                  },
                  pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] }
                ]}
              >
                {Platform.OS === 'ios' && (
                  <BlurView intensity={theme === 'dark' ? 15 : 40} tint={theme === 'dark' ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
                )}
                <View style={styles.overviewRow}>
                  <View style={[styles.overviewIconWrap, { backgroundColor: '#6366F115' }]}>
                    <Ionicons name="swap-horizontal" size={16} color="#6366F1" />
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flex: 1 }}>
                    <Text style={styles.overviewLabel} numberOfLines={1}>
                      {loc('التحويلات', 'Transfers', 'കൈമാറ്റങ്ങൾ')}
                    </Text>
                    <Ionicons name="chevron-forward" size={10} color={colors.textTertiary} />
                  </View>
                </View>
                <Text style={[styles.overviewValue, { color: '#6366F1' }]} numberOfLines={1}>
                  {formatCurrency(monthlyTransfersOut)} <Text style={styles.overviewCurrency}>{currencySymbol}</Text>
                </Text>
              </Pressable>
            </View>

        {/* Donut Chart & Category Breakdown */}
        <DonutChart
          categoryStatsWithColors={categoryStatsWithColors}
          totalAmount={totalAmount}
          currencySymbol={currencySymbol}
          language={language}
          colors={colors}
          theme={theme}
          t={t}
          budgets={budgets}
        />

        {/* Smart Tags Analytics Section */}
        <TagBreakdown
          tagStats={tagStats}
          currencySymbol={currencySymbol}
          language={language}
          colors={colors}
        />

        {/* Daily Spending Bar Chart Section */}
        <BarChartMonthly
          dailyData={dailyData}
          maxDailyValue={maxDailyValue}
          colors={colors}
          theme={theme}
          t={t}
        />

        {/* Dedicated Premium Budgets Dashboard */}
        <View style={styles.budgetsSection}>
          <View style={styles.budgetsHeaderRow}>
            <Text style={styles.sectionTitle}>{loc('الميزانيات والحدود الذكية', 'Smart Budgets & Limits', 'ബജറ്റുകളും പരിധികളും')}</Text>
            <Pressable
              onPress={() => {
                Haptics.selectionAsync();
                setManageBudgetsVisible(true);
              }}
              style={styles.manageBudgetsBtn}
            >
              <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
              <Text style={styles.manageBudgetsBtnText}>{loc('إدارة', 'Manage', 'മാനേജ് ചെയ്യുക')}</Text>
            </Pressable>
          </View>

          {Object.keys(budgets).length === 0 ? (
            <Pressable 
              onPress={() => {
                Haptics.selectionAsync();
                setManageBudgetsVisible(true);
              }}
              style={styles.emptyBudgetCard}
            >
              <Ionicons name="wallet-outline" size={32} color={colors.primary} />
              <Text style={styles.emptyBudgetTitle}>
                {loc('لم تحدد أي ميزانية بعد', 'No Budgets Configured Yet', 'ബജറ്റുകളൊന്നും നിശ്ചയിച്ചിട്ടില്ല')}
              </Text>
              <Text style={styles.emptyBudgetSubtitle}>
                {loc('اضغط هنا لتحديد حد إنفاق شهري للفئات وتجنب الإسراف', 'Tap here to set monthly spending limits for categories and save money', 'ചെലവ് പരിധികൾ നിശ്ചയിക്കാൻ ഇവിടെ ടാപ്പ് ചെയ്യുക')}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.budgetsGrid}>
              {allExpenseCategories
                .filter(cat => budgets[cat.id] > 0)
                .map(cat => {
                  const limit = budgets[cat.id];
                  const catStat = categoryStats.find(s => s.category.id === cat.id);
                  const spent = catStat ? catStat.total : 0;
                  const percent = Math.min(100, (spent / limit) * 100);
                  const remaining = limit - spent;
                  const isOver = spent > limit;
                  const barColor = isOver ? colors.expense : (percent > 85 ? '#F59E0B' : cat.color);

                  return (
                    <View key={cat.id} style={styles.premiumBudgetCard}>
                      <View style={styles.budgetCardTop}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <View style={[styles.budgetIconWrap, { backgroundColor: cat.color + '15' }]}>
                            <MaterialIcons name={cat.icon as any} size={18} color={cat.color} />
                          </View>
                          <Text style={styles.budgetName}>{getCategoryName(cat.id, language)}</Text>
                        </View>
                        <Pressable
                          onPress={() => {
                            Haptics.selectionAsync();
                            setManageBudgetsVisible(true);
                          }}
                          hitSlop={12}
                        >
                          <Ionicons name="pencil" size={16} color={colors.textTertiary} />
                        </Pressable>
                      </View>

                      <View style={{ marginVertical: 8 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                          <Text style={styles.budgetAmountText}>
                            {formatCurrency(spent)} / {formatCurrency(limit)} {currencySymbol}
                          </Text>
                          <Text style={[styles.budgetPercentText, { color: barColor }]}>
                            {Math.round(percent)}%
                          </Text>
                        </View>
                        <View style={styles.budgetProgressBg}>
                          <View style={[styles.budgetProgressFill, { width: `${percent}%`, backgroundColor: barColor }]} />
                        </View>
                      </View>

                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={[styles.budgetRemainingText, isOver && { color: colors.expense, fontFamily: 'Cairo_700Bold' }]}>
                          {isOver 
                            ? loc(`⚠️ تجاوزت بـ ${formatCurrency(Math.abs(remaining))}`, `⚠️ Over by ${formatCurrency(Math.abs(remaining))}`, `⚠️ ${formatCurrency(Math.abs(remaining))} അധികമായി`)
                            : loc(`متبقي ${formatCurrency(remaining)}`, `${formatCurrency(remaining)} left`, `${formatCurrency(remaining)} ബാക്കി`)
                          }
                        </Text>
                      </View>
                    </View>
                  );
                })}
            </View>
          )}
        </View>
        </>
        )}
      </ScrollView>

      {/* Manage Budgets Modal */}
      <BudgetManagerModal
        visible={manageBudgetsVisible}
        onClose={() => setManageBudgetsVisible(false)}
        allExpenseCategories={allExpenseCategories}
        budgets={budgets}
        currencySymbol={currencySymbol}
        language={language}
        colors={colors}
        t={t}
        onSaveBudget={async (cat, limit) => {
          if (!selectedWallet) return;
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          if (limit > 0) {
            await setCategoryBudget(selectedWallet.id, cat.id, limit);
          } else {
            await removeCategoryBudget(selectedWallet.id, cat.id);
          }
          await loadBudgets();
        }}
      />

      {/* Detailed Net Worth & Solvency Interactive Modal */}
      <Modal visible={netWorthModalVisible} animationType="slide" transparent onRequestClose={() => setNetWorthModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <SafeAreaView style={[styles.modalSheet, { flex: 1, maxHeight: '90%' }]}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <Pressable onPress={() => setNetWorthModalVisible(false)} hitSlop={12} style={styles.closeBtn}>
                <Ionicons name="close" size={22} color={colors.text} />
              </Pressable>
              <Text style={styles.modalTitle}>
                {loc('تحليل ومسار صافي الملاءة', 'Net Worth & Solvency Breakdown', 'ആസ്തി വിശകലനവും വളർച്ചയും')}
              </Text>
              <View style={{ width: 32 }} />
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 16, gap: 16 }}>
              {/* Scope Switcher: Active Wallet vs Consolidated All Wallets */}
              <View style={{ flexDirection: 'row', backgroundColor: theme === 'dark' ? '#0F172A' : '#E2E8F0', borderRadius: 14, padding: 4, gap: 4 }}>
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync();
                    setNetWorthScope('current');
                  }}
                  style={{
                    flex: 1,
                    paddingVertical: 9,
                    borderRadius: 10,
                    alignItems: 'center',
                    backgroundColor: netWorthScope === 'current' ? (theme === 'dark' ? '#1E293B' : '#FFFFFF') : 'transparent',
                    shadowColor: '#000',
                    shadowOpacity: netWorthScope === 'current' ? 0.08 : 0,
                    shadowRadius: 4,
                  }}
                >
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: netWorthScope === 'current' ? colors.primary : colors.textSecondary }}>
                    💳 {loc(selectedWallet?.name || 'المحفظة الحالية', selectedWallet?.name || 'Active Wallet', selectedWallet?.name || 'സജീവ വാലറ്റ്')}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync();
                    setNetWorthScope('all');
                  }}
                  style={{
                    flex: 1,
                    paddingVertical: 9,
                    borderRadius: 10,
                    alignItems: 'center',
                    backgroundColor: netWorthScope === 'all' ? (theme === 'dark' ? '#1E293B' : '#FFFFFF') : 'transparent',
                    shadowColor: '#000',
                    shadowOpacity: netWorthScope === 'all' ? 0.08 : 0,
                    shadowRadius: 4,
                  }}
                >
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: netWorthScope === 'all' ? '#10B981' : colors.textSecondary }}>
                    🌐 {loc('الإجمالي الشامل (كل المحافظ)', 'Consolidated Total', 'എല്ലാ വാലറ്റുകളും ഉൾപ്പെടെ')}
                  </Text>
                </Pressable>
              </View>

              {/* Solvency Summary Card */}
              <View style={{ backgroundColor: theme === 'dark' ? '#0F172A' : '#F1F5F9', borderRadius: 20, padding: 16, borderWidth: 1, borderColor: colors.border, gap: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary, textAlign: 'left' }}>
                    {netWorthScope === 'all'
                      ? loc('صافي الملاءة الإجمالي الشامل', 'Consolidated Total Net Solvency', 'ആകെ അറ്റ ആസ്തി')
                      : loc('إجمالي الأصول والصافي الحالي', 'Current Net Solvency Assets', 'നിലവിലെ അറ്റ ആസ്തി')}
                  </Text>
                  {netWorthScope === 'all' && (
                    <View style={{ backgroundColor: '#10B98120', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 }}>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10, color: '#10B981' }}>
                        {loc(`${includedWallets.length} محافظ مشمولة`, `${includedWallets.length} Wallets`, `${includedWallets.length} വാലറ്റുകൾ ഉൾപ്പെടുത്തിയിട്ടുണ്ട്`)}
                      </Text>
                    </View>
                  )}
                </View>

                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 24, color: activeNetWorth >= 0 ? '#10B981' : '#EF4444', textAlign: 'left' }}>
                  {activeNetWorth >= 0 ? '+' : ''}{formatCurrency(activeNetWorth)} <Text style={{ fontSize: 14 }}>{currencySymbol}</Text>
                </Text>

                <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11, color: colors.textSecondary, textAlign: 'left' }}>
                  {netWorthScope === 'all'
                    ? loc(
                        `مسار الثروة المالي الشامل المجمع لكافة محافظك المشمولة بعد تحويل العملات.${excludedWallets.length > 0 ? ` (تم استبعاد: ${excludedWallets.map(w => w.name).join('، ')})` : ''}`,
                        `Consolidated financial trajectory across all included wallets with automatic currency conversions.${excludedWallets.length > 0 ? ` (Excluded: ${excludedWallets.map(w => w.name).join(', ')})` : ''}`,
                        `കറൻസി പരിവർത്തനങ്ങളോടെ ഉൾപ്പെടുത്തിയ എല്ലാ വാലറ്റുകളിലെയും സമ്പത്തിന്റെ സമഗ്രമായ വളർച്ചാ രേഖ.${excludedWallets.length > 0 ? ` (ഒഴിവാക്കിയവ: ${excludedWallets.map(w => w.name).join(', ')})` : ''}`
                      )
                    : loc(
                        `يعبر هذا الجراف عن التغيّر اليومي الفعلي لملاءتك المالية في محفظة "${selectedWallet?.name || 'الرئيسية'}" بناءً على مدفوعاتك ومقبوضاتك.`,
                        `This graph calculates the real daily trajectory of your solvency in "${selectedWallet?.name || 'Main Wallet'}".`,
                        `നിങ്ങളുടെ വരുമാനവും ചെലവും അടിസ്ഥാനമാക്കി "${selectedWallet?.name || 'പ്രധാന വാലറ്റ്'}"-ലെ യഥാർത്ഥ പ്രതിദിന ആസ്തി മാറ്റങ്ങൾ ഈ ഗ്രാഫ് കാണിക്കുന്നു.`
                      )}
                </Text>
              </View>

              {/* If Consolidated: Show Breakdown of Included vs Excluded Wallets */}
              {netWorthScope === 'all' && includedWallets.length > 0 && (
                <View style={{ backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF', borderRadius: 20, padding: 14, borderWidth: 1, borderColor: colors.border, gap: 8 }}>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.text, textAlign: 'left' }}>
                    {loc('💳 المحافظ المشمولة في الإجمالي', '💳 Included Wallets in Total', '💳 ഉൾപ്പെടുത്തിയ വാലറ്റുകൾ')}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {includedWallets.map(w => {
                      const wTxns = transactions.filter(t => t.walletId === w.id || (t.type === 'transfer' && t.toWalletId === w.id));
                      const inc = wTxns.filter(t => t.type === 'income' || (t.type === 'transfer' && t.toWalletId === w.id && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal')).reduce((s, t) => s + t.amount, 0);
                      const exp = wTxns.filter(t => (t.type === 'expense' || (t.type === 'transfer' && t.walletId === w.id)) && !t.isAtmWithdrawal && t.category !== 'atm_withdrawal').reduce((s, t) => s + t.amount, 0);
                      const bal = (w.initialBalance || 0) + inc - exp;
                      return (
                        <View
                          key={w.id}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            backgroundColor: theme === 'dark' ? '#1E293B' : '#F8FAFC',
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: w.color || colors.border,
                          }}
                        >
                          <MaterialIcons name={w.icon as any || 'account-balance-wallet'} size={14} color={w.color || colors.primary} />
                          <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 11, color: colors.text }}>{w.name}:</Text>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11, color: bal >= 0 ? colors.income : colors.expense }}>
                            {formatCurrency(bal)} {w.currency}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                  {excludedWallets.length > 0 && (
                    <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 10, color: '#F59E0B', textAlign: 'left', marginTop: 4 }}>
                      ⚠️ {loc(`محافظ مستبعدة حسب طلبك: ${excludedWallets.map(w => w.name).join('، ')}`, `Excluded wallets per your settings: ${excludedWallets.map(w => w.name).join(', ')}`, `ഒഴിവാക്കിയ വാലറ്റുകൾ: ${excludedWallets.map(w => w.name).join(', ')}`)}
                    </Text>
                  )}
                </View>
              )}

              {/* Full High-Resolution Scrollable Dynamic Net Worth Chart */}
              <View style={{ backgroundColor: theme === 'dark' ? '#0B132B' : '#FFFFFF', borderRadius: 20, padding: 16, borderWidth: 1, borderColor: colors.border, gap: 12 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13.5, color: colors.text, textAlign: 'left' }}>
                    {netWorthScope === 'all'
                      ? loc('📈 مسار الملاءة الكلي', '📈 Consolidated Trajectory', '📈 ആകെ ആസ്തി رേഖ')
                      : loc('📈 مسار صافي الثروة', '📈 Net Worth Trajectory', '📈 പ്രതിദിന ആസ്തി രേഖ')}
                  </Text>

                  {/* Time Range Pills: 1M / 3M / ALL */}
                  <View style={{ flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderRadius: 10, padding: 3, gap: 3, borderWidth: 1, borderColor: colors.border }}>
                    {(['1M', '3M', 'ALL'] as const).map((rng) => {
                      const active = netWorthChartRange === rng;
                      const lbl = rng === '1M'
                        ? loc('شهر', '1M', '1M')
                        : rng === '3M'
                        ? loc('3 شهور', '3M', '3M')
                        : loc('الكل', 'ALL', 'ALL');
                      return (
                        <Pressable
                          key={rng}
                          onPress={() => {
                            Haptics.selectionAsync();
                            setNetWorthChartRange(rng);
                          }}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 4,
                            borderRadius: 7,
                            backgroundColor: active ? '#10B981' : 'transparent',
                          }}
                        >
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10.5, color: active ? '#FFF' : colors.textSecondary }}>
                            {lbl}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {(() => {
                  const yAxisW = 62;
                  const visibleW = Math.max(220, SCREEN_WIDTH - 64 - yAxisW);
                  const totalPts = modalTrajectoryPoints.length;
                  const pointSpacing = 44;
                  const scrollableChartW = Math.max(visibleW, (Math.max(2, totalPts) - 1) * pointSpacing + 36);
                  const chartH = 165;
                  const fullSpark = generateSparklinePath(modalTrajectoryPoints, scrollableChartW - 24, chartH);
                  const selectedPt = selectedChartPointIndex !== null ? modalTrajectoryPoints[selectedChartPointIndex] : null;
                  const selectedCoord = selectedChartPointIndex !== null && fullSpark.coords ? fullSpark.coords[selectedChartPointIndex] : null;

                  const maxValStr = `${formatCurrency(fullSpark.actualMax, language)}`;
                  const midValStr = `${formatCurrency((fullSpark.actualMax + fullSpark.actualMin) / 2, language)}`;
                  const minValStr = `${formatCurrency(fullSpark.actualMin, language)}`;
                  const lastCoord = fullSpark.coords && fullSpark.coords.length > 0 ? fullSpark.coords[fullSpark.coords.length - 1] : null;

                  return (
                    <View style={{ gap: 10 }}>
                      {/* Active Selected Point Floating Tooltip / Banner with Daily Delta */}
                      {selectedPt && selectedCoord ? (
                        <View style={{
                          backgroundColor: theme === 'dark' ? '#0F172A' : '#F8FAFC',
                          borderRadius: 14,
                          paddingHorizontal: 14,
                          paddingVertical: 9,
                          borderWidth: 1.5,
                          borderColor: '#10B981',
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Ionicons name="calendar-outline" size={16} color="#10B981" />
                            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12.5, color: colors.text }}>
                              {selectedPt.label}
                            </Text>
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13.5, color: '#10B981' }}>
                              {selectedPt.netWorth >= 0 ? '+' : ''}{formatCurrency(selectedPt.netWorth, language)} {currencySymbol}
                            </Text>
                            {selectedPt.delta !== 0 && (
                              <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: selectedPt.delta > 0 ? '#10B981' : '#EF4444' }}>
                                {selectedPt.delta > 0 ? '▲ +' : '▼ '}{formatCurrency(selectedPt.delta, language)} {currencySymbol}
                              </Text>
                            )}
                          </View>
                        </View>
                      ) : (
                        <Text style={{ fontFamily: 'Cairo_400Regular', fontSize: 11, color: colors.textTertiary, textAlign: 'center' }}>
                          {loc('💡 اسحب يمين/يسار لاستعراض كامل المسار واضغط على أي نقطة للتفاصيل', '💡 Swipe left/right to pan & tap any point for details', '💡 ഗ്രാഫ് സ്വൈപ്പ് ചെയ്ത് ഏത് ദിവസവും ടാപ്പ് ചെയ്യുക')}
                        </Text>
                      )}

                      {/* Fixed Y-Axis + Horizontally Scrollable Graph Canvas */}
                      <View style={{ flexDirection: 'row', height: chartH + 34, direction: 'ltr' } as any}>
                        {/* Pinned Left Y-Axis */}
                        <View style={{ width: yAxisW, height: chartH + 34, justifyContent: 'space-between', paddingTop: 6, paddingBottom: 38, paddingRight: 6, borderRightWidth: 1, borderRightColor: colors.border }}>
                          <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 9, color: colors.textSecondary, textAlign: 'right' }} numberOfLines={1}>
                            {maxValStr}
                          </Text>
                          <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9, color: colors.textSecondary, textAlign: 'right' }} numberOfLines={1}>
                            {midValStr}
                          </Text>
                          <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 9, color: colors.textSecondary, textAlign: 'right' }} numberOfLines={1}>
                            {minValStr}
                          </Text>
                        </View>

                        {/* Scrollable Chart SVG */}
                        <ScrollView
                          ref={netWorthChartScrollRef}
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          bounces={false}
                          style={{ flex: 1 }}
                          contentContainerStyle={{ width: scrollableChartW }}
                        >
                          <Svg width={scrollableChartW} height={chartH + 34}>
                            <Defs>
                              <SvgGradient id="modalNetGrad" x1="0" y1="0" x2="0" y2="1">
                                <Stop offset="0" stopColor="#10B981" stopOpacity="0.45" />
                                <Stop offset="0.7" stopColor="#10B981" stopOpacity="0.08" />
                                <Stop offset="1" stopColor="#10B981" stopOpacity="0.0" />
                              </SvgGradient>
                            </Defs>

                            <G transform="translate(12, 0)">
                              {/* Horizontal Dotted Grid lines */}
                              <Path d={`M 0,14 L ${scrollableChartW - 24},14`} stroke={colors.borderLight} strokeDasharray="3 3" opacity={0.7} />
                              <Path d={`M 0,${chartH / 2} L ${scrollableChartW - 24},${chartH / 2}`} stroke={colors.borderLight} strokeDasharray="3 3" opacity={0.7} />
                              <Path d={`M 0,${chartH - 12} L ${scrollableChartW - 24},${chartH - 12}`} stroke={colors.borderLight} strokeDasharray="3 3" opacity={0.7} />

                              {/* Area Fill & Smooth Curve */}
                              <Path d={fullSpark.areaD} fill="url(#modalNetGrad)" />
                              <Path d={fullSpark.pathD} fill="none" stroke="#10B981" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />

                              {/* Subtle Dots on each data point */}
                              {fullSpark.coords && fullSpark.coords.map((c, idx) => (
                                <Circle
                                  key={`pt-${idx}`}
                                  cx={c.x}
                                  cy={c.y}
                                  r={idx === selectedChartPointIndex ? 5.5 : 3}
                                  fill={idx === selectedChartPointIndex ? '#10B981' : (theme === 'dark' ? '#0B132B' : '#FFFFFF')}
                                  stroke="#10B981"
                                  strokeWidth={idx === selectedChartPointIndex ? 2.5 : 1.8}
                                />
                              ))}

                              {/* Latest Value Pulse Beacon */}
                              {lastCoord && selectedChartPointIndex === null && (
                                <>
                                  <Circle cx={lastCoord.x} cy={lastCoord.y} r={9} fill="#10B981" opacity={0.25} />
                                  <Circle cx={lastCoord.x} cy={lastCoord.y} r={4.5} fill="#10B981" stroke="#FFFFFF" strokeWidth={2} />
                                </>
                              )}

                              {/* Active Selection Vertical Guideline */}
                              {selectedCoord && (
                                <>
                                  <Path d={`M ${selectedCoord.x},10 L ${selectedCoord.x},${chartH}`} stroke="#10B981" strokeWidth={1.5} strokeDasharray="3 3" />
                                  <Circle cx={selectedCoord.x} cy={selectedCoord.y} r={10} fill="#10B981" opacity={0.2} />
                                </>
                              )}

                              {/* Clean Non-Overlapping X-Axis Labels for EVERY point */}
                              {fullSpark.coords && fullSpark.coords.map((c, idx) => (
                                <SvgText
                                  key={`axis-${idx}`}
                                  x={c.x}
                                  y={chartH + 22}
                                  fontSize={9.5}
                                  fontFamily={idx === selectedChartPointIndex ? 'Cairo_700Bold' : 'Cairo_600SemiBold'}
                                  fill={idx === selectedChartPointIndex ? '#10B981' : colors.textSecondary}
                                  textAnchor="middle"
                                >
                                  {modalTrajectoryPoints[idx]?.shortLabel}
                                </SvgText>
                              ))}

                              {/* Generous Interactive Touch Targets */}
                              {fullSpark.coords && fullSpark.coords.map((c, i) => (
                                <Rect
                                  key={`touch-${i}`}
                                  x={Math.max(0, c.x - pointSpacing / 2)}
                                  y={0}
                                  width={pointSpacing}
                                  height={chartH + 34}
                                  fill="transparent"
                                  onPress={() => {
                                    Haptics.selectionAsync().catch(() => {});
                                    setSelectedChartPointIndex(i);
                                  }}
                                />
                              ))}
                            </G>
                          </Svg>
                        </ScrollView>
                      </View>
                    </View>
                  );
                })()}
              </View>

              {/* Financial Solvency Components Breakdown */}
              <View style={{ backgroundColor: theme === 'dark' ? '#0F172A' : '#FFFFFF', borderRadius: 20, padding: 16, borderWidth: 1, borderColor: colors.border, gap: 12 }}>
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 14, color: colors.text, textAlign: 'left' }}>
                  {netWorthScope === 'all'
                    ? loc('📑 تفاصيل الملاءة المجمعة الشاملة', '📑 Consolidated Components', '📑 ആകെ ആസ്തി ഘടകങ്ങൾ')
                    : loc('📑 مكونات وتفاصيل الملاءة', '📑 Solvency Components', '📑 ആസ്തി ഘടകങ്ങൾ')}
                </Text>

                <View style={{ gap: 10 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary }}>
                      {netWorthScope === 'all'
                        ? loc('إجمالي الأرصدة الافتتاحية للمحافظ', 'Total Initial Balances', 'ആകെ പ്രാരംഭ ബാലൻസ്')
                        : loc('رصيد المحفظة الافتتاحي', 'Initial Wallet Balance', 'പ്രാരംഭ വാലറ്റ് ബാലൻസ്')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.text }}>
                      {formatCurrency(activeInitialBalance)} {currencySymbol}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.income, flex: 1, paddingEnd: 8 }}>
                      {loc('الدخل التشغيلي (موحد)', 'Operational Income', 'പ്രവർത്തന വരുമാനം')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.income }}>
                      +{formatCurrency(activeSolvencyBreakdown.operationalIncome)} {currencySymbol}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                    <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.expense, flex: 1, paddingEnd: 8 }}>
                      {loc('المصاريف والتحويلات (موحد)', 'Expenses & Transfers', 'ചെലവുകളും കൈമാറ്റങ്ങളും')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.expense }}>
                      -{formatCurrency(activeSolvencyBreakdown.operationalOutflow)} {currencySymbol}
                    </Text>
                  </View>

                  {Math.abs(activeSolvencyBreakdown.roscaNetFlow) > 0.0005 && (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary, flex: 1, paddingEnd: 8 }}>
                        {loc('صافي حركة الجمعيات (المقبوض − المدفوع)', 'ROSCA Cash Flow (Received − Paid)', 'ചിട്ടി പണമിടപാട്')}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: activeSolvencyBreakdown.roscaNetFlow >= 0 ? colors.income : colors.expense }}>
                        {activeSolvencyBreakdown.roscaNetFlow >= 0 ? '+' : '-'}{formatCurrency(Math.abs(activeSolvencyBreakdown.roscaNetFlow))} {currencySymbol}
                      </Text>
                    </View>
                  )}

                  {Math.abs(activeSolvencyBreakdown.loansNetFlow) > 0.0005 && (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary, flex: 1, paddingEnd: 8 }}>
                        {loc('صافي حركة السلفيات والديون', 'Loans Cash Flow (Collected − Given)', 'കടം പണമിടപാട്')}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: activeSolvencyBreakdown.loansNetFlow >= 0 ? colors.income : colors.expense }}>
                        {activeSolvencyBreakdown.loansNetFlow >= 0 ? '+' : '-'}{formatCurrency(Math.abs(activeSolvencyBreakdown.loansNetFlow))} {currencySymbol}
                      </Text>
                    </View>
                  )}

                  {/* Calculated Cash Bank Balance Row */}
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight, backgroundColor: theme === 'dark' ? '#1E293B50' : '#F1F5F9', paddingHorizontal: 8, borderRadius: 8 }}>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 12, color: colors.text }}>
                      {netWorthScope === 'all'
                        ? loc('💳 الرصيد المتاح بالمحافظ المشمولة', '💳 Available Wallets Cash Balance', '💳 ലഭ്യമായ വാലറ്റ് ബാലൻസ്')
                        : loc('💳 الرصيد المتاح بالمحفظة (البنك)', '💳 Available Wallet Cash Balance', '💳 ലഭ്യമായ വാലറ്റ് ബാലൻസ്')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: (activeInitialBalance + activeAllTimeIncome - activeAllTimeExpense) >= 0 ? colors.income : colors.expense }}>
                      {formatCurrency(activeInitialBalance + activeAllTimeIncome - activeAllTimeExpense)} {currencySymbol}
                    </Text>
                  </View>

                  {totalSavedInGoals > 0 && (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.income }}>
                        {loc('الحصالات والأهداف الادخارية', 'Saved in Goals & Jars', 'സമ്പാദ്യ ലക്ഷ്യങ്ങളിലുള്ള തുക')}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.income }}>
                        +{formatCurrency(totalSavedInGoals)} {currencySymbol}
                      </Text>
                    </View>
                  )}

                  {totalJameyaSavings !== 0 && (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: totalJameyaSavings > 0 ? '#10B981' : colors.expense }}>
                        🤝 {totalJameyaSavings > 0
                          ? loc('صافي أصول الجمعيات', 'Jameya Net Asset', 'ചിട്ടി സമ്പാദ്യ ആസ്തി')
                          : loc('التزامات الجمعيات', 'Jameya Obligations', 'ചിട്ടി ബാധ്യതകൾ')}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: totalJameyaSavings > 0 ? '#10B981' : colors.expense }}>
                        {totalJameyaSavings > 0 ? '+' : '-'}{formatCurrency(Math.abs(totalJameyaSavings))} {currencySymbol}
                      </Text>
                    </View>
                  )}

                  {totalLoansOwedToMe > 0 && (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.income }}>
                        {loc('قروض مستردة (لي)', 'Loans Owed to Me', 'ലഭിക്കാനുള്ള കടങ്ങൾ')}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.income }}>
                        +{formatCurrency(totalLoansOwedToMe)} {currencySymbol}
                      </Text>
                    </View>
                  )}

                  {totalDebtsOwedByMe > 0 && (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}>
                      <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.expense }}>
                        {loc('ديون مستحقة (عليّ)', 'Debts Owed by Me', 'നൽകാനുള്ള കടങ്ങൾ')}
                      </Text>
                      <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: colors.expense }}>
                        -{formatCurrency(totalDebtsOwedByMe)} {currencySymbol}
                      </Text>
                    </View>
                  )}

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, backgroundColor: '#10B98115', paddingHorizontal: 12, borderRadius: 12 }}>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: '#10B981' }}>
                      {loc('إجمالي صافي الملاءة الشاملة', 'Total Net Solvency Assets', 'ആകെ അറ്റ ആസ്തി')}
                    </Text>
                    <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 15, color: '#10B981' }}>
                      {formatCurrency(activeNetWorth)} {currencySymbol}
                    </Text>
                  </View>
                </View>
              </View>
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>

      {/* Monthly Financial Digest Modal */}
      <MonthlyDigestModal
        visible={isMonthlyDigestOpen}
        transactions={walletTransactions}
        selectedWallet={selectedWallet}
        currencySymbol={currencySymbol}
        language={language as 'ar' | 'en'}
        onClose={() => setIsMonthlyDigestOpen(false)}
      />

      {/* Interactive Detailed Breakdown Modal (Drill-down for Income, Expense & ROSCA) */}
      <MonthlyBreakdownModal
        visible={detailedBreakdownVisible}
        onClose={() => setDetailedBreakdownVisible(false)}
        breakdownType={breakdownType}
        setBreakdownType={setBreakdownType}
        viewMonth={viewMonth}
        monthlyTransactions={activeTransactions}
        periodLabel={
          scope === 'monthly'
            ? `${t.months[viewMonth]} ${currentYear}`
            : loc(`عام ${currentYear}`, `Year ${currentYear}`, `${currentYear}`)
        }
        selectedWallet={selectedWallet}
        wallets={wallets}
        currencySymbol={currencySymbol}
        colors={colors}
        theme={theme}
        styles={styles}
        t={t}
        language={language}
        loc={loc}
      />
    </LinearGradient>
  );
}

