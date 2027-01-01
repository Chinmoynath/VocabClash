/**
 * Opt-in, local-only Firestore write diagnostic. Enabled with ?vcnet=1.
 * Never records identifiers, field values, headers, URL queries, or raw payloads.
 * Never transmits, retries, blocks, or changes a network request.
 */
type WriteSummary = { bytes: number; count: number; groups: Record<string, number>; fields: Record<string, number> };
const safeCollections = new Set([
  'users', 'vault_state', 'vault_chunks', 'review_progress', 'dailyChallenges', 'daily_challenges',
  'daily_challenge_reviews', 'leaderboard', 'top100_progress', 'attempts', 'question_bank',
  'question_bank_meta', 'notification_logs', 'battle_analytics', 'device_installations',
]);
const safeFields = new Set([
  'savedWords', 'items', 'tombstones', 'vaultChunkCount', 'vaultTotalCount', 'dailyChallengeHistory',
  'dailyChallenges', 'dailyTarget', 'player', 'streak', 'subscription', 'updatedAt', 'rankPoints',
  'practiceFilters', 'photoURL', 'reviewState',
]);

export function summarizeFirestoreWriteBody(body: string): WriteSummary {
  const result: WriteSummary = { bytes: body.length, count: 0, groups: {}, fields: {} };
  const add = (map: Record<string, number>, key: string) => { map[key] = (map[key] || 0) + 1; };
  const parseMessage = (text: string) => {
    try {
      const message = JSON.parse(text);
      const writes = Array.isArray(message?.writes) ? message.writes :
        Array.isArray(message?.data?.writes) ? message.data.writes : [];
      for (const write of writes) {
        const raw = write?.update?.name || write?.delete || write?.transform?.document || write?.verify;
        if (typeof raw !== 'string') continue;
        const path = raw.split('/documents/')[1];
        if (!path) continue;
        const seg = path.split('/');
        const collections = seg.filter((_, i) => i % 2 === 0).map(c => safeCollections.has(c) ? c : 'other');
        add(result.groups, collections.join('/') || 'other');
        result.count++;
        const fields = write?.update?.fields;
        if (fields && typeof fields === 'object') {
          // Counts known field names only; no value or custom field name is retained.
          for (const f of Object.keys(fields)) if (safeFields.has(f)) add(result.fields, f);
        }
      }
    } catch { /* message may contain handshake frames only */ }
  };
  if (body.trimStart().startsWith('{')) parseMessage(body);
  else {
    const params = new URLSearchParams(body);
    for (const [key, value] of params) {
      if (/^req\d+___data__$/.test(key)) parseMessage(value);
    }
  }
  return result;
}

function isWriteURL(value: string): boolean {
  try {
    const url = new URL(value, window.location.href);
    return url.hostname === 'firestore.googleapis.com' &&
      (url.pathname.endsWith('/Write/channel') || url.pathname.endsWith('documents:commit'));
  } catch { return false; }
}

function installProbe() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const key = 'vcnet_local_probe';
  let enabled = new URLSearchParams(location.search).get('vcnet') === '1';
  try {
    if (enabled) sessionStorage.setItem(key, '1');
    enabled ||= sessionStorage.getItem(key) === '1';
  } catch {}
  if (!enabled) return;

  let requestCount = 0;
  let totalBytes = 0;
  let largestBytes = 0;
  let totalWrites = 0;
  const groups: Record<string, number> = {};
  const fields: Record<string, number> = {};
  let stopped = false;
  let panel: HTMLDivElement | undefined;
  let output: HTMLPreElement | undefined;

  function report() {
    const lines = [
      'VocabClash local network diagnostic',
      `Write requests: ${requestCount}`,
      `Request body total: ${(totalBytes / 1000).toFixed(1)} KB; largest: ${(largestBytes / 1000).toFixed(1)} KB`,
      `Parsed document writes: ${totalWrites}`,
      ...Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([group, n]) => `${group}: ${n}`),
      'Known updated fields:',
      ...Object.entries(fields).sort((a, b) => b[1] - a[1]).map(([field, n]) => `${field}: ${n}`),
    ];
    return lines.join('\n');
  }

  function refresh() { if (output) output.textContent = report(); }
  function mount() {
    if (stopped || panel || !document.body) return;
    panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;z-index:2147483647;left:8px;right:8px;bottom:8px;max-width:520px;margin:auto;background:#111827;color:#fff;padding:10px;border:1px solid #64748b;border-radius:12px;font:12px/1.4 monospace;max-height:36vh;overflow:auto;box-shadow:0 2px 10px #0006;';
    output = document.createElement('pre');
    output.style.cssText = 'white-space:pre-wrap;margin:0 0 8px;';
    panel.append(output);
    const copy = document.createElement('button');
    copy.type = 'button'; copy.textContent = 'Copy summary';
    copy.style.cssText = 'padding:6px 10px;background:white;color:#111827;border-radius:6px;margin-right:8px;';
    copy.onclick = () => navigator.clipboard?.writeText(report()).then(() => { copy.textContent = 'Copied'; }).catch(() => { copy.textContent = 'Screenshot summary instead'; });
    const stop = document.createElement('button');
    stop.type = 'button'; stop.textContent = 'Close diagnostic';
    stop.style.cssText = 'padding:6px 10px;background:#334155;color:white;border-radius:6px;';
    stop.onclick = () => {
      stopped = true;
      try { sessionStorage.removeItem(key); } catch {}
      panel?.remove();
    };
    panel.append(copy, stop);
    document.body.append(panel);
    refresh();
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount, { once: true });

  function capture(body: unknown) {
    if (stopped) return;
    let text: string | undefined;
    if (typeof body === 'string') text = body;
    else if (body instanceof URLSearchParams) text = body.toString();
    if (text === undefined) return;
    const message = text;
    // Observe only. Parse after the current task so the SDK can submit first.
    setTimeout(() => {
      if (stopped) return;
      try {
        const sum = summarizeFirestoreWriteBody(message);
        requestCount++;
        totalBytes += sum.bytes;
        largestBytes = Math.max(largestBytes, sum.bytes);
        totalWrites += sum.count;
        for (const [k, n] of Object.entries(sum.groups)) groups[k] = (groups[k] || 0) + n;
        for (const [k, n] of Object.entries(sum.fields)) fields[k] = (fields[k] || 0) + n;
        refresh();
      } catch { /* probe must never affect app behavior */ }
    }, 0);
  }

  const nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      try {
        if (!stopped) {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (isWriteURL(url)) {
            if (init?.body != null) capture(init.body);
            else if (input instanceof Request && input.body) {
              void input.clone().text().then(capture).catch(() => {});
            }
          }
        }
      } catch {}
      return nativeFetch.call(window, input, init);
    };
  }

  const proto = XMLHttpRequest.prototype;
  const open = proto.open;
  const send = proto.send;
  const watched = new WeakMap<XMLHttpRequest, boolean>();
  proto.open = function (this: XMLHttpRequest, ...args: any[]) {
    try { watched.set(this, !stopped && isWriteURL(String(args[1]))); } catch {}
    return Reflect.apply(open, this, args);
  } as typeof open;
  proto.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    try { if (!stopped && watched.get(this)) capture(body); } catch {}
    return send.call(this, body);
  };
}

installProbe();
