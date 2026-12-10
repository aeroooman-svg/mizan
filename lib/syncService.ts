import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiRequest } from './query-client';
import { Wallet, Transaction } from './storage';
import { supabaseGet, supabaseUpsert } from './supabaseClient';
import { AUTH_TOKEN_KEY } from './supabaseAuth';

const TRANSACTIONS_KEY = '@mizan_transactions';
const LEGACY_TRANSACTIONS_KEY = '@masarif_transactions';
const WALLETS_KEY = '@mizan_wallets';
const LEGACY_WALLETS_KEY = '@masarif_wallets';
const USER_ID_KEY = '@mizan_user_id';
const LEGACY_USER_ID_KEY = '@masarif_user_id';
const LAST_SYNC_KEY = '@mizan_last_sync_time';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SyncState = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncData {
  wallets: Wallet[];
  transactions: Transaction[];
}

type SyncListener = (state: SyncState, lastSyncTime: string | null) => void;

let currentSyncState: SyncState = 'idle';
let lastSyncTime: string | null = null;
const syncListeners: Set<SyncListener> = new Set();

export function subscribeSyncStatus(listener: SyncListener): () => void {
  syncListeners.add(listener);
  listener(currentSyncState, lastSyncTime);
  return () => syncListeners.delete(listener);
}

function updateSyncState(newState: SyncState) {
  currentSyncState = newState;
  syncListeners.forEach(listener => listener(currentSyncState, lastSyncTime));
}

export async function syncWithCloud(): Promise<SyncData | null> {
  try {
    const userId = (await AsyncStorage.getItem(USER_ID_KEY)) || (await AsyncStorage.getItem(LEGACY_USER_ID_KEY));
    if (!userId) {
      updateSyncState('idle');
      return null; // Local-only mode
    }

    updateSyncState('syncing');

    // 1. Load local data with fallback
    let localWalletsData = await AsyncStorage.getItem(WALLETS_KEY);
    if (!localWalletsData) {
      localWalletsData = await AsyncStorage.getItem(LEGACY_WALLETS_KEY);
    }
    let localTxnsData = await AsyncStorage.getItem(TRANSACTIONS_KEY);
    if (!localTxnsData) {
      localTxnsData = await AsyncStorage.getItem(LEGACY_TRANSACTIONS_KEY);
    }

    const localWallets: Wallet[] = localWalletsData ? JSON.parse(localWalletsData) : [];
    const localTxns: Transaction[] = localTxnsData ? JSON.parse(localTxnsData) : [];

    let mergedWallets = [...localWallets];
    let mergedTxns = [...localTxns];

    // 2. Try Primary Server API first (only when a custom backend domain is configured)
    if (process.env.EXPO_PUBLIC_DOMAIN) {
      try {
        const response = await apiRequest('POST', '/api/sync', {
          wallets: localWallets,
          transactions: localTxns,
        });

        if (response.ok) {
          const mergedData: SyncData = await response.json();
          if (mergedData && Array.isArray(mergedData.wallets) && Array.isArray(mergedData.transactions)) {
            await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(mergedData.wallets));
            await AsyncStorage.setItem(TRANSACTIONS_KEY, JSON.stringify(mergedData.transactions));
            const nowStr = new Date().toISOString();
            lastSyncTime = nowStr;
            await AsyncStorage.setItem(LAST_SYNC_KEY, nowStr);
            updateSyncState('synced');
            return mergedData;
          }
        }
      } catch (apiErr) {
        console.warn('Primary server API sync unavailable, using authenticated Supabase sync:', apiErr);
      }
    }

    // 3. Authenticated Supabase Cloud Sync (Protected by Row Level Security: auth.uid() = user_id)
    const accessToken = await AsyncStorage.getItem(AUTH_TOKEN_KEY);
    if (!accessToken || !UUID_REGEX.test(userId)) {
      // Local/guest user without an authenticated Supabase JWT: keep data strictly local (never upload publicly)
      updateSyncState('idle');
      return { wallets: mergedWallets, transactions: mergedTxns };
    }

    // A. Fetch remote data owned by this authenticated user
    let remoteFetched = false;
    try {
      const rows = await supabaseGet<{ wallets: Wallet[]; transactions: Transaction[]; updated_at?: string }>(
        'user_cloud_sync',
        `user_id=eq.${encodeURIComponent(userId)}&select=wallets,transactions,updated_at`,
        accessToken
      );
      remoteFetched = true;
      const remoteData = rows[0];
      if (remoteData && Array.isArray(remoteData.wallets)) {
        const walletMap = new Map<string, Wallet>();
        remoteData.wallets.forEach((w: Wallet) => walletMap.set(w.id, w));
        localWallets.forEach(w => walletMap.set(w.id, w));
        mergedWallets = Array.from(walletMap.values());
      }
      if (remoteData && Array.isArray(remoteData.transactions)) {
        const txnMap = new Map<string, Transaction>();
        remoteData.transactions.forEach((t: Transaction) => txnMap.set(t.id, t));
        localTxns.forEach(t => txnMap.set(t.id, t));
        mergedTxns = Array.from(txnMap.values());
      }
    } catch (sbFetchErr) {
      console.warn('Supabase sync fetch error:', sbFetchErr);
    }

    // B. Upsert merged data back to Supabase under the user's RLS-protected row
    const upserted = await supabaseUpsert(
      'user_cloud_sync',
      {
        user_id: userId,
        wallets: mergedWallets,
        transactions: mergedTxns,
        updated_at: new Date().toISOString(),
      },
      'user_id',
      accessToken
    );

    if (!upserted && !remoteFetched) {
      updateSyncState('offline');
      return null;
    }

    // C. Save merged dataset locally to primary & legacy keys for 100% data durability
    const walletsJson = JSON.stringify(mergedWallets);
    const txnsJson = JSON.stringify(mergedTxns);
    await AsyncStorage.setItem(WALLETS_KEY, walletsJson);
    await AsyncStorage.setItem(LEGACY_WALLETS_KEY, walletsJson);
    await AsyncStorage.setItem(TRANSACTIONS_KEY, txnsJson);
    await AsyncStorage.setItem(LEGACY_TRANSACTIONS_KEY, txnsJson);

    // D. Automatically Sync All Shared Wallets Live
    try {
      const { syncAllSharedWallets } = await import('./sharingService');
      await syncAllSharedWallets();
    } catch {}

    const nowStr = new Date().toISOString();
    lastSyncTime = nowStr;
    await AsyncStorage.setItem(LAST_SYNC_KEY, nowStr);
    updateSyncState('synced');

    return { wallets: mergedWallets, transactions: mergedTxns };
  } catch (e) {
    console.warn('Sync notice:', e);
    updateSyncState('offline');
    return null;
  }
}

