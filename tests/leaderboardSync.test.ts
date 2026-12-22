import assert from 'node:assert/strict';

const localStore = new Map<string, string>();
const sessionStore = new Map<string, string>();

const storageMock = (store: Map<string, string>): Storage => ({
  get length() {
    return store.size;
  },
  clear() {
    store.clear();
  },
  getItem(key: string) {
    return store.has(key) ? store.get(key)! : null;
  },
  key(index: number) {
    return Array.from(store.keys())[index] ?? null;
  },
  removeItem(key: string) {
    store.delete(key);
  },
  setItem(key: string, value: string) {
    store.set(key, String(value));
  },
});

(globalThis as any).localStorage = storageMock(localStore);
(globalThis as any).sessionStorage = storageMock(sessionStore);
(globalThis as any).window = {
  location: {
    origin: 'https://www.vocabclash.in',
    hostname: 'www.vocabclash.in',
    href: 'https://www.vocabclash.in/',
    pathname: '/',
    search: '',
    hash: '',
  },
  history: { replaceState: () => undefined },
  localStorage: (globalThis as any).localStorage,
  sessionStorage: (globalThis as any).sessionStorage,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};
(globalThis as any).document = {
  title: 'VocabClash',
  visibilityState: 'visible',
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

import type { LeaderboardUser, PlayerProfile } from '../src/types';
import { calculateAuthoritativeLevel, resolvePlayerLevel } from '../src/utils/levelUtils';
import { rankStore } from '../src/services/rankStore';
import { buildMergedLeaderboard } from '../src/services/leaderboardService';

function makeLeaderboardUsers(count: number, startLP = 5000): LeaderboardUser[] {
  const users: LeaderboardUser[] = [];
  for (let i = 0; i < count; i++) {
    users.push({
      rank: i + 1,
      id: `user-${i + 1}`,
      name: `Aspirant ${i + 1}`,
      avatar: '👨‍💼',
      countryCode: 'IN',
      targetExam: 'SSC CGL 2026',
      rankPoints: Math.max(0, startLP - i * 25),
      tierTitle: 'Aspirant',
      winRate: 75,
      winStreak: 2,
      matchesPlayed: 30,
      matchesWon: 22,
      createdAt: 1700000000000 + i * 1000,
      updatedAt: 1700000000000 + i * 1000,
      isCurrentUser: false,
    });
  }
  return users;
}

function makePlayer(overrides?: Partial<PlayerProfile>): PlayerProfile {
  const matchesPlayed = overrides?.matchesPlayed ?? 126;
  return {
    id: 'uid-rishu',
    name: 'Rishu',
    avatar: '👨‍💼',
    country: 'India',
    countryCode: 'IN',
    targetExam: 'SSC CGL 2026',
    rankPoints: 3486,
    pyqScore: 400,
    tier: 'Gazetted_Officer',
    tierTitle: 'Gazetted Officer',
    level: calculateAuthoritativeLevel(matchesPlayed),
    matchesPlayed,
    matchesWon: 84,
    winStreak: 3,
    accuracyRate: 67,
    bestCategory: 'synonyms',
    badges: [],
    createdAt: 1700000000000,
    ...(overrides || {}),
  };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name}\n  -> ${err?.stack || err?.message || err}`);
  }
}

async function run() {
  await test('1. Cold launch with NO cache shows loading placeholder instead of invented count', async () => {
    localStore.clear();
    rankStore.resetForTests();

    const p = makePlayer();
    rankStore.updatePlayer(p);

    const snap = rankStore.getSnapshot();
    assert.equal(snap.isLoading, true, 'Must stay in loading state when no verified snapshot exists');
    assert.equal(snap.leaderboard.totalAspirants, 0, 'Must never invent 100 or partial count before snapshot arrives');
    assert.equal(snap.top10List.length, 0);
  });

  await test('2. Cold/Warm launch hydrates verified snapshot immediately (131 aspirants, never jumping 100 -> 131)', async () => {
    localStore.clear();
    rankStore.resetForTests();

    const top100 = makeLeaderboardUsers(100, 5000);
    // Include current user at #62
    const p = makePlayer({ id: 'user-62', rankPoints: 3486, matchesPlayed: 126 });
    top100[61] = {
      ...top100[61],
      id: 'user-62',
      name: 'Rishu',
      rankPoints: 3486,
    };

    let fetchCount = 0;
    rankStore.setFetcherForTests(async () => {
      fetchCount += 1;
      return {
        topUsers: top100,
        totalParticipants: 131,
        currentUserInTopList: true,
        currentUserExistsInLeaderboard: true,
        currentUserGlobalRank: 62,
        fetchedAt: Date.now(),
      };
    });

    // First session launch fetches once and saves verified v2 snapshot
    rankStore.initializeAuthenticatedSession({ uid: 'user-62' } as any, p);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCount, 1);

    const afterFirstFetch = rankStore.getSnapshot();
    assert.equal(afterFirstFetch.isLoading, false);
    assert.equal(afterFirstFetch.leaderboard.totalAspirants, 131);
    assert.equal(afterFirstFetch.top10List.length, 10);
    assert.equal(afterFirstFetch.userRank, 62);

    // Simulate app restart keeping localStorage intact
    rankStore.resetForTests({ keepPersistedStorage: true });
    rankStore.updatePlayer(p);

    const immediateWarmSnap = rankStore.getSnapshot();
    assert.equal(immediateWarmSnap.isLoading, false, 'Warm start must render verified snapshot synchronously');
    assert.equal(immediateWarmSnap.leaderboard.totalAspirants, 131, 'Warm start must immediately show 131, never 100');
    assert.equal(immediateWarmSnap.top10List.length, 10);
    assert.equal(immediateWarmSnap.userRank, 62);
  });

  await test('3. Legacy truncated v1 cache (100 entries without totalParticipants) is ignored cleanly', async () => {
    localStore.clear();
    localStore.set(
      'vocabclash_shared_leaderboard_cache_v1',
      JSON.stringify({ users: makeLeaderboardUsers(100), savedAt: Date.now() })
    );

    rankStore.resetForTests({ keepPersistedStorage: true });
    const snap = rankStore.getSnapshot();
    assert.equal(snap.isLoading, true, 'Legacy truncated v1 cache must not flash 100 aspirants');
    assert.equal(localStore.has('vocabclash_shared_leaderboard_cache_v1'), false, 'Legacy v1 key must be purged');
  });

  await test('4. Single session-init refresh + ZERO fetches on repeated tab switches & remounts', async () => {
    localStore.clear();
    rankStore.resetForTests();

    const top100 = makeLeaderboardUsers(100);
    const p = makePlayer({ id: 'uid-tab-test' });
    let fetchCount = 0;

    rankStore.setFetcherForTests(async () => {
      fetchCount += 1;
      return {
        topUsers: top100,
        totalParticipants: 131,
        currentUserInTopList: false,
        currentUserExistsInLeaderboard: true,
        currentUserGlobalRank: 112,
        fetchedAt: Date.now(),
      };
    });

    rankStore.initializeAuthenticatedSession({ uid: 'uid-tab-test' } as any, p);
    // Calling initializeAuthenticatedSession / handleAuthChange again for same UID must NOT refetch
    rankStore.initializeAuthenticatedSession({ uid: 'uid-tab-test' } as any, p);
    rankStore.handleAuthChange({ uid: 'uid-tab-test' } as any, p);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCount, 1, 'Authenticated session init must execute only 1 background refresh');

    // Repeatedly mount/unmount Ranks view and re-render with updatePlayer
    for (let i = 0; i < 6; i++) {
      rankStore.mountRanksView();
      rankStore.updatePlayer({ ...p });
      rankStore.unmountRanksView();
    }
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchCount, 1, 'Tab switches and component remounts must perform ZERO fetches');

    // Manual refresh triggers exactly 1 explicit fetch
    await rankStore.refreshLeaderboard({ force: true, reason: 'manual' });
    assert.equal(fetchCount, 2);
  });

  await test('5. Concurrent deduplication + monotonic sequence guard rejects stale out-of-order response', async () => {
    localStore.clear();
    rankStore.resetForTests();

    const top100 = makeLeaderboardUsers(100);
    const p = makePlayer({ id: 'uid-race' });

    let callIndex = 0;
    let resolveFirst!: (val: any) => void;
    let resolveSecond!: (val: any) => void;

    rankStore.setFetcherForTests(() => {
      callIndex += 1;
      if (callIndex === 1) {
        return new Promise((res) => {
          resolveFirst = res;
        });
      }
      return new Promise((res) => {
        resolveSecond = res;
      });
    });

    rankStore.initializeAuthenticatedSession({ uid: 'uid-race' } as any, p);

    // Concurrent non-forced call coalesces into the active session-init network request
    const pA = rankStore.refreshLeaderboard({ force: false, reason: 'manual' });
    const pB = rankStore.refreshLeaderboard({ force: false, reason: 'manual' });
    assert.equal(callIndex, 1, 'Concurrent refreshes must deduplicate');

    // Now a newer ranking_mutation forced request fires BEFORE the slow first request returns
    const pNewer = rankStore.refreshLeaderboard({ force: true, reason: 'ranking_mutation' });
    assert.equal(callIndex, 2);

    // Newer request (#2) resolves FIRST with 132 participants
    resolveSecond({
      topUsers: top100,
      totalParticipants: 132,
      currentUserInTopList: false,
      currentUserExistsInLeaderboard: true,
      currentUserGlobalRank: 109,
      fetchedAt: Date.now() + 100,
    });
    const okNewer = await pNewer;
    assert.equal(okNewer, true);
    assert.equal(rankStore.getSnapshot().leaderboard.totalAspirants, 132);

    // Older stale request (#1) resolves AFTER #2 with stale 125 count -> MUST BE REJECTED
    resolveFirst({
      topUsers: top100,
      totalParticipants: 125,
      currentUserInTopList: false,
      currentUserExistsInLeaderboard: true,
      currentUserGlobalRank: 120,
      fetchedAt: Date.now() - 5000,
    });
    const [okA, okB] = await Promise.all([pA, pB]);
    assert.equal(okA, false, 'Older out-of-order response must be discarded');
    assert.equal(okB, false);
    assert.equal(
      rankStore.getSnapshot().leaderboard.totalAspirants,
      132,
      'Newer verified snapshot (132) must never be overwritten by older response (125)'
    );
  });

  await test('6. Slow/offline/failed/partial responses preserve last verified snapshot', async () => {
    localStore.clear();
    rankStore.resetForTests();

    const top100 = makeLeaderboardUsers(100);
    const p = makePlayer({ id: 'uid-resilient' });

    rankStore.setFetcherForTests(async () => ({
      topUsers: top100,
      totalParticipants: 131,
      currentUserInTopList: false,
      currentUserExistsInLeaderboard: true,
      currentUserGlobalRank: 115,
      fetchedAt: Date.now(),
    }));
    rankStore.initializeAuthenticatedSession({ uid: 'uid-resilient' } as any, p);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(rankStore.getSnapshot().leaderboard.totalAspirants, 131);

    // Simulate network failure
    rankStore.setFetcherForTests(async () => {
      throw new Error('Firebase unavailable');
    });
    const failRes = await rankStore.refreshLeaderboard({ force: true, reason: 'manual' });
    assert.equal(failRes, false);
    assert.equal(rankStore.getSnapshot().leaderboard.totalAspirants, 131, 'Verified cache preserved on network error');
    assert.equal(rankStore.getSnapshot().isLoading, false);

    // Simulate partial / malformed response (totalParticipants < topUsers.length)
    rankStore.setFetcherForTests(async () => ({
      topUsers: top100,
      totalParticipants: 50,
      currentUserInTopList: false,
      currentUserExistsInLeaderboard: true,
      currentUserGlobalRank: 50,
      fetchedAt: Date.now(),
    }));
    const partialRes = await rankStore.refreshLeaderboard({ force: true, reason: 'manual' });
    assert.equal(partialRes, false);
    assert.equal(rankStore.getSnapshot().leaderboard.totalAspirants, 131, 'Malformed partial response rejected');

    // Simulate offline
    const prevNav = (globalThis as any).navigator;
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    let calledOffline = false;
    rankStore.setFetcherForTests(async () => {
      calledOffline = true;
      return {
        topUsers: [],
        totalParticipants: 0,
        currentUserInTopList: false,
        currentUserExistsInLeaderboard: false,
        currentUserGlobalRank: null,
        fetchedAt: Date.now(),
      };
    });
    const offlineRes = await rankStore.refreshLeaderboard({ force: true, reason: 'manual' });
    assert.equal(offlineRes, false);
    assert.equal(calledOffline, false, 'Must not fire network call when offline');
    assert.equal(rankStore.getSnapshot().leaderboard.totalAspirants, 131);
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
  });

  await test('7. Dynamic participant increases (131 -> 132) & decreases (132 -> 129) + out-of-top-100 rank & percentile', async () => {
    localStore.clear();
    rankStore.resetForTests();

    const top100 = makeLeaderboardUsers(100, 6000);
    // Out-of-top-100 user with 1200 LP at #115 of 131
    const p = makePlayer({ id: 'uid-outside', rankPoints: 1200 });
    let serverTotal = 131;
    let userGlobalRank = 115;

    rankStore.setFetcherForTests(async () => ({
      topUsers: top100,
      totalParticipants: serverTotal,
      currentUserInTopList: false,
      currentUserExistsInLeaderboard: true,
      currentUserGlobalRank: userGlobalRank,
      fetchedAt: Date.now(),
    }));

    rankStore.initializeAuthenticatedSession({ uid: 'uid-outside' } as any, p);
    await new Promise((r) => setTimeout(r, 20));

    let snap = rankStore.getSnapshot();
    assert.equal(snap.leaderboard.totalAspirants, 131);
    assert.equal(snap.top10List.length, 10);
    assert.equal(snap.userRank, 115, 'Outside top-100 user must show true rank #115, not #101');
    // Percentile = ((131 - 115) / 130) * 100 = 12.307...%
    assert.ok(Math.abs(snap.exactPercentile - 12.30769) < 0.05);

    // Participant joins: 131 -> 132
    serverTotal = 132;
    userGlobalRank = 116;
    await rankStore.refreshLeaderboard({ force: true, reason: 'manual' });
    snap = rankStore.getSnapshot();
    assert.equal(snap.leaderboard.totalAspirants, 132);
    assert.equal(snap.userRank, 116);

    // Participants deleted/removed: 132 -> 129
    serverTotal = 129;
    userGlobalRank = 113;
    await rankStore.refreshLeaderboard({ force: true, reason: 'manual' });
    snap = rankStore.getSnapshot();
    assert.equal(snap.leaderboard.totalAspirants, 129, 'Count decreases must be reflected without clamping');
    assert.equal(snap.userRank, 113);
  });

  await test('8. Account switching strictly isolates user-scoped snapshots and discards prior UID in-flight responses', async () => {
    localStore.clear();
    rankStore.resetForTests();

    const top100 = makeLeaderboardUsers(100, 6000);
    const userA = makePlayer({ id: 'uid-A', name: 'User A', rankPoints: 1100 });
    const userB = makePlayer({ id: 'uid-B', name: 'User B', rankPoints: 5990 });
    top100[1] = { ...top100[1], id: 'uid-B', name: 'User B', rankPoints: 5990 };

    let resolveUserAFetch!: (val: any) => void;
    let callNum = 0;

    rankStore.setFetcherForTests(({ currentUserUid }) => {
      callNum += 1;
      if (currentUserUid === 'uid-A') {
        return new Promise((res) => {
          resolveUserAFetch = res;
        });
      }
      return Promise.resolve({
        topUsers: top100,
        totalParticipants: 131,
        currentUserInTopList: true,
        currentUserExistsInLeaderboard: true,
        currentUserGlobalRank: 2,
        fetchedAt: Date.now(),
      });
    });

    // Start slow fetch for User A
    rankStore.initializeAuthenticatedSession({ uid: 'uid-A' } as any, userA);

    // Switch immediately to User B before User A's fetch resolves
    rankStore.initializeAuthenticatedSession({ uid: 'uid-B' } as any, userB);
    await new Promise((r) => setTimeout(r, 20));

    // User A's stale in-flight response arrives now -> MUST be dropped by authEpoch guard
    resolveUserAFetch({
      topUsers: top100,
      totalParticipants: 120,
      currentUserInTopList: false,
      currentUserExistsInLeaderboard: true,
      currentUserGlobalRank: 118,
      fetchedAt: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 20));

    const snapB = rankStore.getSnapshot();
    assert.equal(snapB.userStats?.uid, 'uid-B');
    assert.equal(snapB.userRank, 2);
    assert.equal(snapB.leaderboard.totalAspirants, 131);
    assert.equal(
      localStore.get('vocabclash:user:uid-A:rank_snapshot_v1') ?? null,
      null,
      'User A personal rank snapshot must be cleared on account switch'
    );
    assert.ok(localStore.get('vocabclash:user:uid-B:rank_snapshot_v1'), 'User B personal snapshot must be scoped to uid-B');

    // Logout clears User B personal rank snapshot too
    rankStore.handleLogout('uid-B');
    assert.equal(localStore.get('vocabclash:user:uid-B:rank_snapshot_v1') ?? null, null);
  });

  await test('9. Unified authoritative Level stays consistent across 3486 LP and match stats (never flips 43 -> 42)', async () => {
    localStore.clear();
    rankStore.resetForTests();

    // 126 matches played => floor(126/3) + 1 = Level 43
    assert.equal(calculateAuthoritativeLevel(126), 43);
    assert.equal(calculateAuthoritativeLevel(125), 42);
    assert.equal(calculateAuthoritativeLevel(0), 1);

    // Passing stale wrong level (42) with 126 matches and 3486 LP resolves consistently to Level 43
    const stalePlayerWith126Matches = makePlayer({
      matchesPlayed: 126,
      rankPoints: 3486,
      level: 42,
    });
    assert.equal(resolvePlayerLevel(stalePlayerWith126Matches), 43);

    rankStore.updatePlayer(stalePlayerWith126Matches);
    assert.equal(
      rankStore.getSnapshot().userStats?.level,
      43,
      'RankStore must normalize Level from matchesPlayed consistently'
    );

    // Verify top-100 merge preserves LP without altering user level rule
    const merged = buildMergedLeaderboard([], makeLeaderboardUsers(10), {
      ...stalePlayerWith126Matches,
      level: 43,
    });
    const me = merged.find((u) => u.isCurrentUser);
    assert.equal(me?.rankPoints, 3486);
  });

  rankStore.setFetcherForTests(null);
  rankStore.resetForTests();

  console.log(`\nLeaderboard Sync & Level Tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
