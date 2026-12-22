import { useSyncExternalStore } from 'react';
import { User } from 'firebase/auth';
import { PlayerProfile, LeaderboardUser } from '../types';
import { calculateAuthoritativeLevel } from '../utils/levelUtils';
import {
  getDeterministicBots,
  buildMergedLeaderboard,
  buildPlayerLeaderboardEntry,
  fetchAuthoritativeLeaderboardData,
  syncUserToLeaderboard,
  clearLeaderboardSyncCache,
  LEADERBOARD_FETCH_LIMIT,
  INCLUDE_BOTS_IN_RANKLIST,
  LeaderboardFetchPayload,
} from './leaderboardService';

export interface UserRankStats {
  uid: string | null;
  name: string;
  avatar: string;
  photoURL?: string | null;
  targetExam: string;
  wins: number;
  battles: number;
  lp: number;
  rank: number | null;
  percentile: number;
  level: number;
  streak: number;
  tierTitle: string;
  winRate: number;
  countryCode: string;
  totalAspirants: number;
}

export interface SharedLeaderboardState {
  realUsers: LeaderboardUser[];
  mergedLeaderboard: LeaderboardUser[];
  top10: LeaderboardUser[];
  totalAspirants: number;
  lastFetchedAt: number | null;
  isRefreshing: boolean;
  hasLoadedOnce: boolean;
}

export interface RankStoreSnapshot {
  userStats: UserRankStats | null;
  leaderboard: SharedLeaderboardState;
  userRank: number;
  exactPercentile: number;
  top10List: LeaderboardUser[];
  bracketSlice: LeaderboardUser[];
  nextTargetInfo: { lpNeeded: number; targetRank: number } | null;
  isLoading: boolean;
  isRefreshing: boolean;
}

export type RefreshReason =
  | 'session_init'
  | 'manual'
  | 'ranking_mutation'
  | 'cold_bootstrap';

interface PersistedSharedLeaderboardSnapshot {
  version: 2;
  topUsers: LeaderboardUser[];
  totalParticipants: number;
  verifiedAt: number;
}

interface PersistedUserRankSnapshot {
  uid: string;
  lp: number;
  globalRank: number;
  totalParticipants: number;
  inTopList: boolean;
  verifiedAt: number;
}

export type LeaderboardFetcher = (params: {
  currentUserUid?: string | null;
  currentUserLP?: number | null;
  currentPlayer?: PlayerProfile | null;
  maxUsers?: number;
  timeoutMs?: number;
}) => Promise<LeaderboardFetchPayload>;

// Legacy truncated cache key (max 100 entries, no totalParticipants) - purged on init so old 100-count cache never resurfaces
const LEGACY_STORAGE_KEY_SHARED_LEADERBOARD_V1 = 'vocabclash_shared_leaderboard_cache_v1';
const STORAGE_KEY_SHARED_LEADERBOARD_V2 = 'vocabclash_shared_leaderboard_snapshot_v2';

function getNamespacedUserStatsKey(uid?: string | null): string | null {
  if (!uid || uid === 'default_user' || uid.startsWith('guest_')) return null;
  return `vocabclash:user:${uid}:stats`;
}

function getNamespacedUserRankSnapshotKey(uid?: string | null): string | null {
  if (!uid || uid === 'default_user' || uid.startsWith('guest_')) return null;
  return `vocabclash:user:${uid}:rank_snapshot_v1`;
}

function isValidAuthenticatedUid(uid?: string | null): uid is string {
  return Boolean(uid && uid !== 'default_user' && !uid.startsWith('guest_'));
}

function normalizePlayer(player: PlayerProfile): PlayerProfile {
  return {
    ...player,
    level: calculateAuthoritativeLevel(player.matchesPlayed),
  };
}

class RankStore {
  private listeners = new Set<() => void>();
  private activeUid: string | null = null;
  private authEpoch = 0;
  private sessionRefreshInitiatedForUid: string | null = null;