export async function getLastSyncTime(): Promise<string | null> {
  if (lastSyncTime) return lastSyncTime;
  lastSyncTime = await AsyncStorage.getItem(LAST_SYNC_KEY);
  return lastSyncTime;
}

export async function performLogin(username: string, userId: string): Promise<void> {
  await AsyncStorage.setItem(USER_ID_KEY, userId);
  await AsyncStorage.setItem('@mizan_username', username);
  await AsyncStorage.setItem('@masarif_username', username);
  updateSyncState('syncing');
  await syncWithCloud();
}

export async function performLogout(): Promise<void> {
  try {
    const { supabaseSignOut } = await import('./supabaseAuth');
    await supabaseSignOut();
  } catch {}

  await AsyncStorage.removeItem(USER_ID_KEY);
  await AsyncStorage.removeItem(LEGACY_USER_ID_KEY);
  await AsyncStorage.removeItem('@mizan_username');
  await AsyncStorage.removeItem('@masarif_username');
  await AsyncStorage.removeItem(LAST_SYNC_KEY);
  await AsyncStorage.removeItem(WALLETS_KEY);
  await AsyncStorage.removeItem(TRANSACTIONS_KEY);
  lastSyncTime = null;
  updateSyncState('idle');
}

export async function getLoggedInUser(): Promise<{ username: string; id: string; email?: string } | null> {
  try {
    const { getCurrentUser } = await import('./supabaseAuth');
    const sbUser = await getCurrentUser();
    if (sbUser) {
      const username = sbUser.user_metadata?.username || sbUser.user_metadata?.full_name || sbUser.email.split('@')[0];
      return { id: sbUser.id, username, email: sbUser.email };
    }
  } catch {}

  const id = (await AsyncStorage.getItem(USER_ID_KEY)) || (await AsyncStorage.getItem(LEGACY_USER_ID_KEY));
  const username = (await AsyncStorage.getItem('@mizan_username')) || (await AsyncStorage.getItem('@masarif_username'));
  if (id && username) {
    return { id, username };
  }
  return null;
}

