import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  FlatList,
  Modal,
  Alert,
} from 'react-native';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '@/lib/ThemeContext';
import { useLanguage } from '@/lib/LanguageContext';
import { useTransactions } from '@/lib/TransactionContext';
import { generateFinancialRecommendations, Recommendation } from '@/lib/aiAdvisor';
import { getSmartResponse, generateSuggestedQuestions, FinancialContext } from '@/lib/smartAdvisor';
import { getBudgetsForWallet } from '@/lib/budgetStorage';
import { calculateOperationalCashflow } from '@/lib/financialEngine';
import { askGeminiAdvisor } from '@/lib/geminiAdvisorClient';
import { getAiQuotaStatus, consumeAiQuota, AiQuotaStatus, FREE_MONTHLY_AI_LIMIT, PLUS_MONTHLY_AI_LIMIT } from '@/lib/aiQuota';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
  source?: 'gemini' | 'offline';
}

export default function AIAdvisorScreen() {
  const { colors, theme } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const { language, t } = useLanguage();
  const { transactions, wallets, selectedWallet, totalIncome, totalExpense, allTimeIncome, allTimeExpense, getWalletTotalBalance, currencySymbol } = useTransactions();

  // Real available wallet cash balance (NOT this month's net delta!)
  const realCashBalance = useMemo(() => {
    if (selectedWallet) {
      return getWalletTotalBalance(selectedWallet.id);
    }
    return allTimeIncome - allTimeExpense;
  }, [selectedWallet, getWalletTotalBalance, allTimeIncome, allTimeExpense]);

  const chatStorageKey = `@mizan_ai_chat_v1_${selectedWallet?.id || 'all'}`;
  
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [botLoading, setBotLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'tips' | 'chat'>('tips');
  const [budgets, setBudgets] = useState<Record<string, number>>({});
  const [suggestedQuestions, setSuggestedQuestions] = useState<{ textAr: string; textEn: string }[]>([]);
  const [quota, setQuota] = useState<AiQuotaStatus | null>(null);
  const [upgradeModalVisible, setUpgradeModalVisible] = useState(false);
  const [upgradeConfirmedNotice, setUpgradeConfirmedNotice] = useState(false);
  const [pendingOfflineQuestion, setPendingOfflineQuestion] = useState<string | null>(null);

  const flatListRef = useRef<FlatList>(null);

  // Build financial context for the smart advisor
  const buildContext = (): FinancialContext => ({
    transactions,
    wallets,
    selectedWallet,
    budgets,
    totalIncome,
    totalExpense,
    balance: realCashBalance,
    currencySymbol,
    language: language as 'ar' | 'en',
  });

  const getInitialWelcomeMessage = (): ChatMessage => ({
    id: 'init',
    role: 'assistant',
    text: language === 'ar'
      ? `مرحباً بك! أنا مستشارك المالي الذكي 🤖. لقد قمت بتحليل محفظتك ونفقاتك الأخيرة، وجاهز للإجابة على أي استفسارات تخص ميزانيتك، أو تقديم خطط توفير مخصصة. كيف يمكنني مساعدتك اليوم؟`
      : `Hello! I am your AI Financial Advisor 🤖. I have analyzed your wallets and recent transactions and I am ready to help you plan your savings, cut expenses, or answer budget questions. How can I help you today?`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });

  const handleClearChat = async () => {
    Haptics.selectionAsync().catch(() => {});
    const initial = [getInitialWelcomeMessage()];
    setChatMessages(initial);
    try {
      await AsyncStorage.removeItem(chatStorageKey);
    } catch {}
  };

  // Load recommendations, budgets, and initial chat message on mount
  useEffect(() => {
    // Load budgets & AI quota
    async function loadBudgetsAndQuota() {
      if (selectedWallet) {
        const b = await getBudgetsForWallet(selectedWallet.id);
        setBudgets(b);
      }
      const q = await getAiQuotaStatus();
      setQuota(q);
    }
    loadBudgetsAndQuota();

    // 1. Calculate active wallet operational performance (unified via financialEngine)
    const walletTxns = selectedWallet
      ? transactions.filter(t => t.walletId === selectedWallet.id || (t.type === 'transfer' && t.toWalletId === selectedWallet.id))
      : transactions;
    const { income, net: walletBalance } = calculateOperationalCashflow(walletTxns, selectedWallet?.id);
    
    // We can assume health score is based on savings ratio or forecast
    const health = walletBalance > 0 ? Math.min(100, Math.floor((walletBalance / (income || 1)) * 200)) : 30;

    const recs = generateFinancialRecommendations(transactions, selectedWallet || wallets[0] || null, health);
    setRecommendations(recs);

    // Generate suggested questions
    const ctx = buildContext();
    setSuggestedQuestions(generateSuggestedQuestions(ctx));

    // Load persisted chat history for this wallet (or initialize welcome message)
    async function loadPersistedChat() {
      try {
        const saved = await AsyncStorage.getItem(chatStorageKey);
        if (saved) {
          const parsed: ChatMessage[] = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setChatMessages(parsed);
            return;
          }
        }
      } catch {}
      setChatMessages([getInitialWelcomeMessage()]);
    }
    loadPersistedChat();
  }, [selectedWallet, transactions, language, chatStorageKey]);

  const handleSendMessage = async (textToSend?: string, forceOffline: boolean = false) => {
    const messageText = (textToSend || chatInput).trim();
    if (!messageText) return;

    // Check monthly Gemini AI quota before calling Gemini
    const currentQuota = await getAiQuotaStatus();
    setQuota(currentQuota);

    if (!forceOffline && currentQuota.isExhausted) {
      setPendingOfflineQuestion(messageText);
      setUpgradeModalVisible(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
    }

    const userMsg: ChatMessage = {
      id: Math.random().toString(),
      role: 'user',
      text: messageText,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const historySnapshot = chatMessages
      .filter((m) => m.id !== 'init')
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setChatMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setBotLoading(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    try {
      let answer = '';
      let source: 'gemini' | 'offline' = 'offline';

      if (!forceOffline) {
        const geminiRes = await askGeminiAdvisor({
          question: messageText,
          language: (language === 'ar' ? 'ar' : 'en'),
          transactions,
          selectedWallet,
          cashBalance: realCashBalance,
          budgets,
          history: historySnapshot,
        });

        if (geminiRes.ok && geminiRes.reply) {
          answer = geminiRes.reply;
          source = 'gemini';
          const updatedQuota = await consumeAiQuota();
          setQuota(updatedQuota);
        }
      }

      if (!answer) {
        // Graceful offline fallback (does NOT consume monthly Gemini quota)
        answer = getSmartResponse(messageText, buildContext());
        source = 'offline';
      }

      const botMsg: ChatMessage = {
        id: Math.random().toString(),
        role: 'assistant',
        text: answer,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        source,
      };

      setChatMessages((prev) => {
        const next = [...prev, botMsg].slice(-30);
        AsyncStorage.setItem(chatStorageKey, JSON.stringify(next)).catch(() => {});
        return next;
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (e) {
      console.error('AI response error:', e);
    } finally {
      setBotLoading(false);
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }
  };

  const renderRecommendation = ({ item }: { item: Recommendation }) => {
    const getIcon = () => {
      switch (item.type) {
        case 'warning': return 'warning-outline';
        case 'saving': return 'wallet-outline';
        case 'investment': return 'trending-up-outline';
        default: return 'bulb-outline';
      }
    };

    const getColor = () => {
      switch (item.type) {
        case 'warning': return colors.expense;
        case 'saving': return colors.primary;
        case 'investment': return colors.accent;
        default: return colors.primary;
      }
    };

    return (
      <View style={styles.recCard}>
        <View style={styles.recHeader}>
          <View style={[styles.recIconWrap, { backgroundColor: getColor() + '15' }]}>
            <Ionicons name={getIcon()} size={20} color={getColor()} />
          </View>
          <Text style={styles.recTitle}>
            {language === 'ar' ? item.titleAr : item.titleEn}
          </Text>
        </View>
        <Text style={styles.recMessage}>
          {language === 'ar' ? item.messageAr : item.messageEn}
        </Text>
        <View style={styles.recFooter}>
          <Text style={styles.impactText}>
            {language === 'ar' ? `الأهمية: ${item.impactScore}/10` : `Impact: ${item.impactScore}/10`}
          </Text>
        </View>
      </View>
    );
  };

  const renderChatItem = ({ item }: { item: ChatMessage }) => {
    const isBot = item.role === 'assistant';
    return (
      <View style={[
        styles.chatBubbleContainer,
        isBot ? styles.bubbleLeft : styles.bubbleRight
      ]}>
        <View style={[
          styles.chatBubble,
          isBot ? styles.botBubble : styles.userBubble
        ]}>
          <Text style={[
            styles.chatText,
            isBot ? styles.botChatText : styles.userChatText
          ]}>
            {item.text}
          </Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, gap: 8 }}>
            {isBot && item.source ? (
              <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 9, color: item.source === 'gemini' ? '#10B981' : colors.textTertiary }}>
                {item.source === 'gemini'
                  ? '✨ Gemini AI'
                  : (language === 'ar' ? '⚡ تحليل محلي' : '⚡ Offline Smart')}
              </Text>
            ) : <View />}
            <Text style={styles.chatTime}>{item.time}</Text>
          </View>
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      style={styles.container}
    >
      {/* Top Header */}
      <View style={styles.headerBar}>
        <Pressable
          onPress={() => {
            Haptics.selectionAsync();
            router.back();
          }}
          style={styles.backBtn}
        >
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <View style={{ alignItems: 'center' }}>
          <Text style={styles.headerTitle}>
            {language === 'ar' ? 'المستشار المالي الذكي' : 'AI Financial Advisor'}
          </Text>
          <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 10, color: colors.primary, marginTop: -2 }}>
            {selectedWallet 
              ? (language === 'ar' ? `محفظة: ${selectedWallet.name}` : `Wallet: ${selectedWallet.name}`)
              : (language === 'ar' ? 'إجمالي المحافظ الموحدة' : 'All Wallets Consolidated')
            }
          </Text>
        </View>
        {activeTab === 'chat' && chatMessages.length > 1 ? (
          <Pressable onPress={handleClearChat} style={styles.backBtn} hitSlop={10}>
            <Ionicons name="trash-outline" size={20} color={colors.textSecondary} />
          </Pressable>
        ) : (
          <View style={{ width: 44 }} />
        )}
      </View>

      {/* Tabs */}
      <View style={styles.tabContainer}>
        <Pressable
          onPress={() => {
            Haptics.selectionAsync();
            setActiveTab('tips');
          }}
          style={[styles.tabBtn, activeTab === 'tips' && styles.tabBtnActive]}
        >
          <Ionicons name="bulb-outline" size={18} color={activeTab === 'tips' ? '#FFF' : colors.textSecondary} />
          <Text style={[styles.tabText, activeTab === 'tips' && styles.tabTextActive]}>
            {language === 'ar' ? 'نصائح ذكية' : 'Smart Tips'}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => {
            Haptics.selectionAsync();
            setActiveTab('chat');
          }}
          style={[styles.tabBtn, activeTab === 'chat' && styles.tabBtnActive]}
        >
          <Ionicons name="chatbubbles-outline" size={18} color={activeTab === 'chat' ? '#FFF' : colors.textSecondary} />
          <Text style={[styles.tabText, activeTab === 'chat' && styles.tabTextActive]}>
            {language === 'ar' ? 'محادثة المستشار' : 'Chat with AI'}
          </Text>
        </Pressable>
      </View>

      {/* Tab Contents */}
      {activeTab === 'tips' ? (
        <FlatList
          data={recommendations}
          keyExtractor={(item) => item.id}
          renderItem={renderRecommendation}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="sparkles-outline" size={48} color={colors.textTertiary} />
              <Text style={styles.emptyText}>
                {language === 'ar'
                  ? 'لا توجد توصيات كافية حالياً. سجل بضع معاملات لرؤية النصائح!'
                  : 'Not enough financial data yet. Log a few transactions to see advice!'}
              </Text>
            </View>
          }
        />
      ) : (
        <View style={styles.chatSection}>
          {/* Monthly Gemini AI Quota Bar */}
          {quota && (
            <Pressable
              onPress={() => setUpgradeModalVisible(true)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginHorizontal: 16,
                marginTop: 10,
                marginBottom: 4,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 12,
                backgroundColor: quota.isExhausted ? '#EF444418' : colors.surface,
                borderWidth: 1,
                borderColor: quota.isExhausted ? '#EF444455' : colors.border,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons
                  name={quota.tier === 'plus' ? 'diamond' : 'sparkles'}
                  size={15}
                  color={quota.isExhausted ? '#EF4444' : '#10B981'}
                />
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 11.5, color: quota.isExhausted ? '#EF4444' : colors.text }}>
                  {quota.tier === 'plus'
                    ? (language === 'ar' ? `ميزان Plus • متبقي ${quota.remaining} رسالة` : `Mizan Plus • ${quota.remaining} left`)
                    : quota.isExhausted
                    ? (language === 'ar' ? `انتهى رصيدك المجاني هذا الشهر (0 / ${quota.limit})` : `Free monthly limit reached (0 / ${quota.limit})`)
                    : (language === 'ar'
                        ? `رصيد Gemini المجاني: ${quota.remaining} / ${quota.limit} هذا الشهر`
                        : `Free Gemini AI: ${quota.remaining} / ${quota.limit} left this month`)}
                </Text>
              </View>
              {quota.tier !== 'plus' && (
                <View style={{ backgroundColor: '#10B98122', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 }}>
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 10, color: '#10B981' }}>
                    {language === 'ar' ? 'ترقية Plus' : 'Upgrade'}
                  </Text>
                </View>
              )}
            </Pressable>
          )}

          {/* Suggested Questions */}
          {chatMessages.length <= 1 && suggestedQuestions.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.suggestionsRow} contentContainerStyle={styles.suggestionsContent}>
              {suggestedQuestions.map((sq, idx) => (
                <Pressable
                  key={idx}
                  style={({ pressed }) => [styles.suggestionChip, pressed && { opacity: 0.7 }]}
                  onPress={() => handleSendMessage(language === 'ar' ? sq.textAr : sq.textEn)}
                >
                  <Text style={styles.suggestionText}>
                    {language === 'ar' ? sq.textAr : sq.textEn}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          <FlatList
            ref={flatListRef}
            data={chatMessages}
            keyExtractor={(item) => item.id}
            renderItem={renderChatItem}
            contentContainerStyle={styles.chatListContent}
            showsVerticalScrollIndicator={false}
            ListFooterComponent={
              botLoading ? (
                <View style={styles.botLoadingBubble}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={styles.botLoadingText}>
                    {language === 'ar' ? 'يحلل بياناتك...' : 'Analyzing your data...'}
                  </Text>
                </View>
              ) : null
            }
          />

          {/* Bottom Chat Input */}
          <View style={styles.chatInputWrapper}>
            <TextInput
              style={[styles.chatInput, language === 'ar' ? styles.chatInputAr : styles.chatInputEn]}
              placeholder={language === 'ar' ? 'اسأل المستشار المالي... (مثال: هل أقدر أشتري آيفون؟)' : 'Ask AI Advisor... (e.g. Can I afford an iPhone?)'}
              placeholderTextColor={colors.textTertiary}
              value={chatInput}
              onChangeText={setChatInput}
              onSubmitEditing={() => handleSendMessage()}
              returnKeyType="send"
            />
            <Pressable
              onPress={() => handleSendMessage()}
              style={({ pressed }) => [
                styles.sendBtn,
                { backgroundColor: pressed ? colors.primaryDark : colors.primary }
              ]}
            >
              <Ionicons name="send" size={18} color="#FFF" />
            </Pressable>
          </View>
        </View>
      )}

      {/* Mizan Plus Upgrade / Quota Paywall Modal */}
      <Modal
        visible={upgradeModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setUpgradeModalVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: colors.surface, borderRadius: 22, padding: 20, borderWidth: 1, borderColor: colors.border, gap: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="diamond" size={22} color="#10B981" />
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 17, color: colors.text }}>
                  {language === 'ar' ? 'ميزان Plus (Mizan Plus)' : 'Upgrade to Mizan Plus'}
                </Text>
              </View>
              <Pressable onPress={() => setUpgradeModalVisible(false)} hitSlop={12}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>

            <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 13, color: colors.textSecondary, lineHeight: 20 }}>
              {quota?.isExhausted
                ? (language === 'ar'
                    ? `استخدمت جميع رسائل Gemini AI المجانية لهذا الشهر (${FREE_MONTHLY_AI_LIMIT}/${FREE_MONTHLY_AI_LIMIT}). اشترك في ميزان Plus للحصول على ${PLUS_MONTHLY_AI_LIMIT} استشارة ذكية شهرياً وميزات احترافية:`
                    : `You used all ${FREE_MONTHLY_AI_LIMIT} free Gemini AI questions this month. Upgrade to Mizan Plus for ${PLUS_MONTHLY_AI_LIMIT} monthly AI consultations and pro features:`)
                : (language === 'ar'
                    ? `احصل على ${PLUS_MONTHLY_AI_LIMIT} استشارة شهرية مع مستشار Gemini AI الذكي، مسح الفواتير بالذكاء الاصطناعي، ومحافظ وجمعيات غير محدودة.`
                    : `Unlock ${PLUS_MONTHLY_AI_LIMIT} monthly Gemini AI consultations, AI receipt scanning, and unlimited wallets & ROSCA circles.`)}
            </Text>

            <View style={{ backgroundColor: colors.background, borderRadius: 14, padding: 12, gap: 6, borderWidth: 1, borderColor: colors.border }}>
              <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.text }}>
                ✅ {language === 'ar' ? `${PLUS_MONTHLY_AI_LIMIT} سؤال شهري مع مستشار Gemini AI` : `${PLUS_MONTHLY_AI_LIMIT} Gemini AI advisor questions / month`}
              </Text>
              <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.text }}>
                ✅ {language === 'ar' ? 'تحليل استباقي للميزانية وتنبيهات قبل تجاوز الحد' : 'Proactive budget alerts & monthly AI digest'}
              </Text>
              <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.text }}>
                ✅ {language === 'ar' ? 'دعم أولوية وتقارير PDF تنفيذية متقدمة' : 'Priority support & executive PDF reports'}
              </Text>
            </View>

            {upgradeConfirmedNotice ? (
              <View style={{ backgroundColor: '#10B98118', borderColor: '#10B98155', borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 }}>
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: '#10B981' }}>
                  🎉 {language === 'ar' ? 'قريباً جداً في النسخة القادمة!' : 'Launching Very Soon!'}
                </Text>
                <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.text, lineHeight: 19 }}>
                  {language === 'ar'
                    ? 'جاري ربط اشتراكات ميزان Plus عبر Google Play و App Store. تم تسجيل اهتمامك وستحصل على إشعار فور التفعيل!'
                    : 'Mizan Plus subscriptions via Google Play & App Store are launching in the next release. You will be notified as soon as it goes live!'}
                </Text>
                <Pressable
                  onPress={() => {
                    setUpgradeConfirmedNotice(false);
                    setUpgradeModalVisible(false);
                  }}
                  style={{ backgroundColor: '#10B981', paddingVertical: 10, borderRadius: 12, alignItems: 'center', marginTop: 4 }}
                >
                  <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 13, color: '#FFFFFF' }}>
                    {language === 'ar' ? 'حسناً' : 'Got it'}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                onPress={() => {
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                  setUpgradeConfirmedNotice(true);
                }}
                style={{ backgroundColor: '#10B981', paddingVertical: 12, borderRadius: 14, alignItems: 'center' }}
              >
                <Text style={{ fontFamily: 'Cairo_700Bold', fontSize: 14, color: '#FFFFFF' }}>
                  {language === 'ar' ? '✨ اشترك في ميزان Plus' : '✨ Upgrade to Mizan Plus'}
                </Text>
              </Pressable>
            )}

            {pendingOfflineQuestion && (
              <Pressable
                onPress={() => {
                  const q = pendingOfflineQuestion;
                  setPendingOfflineQuestion(null);
                  setUpgradeModalVisible(false);
                  handleSendMessage(q, true);
                }}
                style={{ paddingVertical: 10, borderRadius: 12, alignItems: 'center', backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border }}
              >
                <Text style={{ fontFamily: 'Cairo_600SemiBold', fontSize: 12, color: colors.textSecondary }}>
                  {language === 'ar' ? '⚡ اسأل بالوضع المحلي المجاني الآن' : '⚡ Ask using Free Offline Mode'}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 50 : 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: 'Cairo_700Bold',
    fontSize: 16,
    color: '#FFF',
  },
  tabContainer: {
    flexDirection: 'row',
    margin: 16,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 4,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 8,
    gap: 8,
  },
  tabBtnActive: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 13,
    color: colors.textSecondary,
  },
  tabTextActive: {
    color: '#FFF',
  },
  listContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 16,
  },
  recCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.04)',
    elevation: 2,
  },
  recHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8,
  },
  recIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  recTitle: {
    fontFamily: 'Cairo_700Bold',
    fontSize: 14,
    color: '#FFF',
    flex: 1,
  },
  recMessage: {
    fontFamily: 'Cairo_400Regular',
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 18,
    textAlign: 'left',
  },
  recFooter: {
    marginTop: 12,
    alignItems: 'flex-end',
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingTop: 8,
  },
  impactText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 10,
    color: colors.primary,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 80,
    gap: 12,
  },
  emptyText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 12,
    color: colors.textTertiary,
    textAlign: 'center',
    paddingHorizontal: 40,
  },
  chatSection: {
    flex: 1,
  },
  suggestionsRow: {
    maxHeight: 44,
    paddingVertical: 0,
  },
  suggestionsContent: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  suggestionChip: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  suggestionText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 11,
    color: colors.primary,
  },
  chatListContent: {
    padding: 16,
    paddingBottom: 80,
    gap: 16,
  },
  chatBubbleContainer: {
    flexDirection: 'row',
    width: '100%',
  },
  bubbleLeft: {
    justifyContent: 'flex-start',
  },
  bubbleRight: {
    justifyContent: 'flex-end',
  },
  chatBubble: {
    maxWidth: '80%',
    padding: 12,
    borderRadius: 16,
  },
  botBubble: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 4,
  },
  userBubble: {
    backgroundColor: colors.primary,
    borderBottomRightRadius: 4,
  },
  chatText: {
    fontFamily: 'Cairo_400Regular',
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'left',
  },
  botChatText: {
    color: '#FFF',
  },
  userChatText: {
    color: '#FFF',
  },
  chatTime: {
    fontSize: 9,
    color: colors.textTertiary,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  botLoadingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    padding: 12,
    borderRadius: 16,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.border,
  },
  botLoadingText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 11,
    color: colors.textSecondary,
  },
  chatInputWrapper: {
    flexDirection: 'row',
    padding: 12,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderColor: colors.border,
    gap: 8,
    alignItems: 'center',
  },
  chatInput: {
    flex: 1,
    height: 44,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 12,
    paddingHorizontal: 12,
    fontFamily: 'Cairo_400Regular',
    fontSize: 13,
    color: '#FFF',
    borderWidth: 1,
    borderColor: colors.border,
  },
  chatInputAr: {
    textAlign: 'right',
  },
  chatInputEn: {
    textAlign: 'left',
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
