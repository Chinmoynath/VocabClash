import { PlayerProfile } from '../types';

export const MATCHES_PER_LEVEL = 3;

/**
 * Normalizes a matchesPlayed counter to a non-negative integer.
 */
export function normalizeMatchesPlayed(matchesPlayed?: number | null): number {
  if (typeof matchesPlayed !== 'number' || !Number.isFinite(matchesPlayed)) {
    return 0;
  }
  return Math.max(0, Math.floor(matchesPlayed));
}

/**
 * Single authoritative Level calculation used across VocabClash.
 * Rule: Level starts at 1 and increases by 1 for every 3 matches played.
 * Independent of LP fluctuations and consistent across startup caches,
 * cloud reconciliation, match completion/forfeit, TopBar, DesktopSidebar,
 * and RankStore.
 */
export function calculateAuthoritativeLevel(matchesPlayed?: number | null): number {
  const safeMatches = normalizeMatchesPlayed(matchesPlayed);
  return Math.max(1, Math.floor(safeMatches / MATCHES_PER_LEVEL) + 1);
}

/**
 * Resolves the authoritative Level for a PlayerProfile object.
 */
export function resolvePlayerLevel(
  player?: Pick<PlayerProfile, 'matchesPlayed' | 'level'> | null
): number {
  return calculateAuthoritativeLevel(player?.matchesPlayed ?? 0);
}
