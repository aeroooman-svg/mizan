import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const REVIEW_STATE_KEY = '@mizan_store_review_v1';
const MIN_ACTIONS_BEFORE_PROMPT = 5;
const COOLDOWN_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface ReviewState {
  actionCount: number;
  lastPromptedAt: number | null;
}

async function loadReviewState(): Promise<ReviewState> {
  try {
    const raw = await AsyncStorage.getItem(REVIEW_STATE_KEY);
    if (!raw) return { actionCount: 0, lastPromptedAt: null };
    const parsed = JSON.parse(raw);
    return {
      actionCount: typeof parsed.actionCount === 'number' ? parsed.actionCount : 0,
      lastPromptedAt: typeof parsed.lastPromptedAt === 'number' ? parsed.lastPromptedAt : null,
    };
  } catch {
    return { actionCount: 0, lastPromptedAt: null };
  }
}

async function saveReviewState(state: ReviewState): Promise<void> {
  try {
    await AsyncStorage.setItem(REVIEW_STATE_KEY, JSON.stringify(state));
  } catch {
    // Non-critical
  }
}

/**
 * Records a successful user action (e.g., adding a transaction) and triggers
 * the native Google Play / App Store In-App Review sheet when the user is
 * engaged (>= 5 logged transactions) and hasn't been prompted in 90 days.
 */
export async function maybePromptStoreReview(): Promise<void> {
  if (Platform.OS === 'web') return;

  try {
    const state = await loadReviewState();
    const nextCount = state.actionCount + 1;
    const now = Date.now();

    const cooldownElapsed =
      state.lastPromptedAt === null || now - state.lastPromptedAt >= COOLDOWN_DAYS * MS_PER_DAY;

    if (nextCount < MIN_ACTIONS_BEFORE_PROMPT || !cooldownElapsed) {
      await saveReviewState({ ...state, actionCount: nextCount });
      return;
    }

    const StoreReview = await import('expo-store-review');
    const [isAvailable, hasAction] = await Promise.all([
      StoreReview.isAvailableAsync(),
      StoreReview.hasAction(),
    ]);

    if (!isAvailable || !hasAction) {
      await saveReviewState({ ...state, actionCount: nextCount });
      return;
    }

    // Persist timestamp before showing sheet so rapid actions don't double-prompt
    await saveReviewState({ actionCount: nextCount, lastPromptedAt: now });

    // Slight delay so the user sees their saved transaction first
    setTimeout(() => {
      StoreReview.requestReview().catch(() => {});
    }, 1200);
  } catch {
    // Never interrupt transaction flow
  }
}
