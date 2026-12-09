// Backward-compatible bridge for legacy browsers that previously registered /service-worker.js.
// Delegates identically to canonical /sw.js so existing users upgrade smoothly without 404 errors.
importScripts('/sw.js');
