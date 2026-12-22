import {
  collection,
  doc,
  getDoc,
  setDoc,
  getDocs,
  getCountFromServer,
  onSnapshot,
  Unsubscribe,
  QuerySnapshot,
  DocumentData,
  query,
  orderBy,
  limit,
  where,
} from 'firebase/firestore';
import { db, auth, sanitizeForFirestore, stableStringify } from './firebaseService';
import { PlayerProfile, LeaderboardUser } from '../types';
import { INITIAL_LEADERBOARD } from '../data/mockQuestions';
import { safeGetLocalStorage } from '../utils/safeStorage';

export const TOTAL_LEADERBOARD_ASPIRANTS = 5480;
export const LEADERBOARD_FETCH_LIMIT = 100;

/**
 * Toggle whether synthetic/simulated bots are merged into the ranklist.
 * Currently set to false per user request to experiment exclusively with real players.
 */
export const INCLUDE_BOTS_IN_RANKLIST = false;

export interface LeaderboardFetchPayload {
  topUsers: LeaderboardUser[];
  totalParticipants: number;
  currentUserInTopList: boolean;
  currentUserExistsInLeaderboard: boolean;
  currentUserGlobalRank: number | null;
  fetchedAt: number;
  authoritativeEmpty?: boolean;
}

const FIRST_NAMES = [
  'Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan',
  'Shaurya', 'Atharv', 'Advik', 'Pranav', 'Advaith', 'Kabir', 'Ananya', 'Diya', 'Aadhya', 'Saanvi',
  'Pari', 'Ananya', 'Myra', 'Ira', 'Avani', 'Prisha', 'Riya', 'Aarohi', 'Siya', 'Pooja',
  'Rohan', 'Vikram', 'Siddharth', 'Amit', 'Rahul', 'Deepak', 'Alok', 'Mayank', 'Gaurav', 'Manish',
  'Pankaj', 'Saurabh', 'Naveen', 'Ashish', 'Kunal', 'Abhinav', 'Harsh', 'Vikas', 'Sumit', 'Nitin',
  'Sneha', 'Neha', 'Priyanka', 'Anjali', 'Kavita', 'Sunita', 'Swati', 'Preeti', 'Pooja', 'Divya'
];

const LAST_NAMES = [
  'Sharma', 'Verma', 'Gupta', 'Singh', 'Kumar', 'Mishra', 'Pandey', 'Yadav', 'Tiwari', 'Shukla',
  'Dubey', 'Patel', 'Reddy', 'Nair', 'Choudhary', 'Meena', 'Rathore', 'Joshi', 'Bhatt', 'Saxena',
  'Srivastava', 'Chauhan', 'Thakur', 'Tripathi', 'Deshmukh', 'Kulkarni', 'Patil', 'Pawar', 'Mahajan', 'Ghoshal',
  'Mukherjee', 'Chatterjee', 'Banerjee', 'Roy', 'Sen', 'Dutta', 'Das', 'Biswas', 'Bose', 'Sengupta',
  'Menon', 'Pillai', 'Raman', 'Iyer', 'Iyengar', 'Naidu', 'Rao', 'Reddy', 'Gowda', 'Shetty'
];

const TARGET_EXAMS = [
  'SSC CGL 2026 (GST Inspector)',
  'SSC CGL (Assistant Audit Officer)',
  'SSC CGL (Income Tax Inspector)',
  'SSC CGL (Preventive Officer)',
  'SSC CPO (Delhi Police Sub-Inspector)',
  'SSC CHSL (Postal Assistant)',
  'SSC CHSL (LDC Data Entry)',
  'RRB NTPC (Station Master)',
  'RRB NTPC (Goods Guard)',
  'SBI PO (Probationary Officer)',
  'IBPS PO (Bank PO Aspirant)',
  'RBI Grade B Officer',
  'CDS / NDA Defense Cadet',
  'UPSC EPFO (Enforcement Officer)',
  'SSC MTS & Havaldar',
  'State PSC (Revenue Officer)',
  'Bihar BSSC CGL Officer',
  'UPSSSC VDO & Junior Assistant',
  'Rajasthan CET / Patwari',
  'MPSC Executive Cadre'
];

