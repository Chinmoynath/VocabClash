import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Minimal browser globals mock for Node execution under tsx
const store = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
  setItem: (key: string, value: string) => {
    store.set(key, String(value));
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
  clear: () => {
    store.clear();
  },
};

const openedUrls: Array<{ url: string; target?: string }> = [];

(globalThis as any).localStorage = localStorageMock;
(globalThis as any).document = { referrer: '' };
(globalThis as any).window = {
  localStorage: localStorageMock,
  open: (url: string, target?: string) => {
    openedUrls.push({ url, target });
    return {};
  },
};

import {
  PLAY_STORE_REVIEW_URL,
  PLAY_STORE_REVIEW_STORAGE_KEY,
  diffLocalCalendarDays,
  isVocabClashMobileApp,
  recordMobileAppUsageDay,
  isPlayStoreReviewEligible,
  markPlayStoreReviewShown,
  snoozePlayStoreReview,
  declinePlayStoreReview,
  acceptPlayStoreReviewAndOpenStore,
  getPlayStoreReviewState,
} from '../src/services/playStoreReviewService';

function setCapacitorAndroidMock(enabled: boolean) {
  if (enabled) {
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    };
  } else {
    delete (globalThis as any).window.Capacitor;
  }
}

function resetState() {
  store.clear();
  openedUrls.length = 0;
  (globalThis as any).document.referrer = '';
  setCapacitorAndroidMock(false);
}

async function runTests() {
  // 1. Web browsers must NEVER be treated as the mobile app or record/show review prompts
  resetState();
  assert.equal(isVocabClashMobileApp(), false, 'Standard browser must not qualify as mobile app');
  const webState = recordMobileAppUsageDay('2026-12-01');
  assert.equal(webState.activeDates.length, 0, 'Web sessions must not accumulate mobile usage days');
  assert.equal(isPlayStoreReviewEligible('2026-12-05'), false, 'Web must never show Play Store popup');

  // 2. TWA referrer detection works strictly for in.vocabclash.twa
  resetState();
  (globalThis as any).document.referrer = 'android-app://in.vocabclash.twa';
  assert.equal(isVocabClashMobileApp(), true, 'Play Store TWA for in.vocabclash.twa must be detected');

  // 3. Capacitor Android detection + Days 1-4 quiet, Day 5 trigger
  resetState();
  setCapacitorAndroidMock(true);
  assert.equal(isVocabClashMobileApp(), true, 'Capacitor Android must be detected as mobile app');

  for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) {
    const eligible = isPlayStoreReviewEligible(day, { ignoreAdCooldown: true });
    assert.equal(eligible, false, `Must stay silent before Day 5 (${day})`);
  }
  assert.equal(getPlayStoreReviewState().activeDates.length, 4);

  // Day 5 triggers
  assert.equal(
    isPlayStoreReviewEligible('2026-12-05', { ignoreAdCooldown: true }),
    true,
    'Must become eligible on the 5th active day'
  );

  // Marking shown on Day 5 suppresses re-opening later on the same day
  markPlayStoreReviewShown('2026-12-05');
  assert.equal(
    isPlayStoreReviewEligible('2026-12-05', { ignoreAdCooldown: true }),
    false,
    'Must not prompt twice on the same calendar day'
  );

  // 4. "Later" snooze waits 5 full days and then repeats
  snoozePlayStoreReview('2026-12-05');
  for (const day of ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']) {
    assert.equal(
      isPlayStoreReviewEligible(day, { ignoreAdCooldown: true }),
      false,
      `Snooze must hold off during days 1-4 after Later (${day})`
    );
  }
  assert.equal(
    isPlayStoreReviewEligible('2026-12-10', { ignoreAdCooldown: true }),
    true,
    'Snooze must re-trigger 5 days after Later'
  );

  // Repeatable "Later" snooze across month/year boundary
  snoozePlayStoreReview('2026-12-29');
  assert.equal(isPlayStoreReviewEligible('2027-01-02', { ignoreAdCooldown: true }), false);
  assert.equal(isPlayStoreReviewEligible('2027-01-03', { ignoreAdCooldown: true }), true);
  assert.equal(diffLocalCalendarDays('2026-12-29', '2027-01-03'), 5);

  // 5. "No, Thanks" permanently opts out
  declinePlayStoreReview('2027-01-03');
  assert.equal(getPlayStoreReviewState().status, 'declined');
  assert.equal(isPlayStoreReviewEligible('2027-01-10', { ignoreAdCooldown: true }), false);
  assert.equal(isPlayStoreReviewEligible('2027-06-01', { ignoreAdCooldown: true }), false);

  // 6. "Let's Go! Rate on Play Store" marks rated and opens exact Play Store listing with _system
  resetState();
  setCapacitorAndroidMock(true);
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']) {
    recordMobileAppUsageDay(day);
  }
  const ratedState = await acceptPlayStoreReviewAndOpenStore('2026-12-05');
  assert.equal(ratedState.status, 'rated');
  assert.equal(openedUrls.length, 1, 'Tapping Lets Go must open external store URL');
  assert.equal(
    openedUrls[0].url,
    'https://play.google.com/store/apps/details?id=in.vocabclash.twa&pcampaignid=web_share'
  );
  assert.equal(openedUrls[0].target, '_system', 'Android Capacitor should route Play link to _system');
  assert.equal(isPlayStoreReviewEligible('2026-12-20', { ignoreAdCooldown: true }), false);

  // 7. Ad cooldown collision guard
  resetState();
  setCapacitorAndroidMock(true);
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']) {
    recordMobileAppUsageDay(day);
  }
  localStorageMock.setItem('vocabclash_last_ad_ts_v1', String(Date.now()));
  assert.equal(
    isPlayStoreReviewEligible('2026-12-05'),
    false,
    'Must defer during active Study Break ad cooldown'
  );

  // 8. Verify persistence key & exact URL constant
  assert.equal(PLAY_STORE_REVIEW_STORAGE_KEY, 'vocabclash_play_store_review_v1');
  assert.equal(
    PLAY_STORE_REVIEW_URL,
    'https://play.google.com/store/apps/details?id=in.vocabclash.twa&pcampaignid=web_share'
  );

  // 9. Static check of PlayStoreReviewModal Day/Night theming & 3 options
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PlayStoreReviewModal.tsx'),
    'utf8'
  );
  assert.ok(modalSource.includes('useTheme'), 'Modal must subscribe to Day/Night ThemeContext');
  assert.ok(modalSource.includes('VocabClashLogo'), 'Modal must render VocabClashLogo');
  assert.ok(modalSource.includes("Let&apos;s Go! Rate on Play Store"), 'Modal must include Lets Go button');
  assert.ok(modalSource.includes('>Later<'), 'Modal must include Later button');
  assert.ok(modalSource.includes('>No, Thanks<'), 'Modal must include No button');

  console.log('ALL PLAY STORE REVIEW TESTS PASSED (10/10 scenarios)');
}

runTests().catch((err) => {
  console.error('Play Store review tests failed:', err);
  process.exit(1);
});
