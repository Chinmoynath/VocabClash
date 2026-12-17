/**
 * Adaptive typography helper for vocabulary words, idioms, and OWS prompts.
 * Keeps single words bold and prominent while scaling down longer phrases
 * on narrow mobile viewports so all 4 MCQ options remain visible without
 * clipping below the fold.
 */
export function getAdaptiveQuestionTextClass(
  text: string | undefined | null,
  variant: 'display' | 'compact' = 'display'
): string {
  const len = (text || '').trim().length;

  if (variant === 'compact') {
    if (len <= 18) return 'text-xl sm:text-2xl leading-snug';
    if (len <= 34) return 'text-lg sm:text-[22px] leading-snug';
    if (len <= 58) return 'text-base sm:text-xl leading-snug';
    if (len <= 90) return 'text-[15px] sm:text-lg leading-snug';
    return 'text-sm sm:text-base leading-snug';
  }

  if (len <= 18) return 'text-2xl sm:text-[26px] leading-snug';
  if (len <= 32) return 'text-xl sm:text-[24px] leading-snug';
  if (len <= 52) return 'text-[17px] sm:text-[22px] leading-snug';
  if (len <= 85) return 'text-[15px] sm:text-[19px] leading-snug';
  return 'text-sm sm:text-[17px] leading-snug';
}