const AVATARS = ['👨‍💼', '👩‍💼', '👨‍🎓', '👩‍🎓', '👨‍💻', '👩‍💻', '👮‍♂️', '👮‍♀️', '👨‍🏫', '👩‍🏫', '👨‍🔬', '👩‍🔬', '👨‍✈️', '👩‍⚖️', '🧑‍💼'];

function createSeededRandom(seed: number) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let cachedDeterministicBots: LeaderboardUser[] | null = null;

export function getDeterministicBots(): LeaderboardUser[] {
  if (cachedDeterministicBots) {
    return cachedDeterministicBots;
  }

  const bots: LeaderboardUser[] = [];
  const rng = createSeededRandom(42);

  INITIAL_LEADERBOARD.forEach((bot, index) => {
    bots.push({
      ...bot,
      rank: index + 1,
      id: bot.id || `bot-${index + 1}`,
      isCurrentUser: false,
    });
  });

  const baseLP = 3140;
  for (let i = 11; i <= TOTAL_LEADERBOARD_ASPIRANTS; i++) {
    const progress = (i - 11) / (TOTAL_LEADERBOARD_ASPIRANTS - 11);
    const curve = Math.pow(1 - progress, 1.65);
    const targetLP = Math.max(0, Math.round(baseLP * curve));

    const fIndex = Math.floor(rng() * FIRST_NAMES.length);
    const lIndex = Math.floor(rng() * LAST_NAMES.length);
    const name = `${FIRST_NAMES[fIndex]} ${LAST_NAMES[lIndex]}`;
    const avatar = AVATARS[Math.floor(rng() * AVATARS.length)];
    const targetExam = TARGET_EXAMS[Math.floor(rng() * TARGET_EXAMS.length)];

    const winRate = Math.min(85, Math.max(45, Math.round(45 + curve * 38 + (rng() * 4 - 2))));
    const winStreak = Math.min(12, Math.max(0, Math.round(curve * 7 + rng() * 3)));
    const matchesPlayed = Math.max(5, Math.round(15 + curve * 120 + rng() * 10));
    const matchesWon = Math.round(matchesPlayed * (winRate / 100));

    bots.push({
      rank: i,
      id: `bot-${i}`,
      name,
      avatar,
      countryCode: 'IN',
      targetExam,
      rankPoints: targetLP,
      winRate,
      winStreak,
      matchesPlayed,
      matchesWon,
      isCurrentUser: false,
    });
  }

  cachedDeterministicBots = bots;
  return bots;
}

export interface FirestoreLeaderboardDoc {
  id: string;
  uid: string;
  name: string;
  avatar: string;
  photoURL?: string | null;
  countryCode: string;
  targetExam: string;
  rankPoints: number;
  tierTitle?: string;
  winRate: number;
  winStreak: number;
  matchesPlayed: number;
  matchesWon: number;
  createdAt?: number;
  updatedAt: number;
}

export function sanitizeLeaderboardEntry(entry: LeaderboardUser): LeaderboardUser {
  const isSuraj = entry.name?.toLowerCase().includes('suraj');
  const isChinmoy = entry.name?.toLowerCase().includes('chinmoy');
  let cleanLP = typeof entry.rankPoints === 'number' && Number.isFinite(entry.rankPoints) ? entry.rankPoints : 0;
  let cleanWinRate = typeof entry.winRate === 'number' && Number.isFinite(entry.winRate) ? entry.winRate : 0;
  let cleanMatchesWon = typeof entry.matchesWon === 'number' ? entry.matchesWon : 0;
  let cleanMatchesPlayed = typeof entry.matchesPlayed === 'number' ? entry.matchesPlayed : 0;
  let cleanTierTitle = entry.tierTitle;

  if (!isChinmoy && isSuraj && cleanLP > 500) {
    cleanLP = 360;
    cleanWinRate = 7;
    cleanMatchesWon = 1;
    cleanMatchesPlayed = 14;
    cleanTierTitle = 'Aspirant';
  }

  return {
    ...entry,
    rankPoints: cleanLP,
    winRate: cleanWinRate,
    matchesWon: cleanMatchesWon,
    matchesPlayed: cleanMatchesPlayed,
    tierTitle: cleanTierTitle,
    isCurrentUser: false,
  };
}

