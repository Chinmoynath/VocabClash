/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_ADSENSE_CLIENT_ID?: string;
  readonly VITE_GOOGLE_ADSENSE_SLOT_INTERSTITIAL?: string;
  readonly VITE_GOOGLE_ADSENSE_SLOT_BANNER?: string;
  readonly VITE_ADS_ENABLED?: string;
  readonly VITE_ADMOB_ENABLED?: string;
  readonly VITE_ADMOB_BANNER_ENABLED?: string;
  readonly VITE_ADMOB_PROD?: string;
  readonly VITE_GOOGLE_ADMOB_APP_ID?: string;
  readonly VITE_GOOGLE_ADMOB_UNIT_BANNER?: string;
  readonly VITE_GOOGLE_ADMOB_UNIT_INTERSTITIAL?: string;
  readonly VITE_FIREBASE_VAPID_KEY?: string;
  readonly VITE_FCM_VAPID_KEY?: string;
  readonly [key: string]: any;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
