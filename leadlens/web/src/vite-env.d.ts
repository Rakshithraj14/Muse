/** Build settings; see .env.example. All optional, as the app works without them. */
interface ImportMetaEnv {
  readonly VITE_SYNC_ENABLED?: string;
  readonly VITE_API_URL?: string;
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_PAYMENTS_ENABLED?: string;
}