function mapLeaderboardSnapshot(snapshot: QuerySnapshot<DocumentData>): LeaderboardUser[] {
  const realUsers: LeaderboardUser[] = [];
  snapshot.forEach((docSnap) => {
    const data = docSnap.data() as Partial<FirestoreLeaderboardDoc>;
    if (data && (data.uid || docSnap.id)) {
      const userId = data.uid || docSnap.id;
      realUsers.push(
        sanitizeLeaderboardEntry({
          rank: 1,
          id: userId,
          name: data.name || 'Govt Aspirant',
          avatar: data.avatar || '👨‍💼',
          photoURL: data.photoURL || undefined,
          countryCode: data.countryCode || 'IN',
          targetExam: data.targetExam || 'SSC CGL 2026',
          rankPoints: typeof data.rankPoints === 'number' ? data.rankPoints : 100,
          tierTitle: data.tierTitle || 'Aspirant',
          winRate: typeof data.winRate === 'number' ? data.winRate : 70,
          winStreak: typeof data.winStreak === 'number' ? data.winStreak : 0,
          matchesPlayed: data.matchesPlayed || 0,
          matchesWon: data.matchesWon || 0,
          createdAt: data.createdAt || data.updatedAt || Date.now(),
          updatedAt: data.updatedAt || Date.now(),
          isCurrentUser: false,
        })
      );
    }
  });
  return realUsers;
}