  // Request deduplication & monotonic freshness guards
  private requestSequence = 0;
  private latestAppliedSequence = 0;
  private latestAppliedTimestamp = 0;
  private latestMutationSequence = 0;
  private inFlightRefresh: {
    seq: number;
    epoch: number;
    reason: RefreshReason;
    promise: Promise<boolean>;
  } | null = null;

  // Injectable fetcher for tests
  private fetcherForTests: LeaderboardFetcher | null = null;

  // Verified Atomic Snapshot State
  private realUsers: LeaderboardUser[] = [];
  private verifiedTotalParticipants: number | null = null;
  private hasVerifiedSnapshot = false;
  private lastFetchedAt: number | null = null;
  private isRefreshing = false;

  // User-scoped state (never leaked across accounts)
  private currentPlayer: PlayerProfile | null = null;
  private userRankSnapshot: PersistedUserRankSnapshot | null = null;
  private mergedLeaderboard: LeaderboardUser[] = [];
  private currentUserIncludedInMerged = false;

  // Cached computed snapshot for useSyncExternalStore referential stability
  private cachedSnapshot: RankStoreSnapshot | null = null;
  private notifyPending = false;

  constructor() {
    this.hydrateSharedSnapshotFromStorage();
  }

  private hydrateSharedSnapshotFromStorage(): void {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      // Drop legacy truncated v1 cache (it lacked totalParticipants and forced "of 100")
      localStorage.removeItem(LEGACY_STORAGE_KEY_SHARED_LEADERBOARD_V1);

      const raw = localStorage.getItem(STORAGE_KEY_SHARED_LEADERBOARD_V2);
      if (!raw) return;

      const parsed = JSON.parse(raw) as Partial<PersistedSharedLeaderboardSnapshot>;
      if (
        parsed &&
        parsed.version === 2 &&
        Array.isArray(parsed.topUsers) &&
        typeof parsed.totalParticipants === 'number' &&
        Number.isFinite(parsed.totalParticipants) &&
        parsed.totalParticipants >= 0 &&
        typeof parsed.verifiedAt === 'number' &&
        Number.isFinite(parsed.verifiedAt) &&
        parsed.totalParticipants >= parsed.topUsers.length
      ) {
        this.realUsers = parsed.topUsers.map((u) => ({ ...u, isCurrentUser: false }));
        this.verifiedTotalParticipants = parsed.totalParticipants;
        this.lastFetchedAt = parsed.verifiedAt;
        this.latestAppliedTimestamp = parsed.verifiedAt;
        this.hasVerifiedSnapshot = true;
      }
    } catch {
      /* ignore corrupt storage */
    }
  }

  private persistSharedSnapshotToStorage(
    topUsers: LeaderboardUser[],
    totalParticipants: number,
    verifiedAt: number
  ): void {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      const payload: PersistedSharedLeaderboardSnapshot = {
        version: 2,
        topUsers: topUsers.slice(0, LEADERBOARD_FETCH_LIMIT).map((u) => ({
          ...u,
          isCurrentUser: false,
        })),
        totalParticipants,
        verifiedAt,
      };
      localStorage.setItem(STORAGE_KEY_SHARED_LEADERBOARD_V2, JSON.stringify(payload));
    } catch {
      /* ignore storage quota failure */
    }
  }

  private hydrateUserRankSnapshot(uid: string): void {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    const key = getNamespacedUserRankSnapshotKey(uid);
    if (!key) {
      this.userRankSnapshot = null;
      return;
    }
    try {
      const raw = localStorage.getItem(key);
      if (!raw) {
        this.userRankSnapshot = null;
        return;
      }
      const parsed = JSON.parse(raw) as Partial<PersistedUserRankSnapshot>;
      if (
        parsed &&
        parsed.uid === uid &&
        typeof parsed.globalRank === 'number' &&
        Number.isFinite(parsed.globalRank) &&
        parsed.globalRank >= 1 &&
        typeof parsed.totalParticipants === 'number' &&
        Number.isFinite(parsed.totalParticipants) &&
        parsed.totalParticipants >= 0
      ) {
        this.userRankSnapshot = {
          uid,
          lp: typeof parsed.lp === 'number' ? parsed.lp : 0,
          globalRank: parsed.globalRank,
          totalParticipants: parsed.totalParticipants,
          inTopList: Boolean(parsed.inTopList),
          verifiedAt: typeof parsed.verifiedAt === 'number' ? parsed.verifiedAt : Date.now(),
        };
      } else {
        this.userRankSnapshot = null;
      }
    } catch {
      this.userRankSnapshot = null;
    }
  }

  private persistUserRankSnapshot(snapshot: PersistedUserRankSnapshot): void {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    const key = getNamespacedUserRankSnapshotKey(snapshot.uid);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(snapshot));
    } catch {
      /* ignore */
    }
  }

  // --- External Store Subscription API ---
  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify(): void {
    this.cachedSnapshot = null;
    if (this.notifyPending) return;
    this.notifyPending = true;
    queueMicrotask(() => {
      this.notifyPending = false;
      for (const listener of this.listeners) {
        try {
          listener();
        } catch (e) {
          console.error('[RankStore] Listener error:', e);
        }
      }
    });
  }

  // --- Computations ---
  private shouldIncludeCurrentUserInMerged(): boolean {
    if (!this.currentPlayer) return false;
    const effectiveUid = this.activeUid || this.currentPlayer.id;
    const isAlreadyInTop = Boolean(
      effectiveUid && this.realUsers.some((u) => u.id === effectiveUid)
    );
    if (isAlreadyInTop) return true;

    // If fetched collection has fewer than 100 entries total (smaller community), include current user directly
    if (
      this.realUsers.length < LEADERBOARD_FETCH_LIMIT &&
      (this.verifiedTotalParticipants === null ||
        this.verifiedTotalParticipants <= this.realUsers.length)
    ) {
      return true;
    }

    // If top-N list is full (e.g. 100 of 131), only insert current user into top list
    // if their current LP actually qualifies inside the Top N boundary
    if (this.realUsers.length >= LEADERBOARD_FETCH_LIMIT) {
      const lastTopUser = this.realUsers[this.realUsers.length - 1];
      const currentLP = this.currentPlayer.rankPoints ?? 0;
      if (lastTopUser && currentLP > lastTopUser.rankPoints) {
        return true;
      }
      return false;
    }

    return true;
  }

  private recomputeMergedLeaderboard(): void {
    const baseBots = getDeterministicBots();
    if (this.currentPlayer) {
      const includeCurrent = this.shouldIncludeCurrentUserInMerged();
      this.currentUserIncludedInMerged = includeCurrent;
      this.mergedLeaderboard = buildMergedLeaderboard(
        baseBots,
        this.realUsers,
        this.currentPlayer,
        INCLUDE_BOTS_IN_RANKLIST,
        {
          activeUid: this.activeUid,
          includeCurrentUser: includeCurrent,
        }
      );
    } else {
      this.currentUserIncludedInMerged = false;
      this.mergedLeaderboard = [];
    }
  }

  public getSnapshot = (): RankStoreSnapshot => {
    if (this.cachedSnapshot) {
      return this.cachedSnapshot;
    }

    const isLoading = !this.hasVerifiedSnapshot;
    const verifiedTotal = this.verifiedTotalParticipants ?? 0;

    // Authoritative total eligible participants: strictly from verified server count (never clamped to 100)
    const totalAspirants = this.hasVerifiedSnapshot
      ? Math.max(
          verifiedTotal,
          this.realUsers.length,
          verifiedTotal === 0 && this.mergedLeaderboard.length === 1 ? 1 : 0
        )
      : 0;

    let myIndex = -1;
    let userRank = 1;
    let exactPercentile = 100;

    if (this.currentPlayer && this.hasVerifiedSnapshot) {
      const effectiveUid = this.activeUid || this.currentPlayer.id;

      if (this.currentUserIncludedInMerged) {
        const idx = this.mergedLeaderboard.findIndex(
          (u) =>
            u.isCurrentUser ||
            u.id === this.currentPlayer?.id ||
            (effectiveUid && u.id === effectiveUid)
        );
        if (idx !== -1) {
          myIndex = idx;
          userRank = this.mergedLeaderboard[idx]?.rank ?? idx + 1;
        }
      }

      if (myIndex === -1) {
        // User is outside Top N (e.g., #115 of 131)
        const scopedRank =
          this.userRankSnapshot &&
          isValidAuthenticatedUid(this.activeUid) &&
          this.userRankSnapshot.uid === this.activeUid
            ? this.userRankSnapshot.globalRank
            : null;
        if (scopedRank !== null) {
          userRank = Math.min(Math.max(1, totalAspirants), Math.max(1, scopedRank));
        } else {
          userRank = Math.max(1, totalAspirants || 1);
        }
      }

      if (totalAspirants > 1) {
        const candidatesBelow = Math.max(0, totalAspirants - userRank);
        exactPercentile = Math.min(
          99.9,
          Math.max(1.0, (candidatesBelow / (totalAspirants - 1)) * 100)
        );
      }
    }

    const top10List = this.hasVerifiedSnapshot ? this.mergedLeaderboard.slice(0, 10) : [];

    let bracketSlice: LeaderboardUser[] = [];
    let nextTargetInfo: { lpNeeded: number; targetRank: number } | null = null;

    if (this.hasVerifiedSnapshot && this.currentPlayer) {
      if (myIndex !== -1 && this.mergedLeaderboard.length > 1) {
        const start = Math.max(0, myIndex - 2);
        const end = Math.min(this.mergedLeaderboard.length, myIndex + 3);
        bracketSlice = this.mergedLeaderboard.slice(start, end);

        if (myIndex > 0 && this.mergedLeaderboard[myIndex - 1]) {
          const playerAbove = this.mergedLeaderboard[myIndex - 1];
          const diff = playerAbove.rankPoints - (this.currentPlayer.rankPoints || 0);
          nextTargetInfo = {
            lpNeeded: diff > 0 ? diff + 1 : 10,
            targetRank: playerAbove.rank,
          };
        }
      } else if (myIndex === -1 && totalAspirants > 1) {
        const effectiveUid = this.activeUid || this.currentPlayer.id;
        const selfEntry: LeaderboardUser = {
          ...buildPlayerLeaderboardEntry(this.currentPlayer, effectiveUid),
          name: `${this.currentPlayer.name} (You)`,
          rank: userRank,
        };
        bracketSlice = [selfEntry];

        if (
          userRank === this.mergedLeaderboard.length + 1 &&
          this.mergedLeaderboard.length > 0
        ) {
          const playerAbove = this.mergedLeaderboard[this.mergedLeaderboard.length - 1];
          const diff = playerAbove.rankPoints - (this.currentPlayer.rankPoints || 0);
          nextTargetInfo = {
            lpNeeded: diff > 0 ? diff + 1 : 10,
            targetRank: playerAbove.rank,
          };
        }
      }
    }

    let userStats: UserRankStats | null = null;
    if (this.currentPlayer) {
      userStats = {
        uid: this.activeUid,
        name: this.currentPlayer.name,
        avatar: this.currentPlayer.avatar,
        photoURL: this.currentPlayer.photoURL,
        targetExam: this.currentPlayer.targetExam,
        wins: this.currentPlayer.matchesWon || 0,
        battles: this.currentPlayer.matchesPlayed || 0,
        lp: this.currentPlayer.rankPoints || 0,
        rank: this.hasVerifiedSnapshot ? userRank : null,
        percentile: exactPercentile,
        level: calculateAuthoritativeLevel(this.currentPlayer.matchesPlayed),
        streak: this.currentPlayer.winStreak || 0,
        tierTitle: this.currentPlayer.tierTitle || 'Aspirant',
        winRate: this.currentPlayer.accuracyRate || 0,
        countryCode: this.currentPlayer.countryCode || 'IN',
        totalAspirants,
      };
    }

    this.cachedSnapshot = {
      userStats,
      leaderboard: {
        realUsers: this.hasVerifiedSnapshot ? this.realUsers : [],
        mergedLeaderboard: this.hasVerifiedSnapshot ? this.mergedLeaderboard : [],
        top10: top10List,
        totalAspirants,
        lastFetchedAt: this.lastFetchedAt,
        isRefreshing: this.isRefreshing,
        hasLoadedOnce: this.hasVerifiedSnapshot,
      },
      userRank,
      exactPercentile,
      top10List,
      bracketSlice,
      nextTargetInfo,
      isLoading,
      isRefreshing: this.isRefreshing,
    };

    return this.cachedSnapshot;
  };

  // --- Auth Lifecycle & Session Management ---

  private applyAuthContext(user: User | null, player: PlayerProfile | null): boolean {
    const newUid = user?.uid || null;
    const isAccountChanged = newUid !== this.activeUid;

    if (isAccountChanged) {
      if (this.activeUid) {
        this.cleanupPreviousUser(this.activeUid);
      }
      this.authEpoch += 1;
      this.inFlightRefresh = null;
      this.isRefreshing = false;
      this.userRankSnapshot = null;
      this.sessionRefreshInitiatedForUid = null;
      this.activeUid = newUid;
      if (isValidAuthenticatedUid(newUid)) {
        this.hydrateUserRankSnapshot(newUid);
      }
    }

    this.currentPlayer = player ? normalizePlayer(player) : null;
    this.recomputeMergedLeaderboard();

    if (isValidAuthenticatedUid(newUid)) {
      this.saveUserScopedStats(newUid);
    }

    return isAccountChanged;
  }

  /**
   * Initializes authenticated session state and triggers AT MOST ONE background
   * leaderboard refresh for that authenticated UID, completely decoupled from
   * question bank downloads and full user-profile cloud fetches.
   */
  public initializeAuthenticatedSession(
    user: User | null,
    player: PlayerProfile | null
  ): void {
    this.applyAuthContext(user, player);
    this.notify();

    if (user && isValidAuthenticatedUid(user.uid)) {
      if (this.sessionRefreshInitiatedForUid !== user.uid) {
        this.sessionRefreshInitiatedForUid = user.uid;
        this.refreshLeaderboard({ force: false, reason: 'session_init' }).catch(() => {});
      }
    }
  }

  /**
   * Updates user context after profile reconciliation without triggering redundant refreshes.
   */
  public handleAuthChange(user: User | null, player: PlayerProfile | null): void {
    const prevLP = this.currentPlayer?.rankPoints ?? null;
    const accountChanged = this.applyAuthContext(user, player);
    this.notify();

    if (user && isValidAuthenticatedUid(user.uid)) {
      if (this.sessionRefreshInitiatedForUid !== user.uid) {
        this.sessionRefreshInitiatedForUid = user.uid;
        this.refreshLeaderboard({ force: false, reason: 'session_init' }).catch(() => {});
      } else if (
        !accountChanged &&
        prevLP !== null &&
        player &&
        player.rankPoints !== prevLP &&
        !this.currentUserIncludedInMerged
      ) {
        // Cloud profile resolved a different LP for an out-of-top-100 user; refresh exact rank once
        this.refreshLeaderboard({ force: true, reason: 'ranking_mutation' }).catch(() => {});
      }
    }
  }

  /**
   * Updates player stats in memory immediately (e.g. after LP changes, profile edit).
   * Does not trigger background network fetches on re-renders.
   */
  public updatePlayer(player: PlayerProfile): void {
    const normalized = normalizePlayer(player);
    if (
      this.currentPlayer &&
      this.currentPlayer.id === normalized.id &&
      this.currentPlayer.rankPoints === normalized.rankPoints &&
      this.currentPlayer.matchesPlayed === normalized.matchesPlayed &&
      this.currentPlayer.matchesWon === normalized.matchesWon &&
      this.currentPlayer.winStreak === normalized.winStreak &&
      this.currentPlayer.level === normalized.level &&
      this.currentPlayer.name === normalized.name &&
      this.currentPlayer.targetExam === normalized.targetExam &&
      this.currentPlayer.avatar === normalized.avatar &&
      this.currentPlayer.photoURL === normalized.photoURL &&
      this.currentPlayer.countryCode === normalized.countryCode
    ) {
      return;
    }
    this.currentPlayer = { ...normalized };
    this.recomputeMergedLeaderboard();
    if (isValidAuthenticatedUid(this.activeUid)) {
      this.saveUserScopedStats(this.activeUid);
    }
    this.notify();
  }

  /**
   * Called immediately when a 1v1 battle completes or forfeits.
   * Updates local state immediately, syncs user to leaderboard_users,
   * and triggers a deduplicated refresh once confirmed.
   */
  public handleBattleCompleted(updatedPlayer: PlayerProfile, authUid?: string | null): void {
    const normalized = normalizePlayer(updatedPlayer);
    this.currentPlayer = { ...normalized };
    this.recomputeMergedLeaderboard();

    const effectiveUid = authUid || this.activeUid || normalized.id;
    if (isValidAuthenticatedUid(effectiveUid)) {
      this.saveUserScopedStats(effectiveUid);
      syncUserToLeaderboard(normalized, effectiveUid)
        .then((synced) => {
          if (synced && this.activeUid === effectiveUid) {
            return this.refreshLeaderboard({ force: true, reason: 'ranking_mutation' });
          }
          return false;
        })
        .catch((err) => {
          console.warn('Battle completion leaderboard sync notice:', err);
        });
    }

    this.notify();
  }

  /**
   * Called on confirmed ranking mutations outside 1v1 battles
   * (e.g. Daily Challenge server LP sync or profile edit).
   */
  public handleRankingMutation(updatedPlayer: PlayerProfile, authUid?: string | null): void {
    const normalized = normalizePlayer(updatedPlayer);
    this.updatePlayer(normalized);

    const effectiveUid = authUid || this.activeUid || normalized.id;
    if (isValidAuthenticatedUid(effectiveUid)) {
      syncUserToLeaderboard(normalized, effectiveUid)
        .then((synced) => {
          if (synced && this.activeUid === effectiveUid) {
            return this.refreshLeaderboard({ force: true, reason: 'ranking_mutation' });
          }
          return false;
        })
        .catch(() => {});
    }
  }

  /**
   * Called on user sign out.
   * Clears user-scoped caches and bumps authEpoch so any in-flight responses are discarded.
   */
  public handleLogout(loggedOutUid?: string | null): void {
    const uidToClean = loggedOutUid || this.activeUid;

    this.authEpoch += 1;
    this.inFlightRefresh = null;
    this.isRefreshing = false;
    this.sessionRefreshInitiatedForUid = null;

    if (uidToClean) {
      this.cleanupPreviousUser(uidToClean);
      clearLeaderboardSyncCache(uidToClean);
    }

    this.activeUid = null;
    this.currentPlayer = null;
    this.userRankSnapshot = null;
    this.recomputeMergedLeaderboard();
    this.notify();
  }

  private cleanupPreviousUser(uid: string): void {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      const userStatsKey = getNamespacedUserStatsKey(uid);
      if (userStatsKey) localStorage.removeItem(userStatsKey);

      const userRankKey = getNamespacedUserRankSnapshotKey(uid);
      if (userRankKey) localStorage.removeItem(userRankKey);

      localStorage.removeItem(`vocabclash_player_profile_${uid}`);
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(`vocabclash:user:${uid}:session`);
      }
    } catch {}
  }

  private saveUserScopedStats(uid: string): void {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    const userKey = getNamespacedUserStatsKey(uid);
    if (!userKey || !this.currentPlayer) return;

    try {
      const statsPayload = {
        uid,
        lp: this.currentPlayer.rankPoints,
        wins: this.currentPlayer.matchesWon,
        battles: this.currentPlayer.matchesPlayed,
        winRate: this.currentPlayer.accuracyRate,
        streak: this.currentPlayer.winStreak,
        level: calculateAuthoritativeLevel(this.currentPlayer.matchesPlayed),
        targetExam: this.currentPlayer.targetExam,
        savedAt: Date.now(),
      };
      localStorage.setItem(userKey, JSON.stringify(statsPayload));
    } catch {}
  }

  // --- Ranks View Lifecycle (No Tab-Switch Thrashing) ---

  public mountRanksView(): void {
    // Only bootstrap fetch if NO verified snapshot exists at all and nothing is in flight
    // (e.g. cold guest user opening Ranks for the first time with empty cache).
    // Authenticated users already trigger 1 background refresh at session init;
    // normal tab switches and component remounts trigger ZERO network requests.
    if (!this.hasVerifiedSnapshot && !this.inFlightRefresh) {
      this.refreshLeaderboard({ force: false, reason: 'cold_bootstrap' }).catch(() => {});
    }
  }

  public unmountRanksView(): void {
    // No persistent listener to tear down; cached verified snapshot remains intact.
  }

  // --- Single Authoritative Fetch Pipeline ---

  public async refreshLeaderboard(options?: {
    force?: boolean;
    reason?: RefreshReason;
  }): Promise<boolean> {
    const force = Boolean(options?.force);
    const reason: RefreshReason = options?.reason ?? (force ? 'manual' : 'session_init');

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return false;
    }

    // Deduplicate concurrent requests cleanly
    if (this.inFlightRefresh && this.inFlightRefresh.epoch === this.authEpoch) {
      if (!force || this.inFlightRefresh.reason === reason) {
        return this.inFlightRefresh.promise;
      }
    }

    const requestEpoch = this.authEpoch;
    const seq = ++this.requestSequence;
    if (reason === 'ranking_mutation') {
      this.latestMutationSequence = seq;
    }

    const targetUid = isValidAuthenticatedUid(this.activeUid) ? this.activeUid : null;
    const targetLP = this.currentPlayer?.rankPoints ?? null;
    const playerSnapshot = this.currentPlayer ? { ...this.currentPlayer } : null;

    this.isRefreshing = true;
    this.notify();

    const fetcher: LeaderboardFetcher =
      this.fetcherForTests || ((params) => fetchAuthoritativeLeaderboardData(params));

    const promise = (async (): Promise<boolean> => {
      try {
        const payload = await fetcher({
          currentUserUid: targetUid,
          currentUserLP: targetLP,
          currentPlayer: playerSnapshot,
          maxUsers: LEADERBOARD_FETCH_LIMIT,
          timeoutMs: 12000,
        });

        // 1. Account switch / logout guard
        if (requestEpoch !== this.authEpoch) {
          return false;
        }

        // 2. Monotonic sequence guard: never let an older response overwrite a newer verified response
        if (seq < this.latestAppliedSequence) {
          return false;
        }
        // Reject stale pre-mutation session_init if a confirmed ranking mutation request was issued after it
        if (reason === 'session_init' && this.latestMutationSequence > seq) {
          return false;
        }

        // 3. Structural validation: reject partial / malformed responses
        if (
          !payload ||
          !Array.isArray(payload.topUsers) ||
          typeof payload.totalParticipants !== 'number' ||
          !Number.isFinite(payload.totalParticipants) ||
          payload.totalParticipants < 0
        ) {
          return false;
        }
        if (
          payload.topUsers.length === 0 &&
          payload.totalParticipants === 0 &&
          !payload.authoritativeEmpty
        ) {
          return false;
        }
        if (payload.totalParticipants < payload.topUsers.length) {
          return false;
        }

        const verifiedAt =
          typeof payload.fetchedAt === 'number' && Number.isFinite(payload.fetchedAt)
            ? payload.fetchedAt
            : Date.now();

        // Reject out-of-order older timestamp if an equal/newer sequence already applied
        if (
          seq === this.latestAppliedSequence &&
          verifiedAt < this.latestAppliedTimestamp
        ) {
          return false;
        }

        // 4. Atomic Commit (topUsers + totalParticipants + userRank + timestamps)
        this.latestAppliedSequence = seq;
        this.latestAppliedTimestamp = verifiedAt;
        this.realUsers = payload.topUsers.map((u) => ({ ...u, isCurrentUser: false }));
        this.verifiedTotalParticipants = payload.totalParticipants;
        this.lastFetchedAt = verifiedAt;
        this.hasVerifiedSnapshot = true;

        this.recomputeMergedLeaderboard();

        // Persist shared public verified snapshot
        this.persistSharedSnapshotToStorage(
          this.realUsers,
          this.verifiedTotalParticipants,
          verifiedAt
        );

        // Compute & persist UID-scoped personal global rank snapshot
        if (targetUid) {
          const snapshotAfterMerge = this.getSnapshot();
          const computedRank =
            payload.currentUserGlobalRank !== null && !this.currentUserIncludedInMerged
              ? payload.currentUserGlobalRank
              : snapshotAfterMerge.userRank;

          const personalSnapshot: PersistedUserRankSnapshot = {
            uid: targetUid,
            lp: this.currentPlayer?.rankPoints ?? targetLP ?? 0,
            globalRank: computedRank,
            totalParticipants: this.verifiedTotalParticipants,
            inTopList: this.currentUserIncludedInMerged,
            verifiedAt,
          };
          this.userRankSnapshot = personalSnapshot;
          this.persistUserRankSnapshot(personalSnapshot);
          this.cachedSnapshot = null;
        }

        return true;
      } catch (err) {
        console.warn('[RankStore] Leaderboard refresh failed (preserving verified snapshot):', err);
        return false;
      } finally {
        if (this.inFlightRefresh?.seq === seq) {
          this.inFlightRefresh = null;
          this.isRefreshing = false;
          this.notify();
        }
      }
    })();

    this.inFlightRefresh = { seq, epoch: requestEpoch, reason, promise };
    return promise;
  }

  /**
   * Compatibility helper: manual force=true triggers an explicit refresh;
   * non-forced calls never spawn background tab/focus chatter.
   */
  public silentRevalidate(force = false): Promise<boolean> | void {
    if (!force) {
      return;
    }
    return this.refreshLeaderboard({ force: true, reason: 'manual' });
  }

  public isSubscriptionActive(): boolean {
    return false;
  }

  public hasActiveVerifiedSnapshot(): boolean {
    return this.hasVerifiedSnapshot;
  }

  public setFetcherForTests(fetcher: LeaderboardFetcher | null): void {
    this.fetcherForTests = fetcher;
  }

  public resetForTests(options?: { keepPersistedStorage?: boolean }): void {
    this.authEpoch += 1;
    this.sessionRefreshInitiatedForUid = null;
    this.requestSequence = 0;
    this.latestAppliedSequence = 0;
    this.latestAppliedTimestamp = 0;
    this.latestMutationSequence = 0;
    this.inFlightRefresh = null;
    this.activeUid = null;
    this.realUsers = [];
    this.verifiedTotalParticipants = null;
    this.hasVerifiedSnapshot = false;
    this.lastFetchedAt = null;
    this.isRefreshing = false;
    this.currentPlayer = null;
    this.userRankSnapshot = null;
    this.mergedLeaderboard = [];
    this.currentUserIncludedInMerged = false;
    this.cachedSnapshot = null;

    if (options?.keepPersistedStorage) {
      this.hydrateSharedSnapshotFromStorage();
    } else if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(LEGACY_STORAGE_KEY_SHARED_LEADERBOARD_V1);
        localStorage.removeItem(STORAGE_KEY_SHARED_LEADERBOARD_V2);
      } catch {}
    }
  }
}

export const rankStore = new RankStore();

export function useRankStore(): RankStoreSnapshot {
  return useSyncExternalStore(
    rankStore.subscribe,
    rankStore.getSnapshot,
    rankStore.getSnapshot
  );
}
