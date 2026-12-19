import { initializeApp, getApps } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
] as const;

const app = getApps().find((a) => a.name === '[DEFAULT]') ?? initializeApp(firebaseConfig);
export const auth = getAuth(app);
void setPersistence(auth, indexedDBLocalPersistence).catch(() =>
  setPersistence(auth, browserLocalPersistence).catch(() => {}),
);

// Dedicated secondary Auth instance for YouTube OAuth so connecting a different YouTube Google
// account or Brand Account never overwrites the user's primary Firestore workspace session.
const youtubeOAuthApp =
  getApps().find((a) => a.name === 'youtube-oauth') ??
  initializeApp(firebaseConfig, 'youtube-oauth');
const youtubeOAuthAuth = getAuth(youtubeOAuthApp);
void setPersistence(youtubeOAuthAuth, inMemoryPersistence);

const configWithDb = firebaseConfig as typeof firebaseConfig & {
  firestoreDatabaseId?: string;
};
export const db = getFirestore(
  app,
  configWithDb.firestoreDatabaseId || 'ai-studio-35465f12-200a-4eca-b914-99e4b1e1e5be',
);

const YT_OAUTH_STORAGE_KEY = 'chroniclevault_yt_oauth_v1';
const LAST_EMAIL_STORAGE_KEY = 'chroniclevault_last_email_v1';
const YT_EMAIL_STORAGE_KEY = 'chroniclevault_yt_email_v1';
const YT_TOKEN_TTL_MS = 50 * 60 * 1000;

interface StoredYouTubeToken {
  accessToken: string;
  expiresAtMs: number;
  email?: string;
}

function readStoredEmailHint(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function saveEmailHint(key: string, email: string | null | undefined): void {
  if (!email) return;
  try {
    window.localStorage.setItem(key, email);
  } catch {
    // ignore storage errors
  }
}

function createYouTubeProvider(
  forceSelectAccount = false,
  loginHint?: string,
): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of YOUTUBE_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {};
  if (forceSelectAccount) {
    params.prompt = 'select_account consent';
  }
  if (loginHint && !forceSelectAccount) {
    params.login_hint = loginHint;
  }
  if (Object.keys(params).length > 0) {
    provider.setCustomParameters(params);
  }
  return provider;
}

function formatFirebasePopupError(err: unknown, contextLabel: string): Error {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  if (code === 'auth/popup-blocked') {
    return new Error(
      `Browser blocked the ${contextLabel} pop-up. Allow pop-ups for this site and tap again.`,
    );
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return new Error(
      `${contextLabel} pop-up was closed before completing. Please finish selecting your account and allowing permissions.`,
    );
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error(
      `This preview domain is not authorized for Google Sign-In yet (${window.location.hostname}).`,
    );
  }
  return err instanceof Error ? err : new Error(`Failed to complete ${contextLabel}.`);
}

// Validate Firestore connection on startup
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. Firestore client is offline.');
    }
  }
}
void testConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let cachedYouTubeAccessToken: string | null = null;
let cachedYouTubeExpiresAt = 0;

function persistYouTubeAccessToken(token: string, email?: string): void {
  const expiresAtMs = Date.now() + YT_TOKEN_TTL_MS;
  cachedYouTubeAccessToken = token;
  cachedYouTubeExpiresAt = expiresAtMs;
  try {
    const payload: StoredYouTubeToken = {
      accessToken: token,
      expiresAtMs,
      email,
    };
    window.localStorage.setItem(YT_OAUTH_STORAGE_KEY, JSON.stringify(payload));
    if (email) {
      saveEmailHint(YT_EMAIL_STORAGE_KEY, email);
    }
  } catch {
    // ignore storage errors
  }
}

export function getCachedYouTubeAccessToken(): string | null {
  if (cachedYouTubeAccessToken && Date.now() < cachedYouTubeExpiresAt) {
    return cachedYouTubeAccessToken;
  }
  try {
    const raw = window.localStorage.getItem(YT_OAUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredYouTubeToken;
    if (
      parsed &&
      typeof parsed.accessToken === 'string' &&
      parsed.accessToken &&
      typeof parsed.expiresAtMs === 'number' &&
      Date.now() < parsed.expiresAtMs
    ) {
      cachedYouTubeAccessToken = parsed.accessToken;
      cachedYouTubeExpiresAt = parsed.expiresAtMs;
      return parsed.accessToken;
    }
    window.localStorage.removeItem(YT_OAUTH_STORAGE_KEY);
  } catch {
    // ignore malformed storage
  }
  cachedYouTubeAccessToken = null;
  cachedYouTubeExpiresAt = 0;
  return null;
}

export function getYouTubeTokenExpiresInMinutes(): number {
  const tok = getCachedYouTubeAccessToken();
  if (!tok || cachedYouTubeExpiresAt <= Date.now()) return 0;
  return Math.max(0, Math.round((cachedYouTubeExpiresAt - Date.now()) / 60_000));
}

export function clearCachedYouTubeAccessToken(): void {
  cachedYouTubeAccessToken = null;
  cachedYouTubeExpiresAt = 0;
  try {
    window.localStorage.removeItem(YT_OAUTH_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function subscribeAuth(
  callback: (user: User | null) => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user?.email) {
      saveEmailHint(LAST_EMAIL_STORAGE_KEY, user.email);
    }
    callback(user);
  });
}

export async function signInWithGoogleAndYouTube(
  forceSelectAccount = false,
): Promise<{ user: User; accessToken: string | null }> {
  const hint = readStoredEmailHint(LAST_EMAIL_STORAGE_KEY);
  const provider = createYouTubeProvider(forceSelectAccount, hint || undefined);
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (result.user.email) {
      saveEmailHint(LAST_EMAIL_STORAGE_KEY, result.user.email);
    }
    if (credential?.accessToken) {
      persistYouTubeAccessToken(credential.accessToken, result.user.email ?? undefined);
      return { user: result.user, accessToken: credential.accessToken };
    }
    return { user: result.user, accessToken: getCachedYouTubeAccessToken() };
  } catch (err: unknown) {
    throw formatFirebasePopupError(err, 'Google Sign-In');
  }
}

export async function connectOrRefreshYouTubeToken(
  forceSelectAccount = false,
): Promise<string> {
  const ytHint =
    readStoredEmailHint(YT_EMAIL_STORAGE_KEY) ||
    readStoredEmailHint(LAST_EMAIL_STORAGE_KEY);
  const provider = createYouTubeProvider(forceSelectAccount, ytHint || undefined);
  try {
    const result = await signInWithPopup(youtubeOAuthAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google did not return a YouTube API access token. Please allow the YouTube upload permissions on the Google consent screen.',
      );
    }
    persistYouTubeAccessToken(
      credential.accessToken,
      result.user.email ?? (ytHint || undefined),
    );
    return credential.accessToken;
  } catch (err: unknown) {
    throw formatFirebasePopupError(err, 'YouTube connection');
  }
}

export async function signOutAccount(): Promise<void> {
  clearCachedYouTubeAccessToken();
  await Promise.allSettled([signOut(auth), signOut(youtubeOAuthAuth)]);
}