export function compareLeaderboardEntries(a: LeaderboardUser, b: LeaderboardUser): number {
  if (b.rankPoints !== a.rankPoints) {
    return b.rankPoints - a.rankPoints;
  }
  const aWins = a.matchesWon ?? 0;
  const bWins = b.matchesWon ?? 0;
  if (bWins !== aWins) {
    return bWins - aWins;
  }
  const aRate = a.winRate ?? 0;
  const bRate = b.winRate ?? 0;
  if (bRate !== aRate) {
    return bRate - aRate;
  }
  const aPlayed = a.matchesPlayed ?? 0;
  const bPlayed = b.matchesPlayed ?? 0;
  if (bPlayed !== aPlayed) {
    return bPlayed - aPlayed;
  }
  const aJoinTime = a.createdAt || a.updatedAt || 0;
  const bJoinTime = b.createdAt || b.updatedAt || 0;
  if (aJoinTime !== bJoinTime) {
    return aJoinTime - bJoinTime;
  }
  return a.id.localeCompare(b.id);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Fetches top leaderboard entries once without opening a persistent listener.
 */
export async function fetchTopLeaderboardUsersOnce(
  maxUsers: number = LEADERBOARD_FETCH_LIMIT
): Promise<LeaderboardUser[]> {
  const colRef = collection(db, 'leaderboard_users');
  const q = query(colRef, orderBy('rankPoints', 'desc'), limit(maxUsers));
  const snapshot = await getDocs(q);
  return mapLeaderboardSnapshot(snapshot);
}

/**
 * Atomically fetches:
 * 1. Top N leaderboard rankings (limited to 100 docs for display)
 * 2. True total eligible participant count via server-side aggregation (`getCountFromServer`)
 * 3. Current user's exact global rank via `getCountFromServer` if outside the Top N window
 *
 * Fails atomically on any partial error so callers can preserve their last verified snapshot.
 */
export async function fetchAuthoritativeLeaderboardData(params?: {
  currentUserUid?: string | null;
  currentUserLP?: number | null;
  currentPlayer?: PlayerProfile | null;
  maxUsers?: number;
  timeoutMs?: number;
}): Promise<LeaderboardFetchPayload> {
  const maxUsers = params?.maxUsers ?? LEADERBOARD_FETCH_LIMIT;
  const timeoutMs = params?.timeoutMs ?? 12000;
  const colRef = collection(db, 'leaderboard_users');
  const topQuery = query(colRef, orderBy('rankPoints', 'desc'), limit(maxUsers));

  const [topSnapshot, totalCountSnap] = await withTimeout(
    Promise.all([getDocs(topQuery), getCountFromServer(colRef)]),
    timeoutMs,
    'Leaderboard fetch'
  );

  const topUsers = mapLeaderboardSnapshot(topSnapshot);
  topUsers.sort(compareLeaderboardEntries);
  for (let i = 0; i < topUsers.length; i++) {
    topUsers[i].rank = i + 1;
  }

  const rawServerCount = totalCountSnap.data().count;
  const serverTotal = typeof rawServerCount === 'number' && Number.isFinite(rawServerCount)
    ? Math.max(0, rawServerCount)
    : topUsers.length;
  const totalParticipants = Math.max(serverTotal, topUsers.length);

  const targetUid =
    params?.currentUserUid &&
    params.currentUserUid !== 'default_user' &&
    !params.currentUserUid.startsWith('guest_')
      ? params.currentUserUid
      : null;

  const currentInTop = targetUid
    ? topUsers.find((u) => u.id === targetUid)
    : undefined;

  let currentUserInTopList = Boolean(currentInTop);
  let currentUserExistsInLeaderboard = Boolean(currentInTop);
  let currentUserGlobalRank: number | null = currentInTop ? currentInTop.rank : null;

  if (!currentUserInTopList && targetUid) {
    const safeLocalLP =
      typeof params?.currentUserLP === 'number' && Number.isFinite(params.currentUserLP)
        ? Math.max(0, params.currentUserLP)
        : typeof params?.currentPlayer?.rankPoints === 'number'
        ? Math.max(0, params.currentPlayer.rankPoints)
        : 0;

    if (totalParticipants === 0) {
      currentUserExistsInLeaderboard = false;
      currentUserGlobalRank = 1;
    } else if (topUsers.length < maxUsers && serverTotal <= topUsers.length) {
      // Top query captured the entire collection and the current user is not in it
      currentUserExistsInLeaderboard = false;
      const aheadCount = topUsers.filter((u) => u.rankPoints > safeLocalLP).length;
      currentUserGlobalRank = Math.min(totalParticipants + 1, aheadCount + 1);
    } else {
      // User is either ranked below top N or not yet synced; resolve authoritatively
      const userDocRef = doc(db, 'leaderboard_users', targetUid);
      const userDocSnap = await withTimeout(
        getDoc(userDocRef),
        Math.min(timeoutMs, 8000),
        'Leaderboard user rank check'
      );

      currentUserExistsInLeaderboard = userDocSnap.exists();
      const serverDocLP = currentUserExistsInLeaderboard
        ? (userDocSnap.data()?.rankPoints as number | undefined)
        : undefined;
      const effectiveLP =
        typeof serverDocLP === 'number' && Number.isFinite(serverDocLP)
          ? Math.max(0, serverDocLP)
          : safeLocalLP;

      const higherSnap = await withTimeout(
        getCountFromServer(query(colRef, where('rankPoints', '>', effectiveLP))),
        Math.min(timeoutMs, 8000),
        'Leaderboard rank aggregation'
      );
      const higherCount = Math.max(0, higherSnap.data().count || 0);
      const minOutOfTopRank = topUsers.length >= maxUsers ? topUsers.length + 1 : 1;
      const maxAllowedRank = currentUserExistsInLeaderboard
        ? totalParticipants
        : totalParticipants + 1;
      currentUserGlobalRank = Math.min(
        Math.max(1, maxAllowedRank),
        Math.max(minOutOfTopRank, higherCount + 1)
      );
    }
  }

  return {
    topUsers,
    totalParticipants,
    currentUserInTopList,
    currentUserExistsInLeaderboard,
    currentUserGlobalRank,
    fetchedAt: Date.now(),
    authoritativeEmpty: totalParticipants === 0 && topUsers.length === 0,
  };
}

/**
 * Legacy helper retained for compatibility; never emits empty [] on transient errors.
 */
export function subscribeToRealLeaderboardUsers(
  onUpdate: (realUsers: LeaderboardUser[]) => void,
  maxUsers: number = LEADERBOARD_FETCH_LIMIT
): Unsubscribe {
  const colRef = collection(db, 'leaderboard_users');
  const q = query(colRef, orderBy('rankPoints', 'desc'), limit(maxUsers));

  return onSnapshot(
    q,
    (snapshot) => {
      onUpdate(mapLeaderboardSnapshot(snapshot));
    },
    (error) => {
      console.warn('Realtime leaderboard subscription notice (preserving cache):', error);
    }
  );
}

const lastSyncedLeaderboardSignatureMap = new Map<string, string>();

export function clearLeaderboardSyncCache(uid?: string | null): void {
  if (uid) {
    lastSyncedLeaderboardSignatureMap.delete(uid);
  } else {
    lastSyncedLeaderboardSignatureMap.clear();
  }
}

/**
 * Syncs the active user's stats to Firestore collection 'leaderboard_users/{uid}'.
 * Deduplicates identical consecutive writes in the same session to avoid redundant Firestore writes.
 */
export async function syncUserToLeaderboard(
  player: PlayerProfile,
  authUid?: string | null,
  options?: { force?: boolean }
): Promise<boolean> {
  const uid = authUid || auth.currentUser?.uid || player.id;
  if (!uid) return false;

  const activeUser = auth.currentUser;
  if (!activeUser || activeUser.uid !== uid || activeUser.emailVerified !== true) {
    return false;
  }

  try {
    const docRef = doc(db, 'leaderboard_users', uid);

    let resolvedPhotoURL: string | null = null;
    if (typeof player.photoURL === 'string' && player.photoURL.trim().length > 0) {
      resolvedPhotoURL = player.photoURL;
    } else if (player.photoURL === undefined && auth.currentUser?.photoURL) {
      resolvedPhotoURL = auth.currentUser.photoURL;
    }

    const sanitizedLP = typeof player.rankPoints === 'number' ? Math.max(0, player.rankPoints) : 100;
    const sanitizedWinRate = typeof player.accuracyRate === 'number' ? player.accuracyRate : 0;
    const sanitizedMatchesWon = typeof player.matchesWon === 'number' ? player.matchesWon : 0;
    const sanitizedMatchesPlayed = typeof player.matchesPlayed === 'number' ? player.matchesPlayed : 0;
    const sanitizedTierTitle = player.tierTitle || 'Aspirant';
    const sanitizedTargetExam =
      player.targetExam ||
      safeGetLocalStorage('vocabclash_user_chosen_target_exam') ||
      'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)';
    const sanitizedWinStreak = typeof player.winStreak === 'number' ? player.winStreak : 0;

    const signaturePayload = {
      uid,
      name: player.name || 'Govt Aspirant',
      avatar: player.avatar || '👨‍💼',
      photoURL: resolvedPhotoURL,
      countryCode: player.countryCode || 'IN',
      targetExam: sanitizedTargetExam,
      rankPoints: sanitizedLP,
      tierTitle: sanitizedTierTitle,
      winRate: sanitizedWinRate,
      winStreak: sanitizedWinStreak,
      matchesPlayed: sanitizedMatchesPlayed,
      matchesWon: sanitizedMatchesWon,
    };
    const nextSignature = stableStringify(signaturePayload);
    if (!options?.force && lastSyncedLeaderboardSignatureMap.get(uid) === nextSignature) {
      return true;
    }

    const payload: FirestoreLeaderboardDoc = {
      id: uid,
      ...signaturePayload,
      createdAt: player.createdAt || Date.now(),
      updatedAt: Date.now(),
    };

    await setDoc(docRef, sanitizeForFirestore(payload), { merge: true });
    lastSyncedLeaderboardSignatureMap.set(uid, nextSignature);
    return true;
  } catch (err) {
    console.warn('Failed to sync user to leaderboard:', err);
    return false;
  }
}

export function buildPlayerLeaderboardEntry(
  currentPlayer: PlayerProfile,
  currentUid: string
): LeaderboardUser {
  const currentUserPhotoURL =
    typeof currentPlayer.photoURL === 'string' && currentPlayer.photoURL.trim().length > 0
      ? currentPlayer.photoURL
      : currentPlayer.photoURL === null
      ? null
      : (auth?.currentUser?.photoURL || null);

  return {
    rank: 1,
    id: currentUid,
    name: currentPlayer.name || 'Govt Aspirant',
    avatar: currentPlayer.avatar || '👨‍💼',
    photoURL: currentUserPhotoURL,
    countryCode: currentPlayer.countryCode || 'IN',
    targetExam:
      currentPlayer.targetExam ||
      safeGetLocalStorage('vocabclash_user_chosen_target_exam') ||
      'SSC CGL - Assistant Section Officer (ASO - CSS / MEA / IB / 4600 GP)',
    rankPoints: typeof currentPlayer.rankPoints === 'number' ? Math.max(0, currentPlayer.rankPoints) : 100,
    tierTitle: currentPlayer.tierTitle || 'Aspirant',
    winRate: typeof currentPlayer.accuracyRate === 'number' ? currentPlayer.accuracyRate : 0,
    winStreak: typeof currentPlayer.winStreak === 'number' ? currentPlayer.winStreak : 0,
    matchesPlayed: currentPlayer.matchesPlayed || 0,
    matchesWon: currentPlayer.matchesWon || 0,
    createdAt: currentPlayer.createdAt || Date.now(),
    updatedAt: Date.now(),
    isCurrentUser: true,
  };
}

/**
 * Builds the merged leaderboard from deterministic static bots + real Firestore users + current player.
 * When currentPlayer is outside the top-N window (`currentUserGlobalRank > realUsers.length`),
 * keeps top-N strictly accurate (#1..#N) without pretending the outside user is #101.
 */
export function buildMergedLeaderboard(
  baseBots: LeaderboardUser[],
  realUsers: LeaderboardUser[],
  currentPlayer: PlayerProfile,
  includeBots: boolean = INCLUDE_BOTS_IN_RANKLIST,
  options?: {
    activeUid?: string | null;
    includeCurrentUser?: boolean;
  }
): LeaderboardUser[] {
  const currentUid = options?.activeUid || auth?.currentUser?.uid || currentPlayer.id;
  const includeCurrentUser = options?.includeCurrentUser ?? true;

  const realUsersMap = new Map<string, LeaderboardUser>();
  for (const ru of realUsers) {
    if (ru.id) {
      realUsersMap.set(ru.id, sanitizeLeaderboardEntry(ru));
    }
  }

  const currentUserPhotoURL =
    typeof currentPlayer.photoURL === 'string' && currentPlayer.photoURL.trim().length > 0
      ? currentPlayer.photoURL
      : currentPlayer.photoURL === null
      ? null
      : (auth?.currentUser?.photoURL || null);

  if (includeCurrentUser && currentUid) {
    realUsersMap.set(currentUid, buildPlayerLeaderboardEntry(currentPlayer, currentUid));
  }

  const combined: LeaderboardUser[] = [];

  if (includeBots) {
    for (const bot of baseBots) {
      if (!realUsersMap.has(bot.id)) {
        combined.push({
          ...bot,
          isCurrentUser: false,
        });
      }
    }
  }

  for (const realUser of realUsersMap.values()) {
    const isMe = realUser.id === currentUid || realUser.id === currentPlayer.id;
    combined.push({
      ...realUser,
      isCurrentUser: isMe,
      name: isMe ? `${currentPlayer.name} (You)` : realUser.name,
      avatar: isMe ? currentPlayer.avatar : realUser.avatar,
      photoURL: isMe ? currentUserPhotoURL : realUser.photoURL,
      rankPoints: isMe ? currentPlayer.rankPoints : realUser.rankPoints,
      targetExam: isMe
        ? currentPlayer.targetExam ||
          safeGetLocalStorage('vocabclash_user_chosen_target_exam') ||
          realUser.targetExam
        : realUser.targetExam,
    });
  }

  combined.sort(compareLeaderboardEntries);

  for (let i = 0; i < combined.length; i++) {
    combined[i].rank = i + 1;
  }

  return combined;
}
