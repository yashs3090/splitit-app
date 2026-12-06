import type { SupabaseClient } from '@supabase/supabase-js';
import { AppleAuthenticationScope, type AppleAuthenticationFullName, type AppleAuthenticationSignInOptions } from 'expo-apple-authentication';

import { TIMED_OUT, within } from './asyncTimeout';
import { DISPLAY_NAME_MAX_LENGTH, normalizeDisplayName } from './displayName';
import type { SignInOutcome } from './oauth';
import type { SetDisplayNameIfEmptyResult } from './profile';

/**
 * Sign in with Apple, native iOS only (ADR 0028). Apple's sheet returns an identity token; Supabase
 * checks it (issuer, audience = the bundle id, and the nonce) and starts a session. Everything is
 * injected, like lib/oauth.ts, so it is unit-tested without a device. Never logs tokens or nonces.
 *
 * The nonce: a random raw value; Apple gets its SHA-256 (hex) and puts that in the token; Supabase
 * gets the raw value, hashes it and compares. So a token can't be replayed into another sign-in.
 *
 * The name: Apple sends the person's name only on the FIRST sign-in (and they may hide it), and the
 * id token never carries one, so handle_new_user makes the profile with display_name null. When Apple
 * did send a name, it is written to the user's metadata (full_name) and to profiles.display_name, but
 * only where display_name is still null. Otherwise the "What should friends call you?" step asks.
 */

/** Starting value, like the other request limits. Past it the call reads as failed. */
export const APPLE_SIGN_IN_TIMEOUT_MS = 15_000;

/** The error code expo-apple-authentication rejects with when the person closes Apple's sheet. */
export const APPLE_CANCELED = 'ERR_REQUEST_CANCELED';

/** Fixed copy. Neither Apple's nor the server's text is ever shown. */
export const APPLE_SIGN_IN_COPY = {
  /** Apple's CONTINUE button type reads "Continue with Apple", matching "Continue with Google" (SIWA-2). */
  button: 'Continue with Apple',
  /** Shown (and announced) while Apple's sheet or the exchange is running (review R6). */
  signingIn: 'Signing in…',
  /** The exchange passed its time limit; it may still land (review R3). */
  slow: "Apple sign-in is taking longer than usual. If it goes through, you'll be signed in.",
  /** A second try while the first exchange is still running. */
  stillWorking: 'Still signing you in with Apple. Give it a moment.',
  failed: "Apple sign-in didn't go through. Please try again.",
  notSetUp: "Apple sign-in isn't set up on the server yet.",
  network: "Couldn't reach the server. Check your connection and try again.",
} as const;

/** The parts of Apple's name the app uses. */
type AppleName = Pick<AppleAuthenticationFullName, 'givenName' | 'familyName'>;
type AppleCredential = { identityToken: string | null; fullName: AppleName | null };

export type AppleAuthClient = Pick<SupabaseClient['auth'], 'signInWithIdToken' | 'updateUser'>;

export type AppleSignInDeps = {
  /** AppleAuthentication.signInAsync */
  signInAsync: (options: AppleAuthenticationSignInOptions) => Promise<AppleCredential>;
  /** Crypto.getRandomBytes */
  randomBytes: (count: number) => Uint8Array;
  /** SHA-256 of a string, as lowercase hex (Crypto.digestStringAsync's default). */
  sha256Hex: (data: string) => Promise<string>;
  auth: AppleAuthClient;
  /** lib/profile.setDisplayNameIfEmpty */
  setDisplayNameIfEmpty: (userId: string, name: string) => Promise<SetDisplayNameIfEmptyResult>;
  /**
   * Told, as soon as the session exists, about the name write: it resolves with the name stored, or
   * null when nothing was (lib/useDisplayNameStatus.rememberDisplayNameWrite). Never rejects.
   */
  onNameWrite: (userId: string, write: Promise<string | null>) => void;
  /**
   * After a 'pending' outcome (the exchange passed its time limit), the late answer: 'signed-in'
   * (Apple's one-time name already saved) or 'error'. Called at most once. Never for other outcomes.
   */
  onLateResult?: (outcome: SignInOutcome) => void;
  timeoutMs?: number;
};

/**
 * SignInOutcome plus 'pending': the exchange with Supabase passed its time limit but is still
 * running. The original request is kept; its late answer goes to `onLateResult`.
 */
export type AppleSignInOutcome = SignInOutcome | { status: 'pending'; message: string };

// One Apple exchange at a time (review R3): a second attempt while the first exchange is still
// running, even past its time limit, is refused without opening Apple's sheet.
let exchangeInFlight = false;

/** Whether a Supabase exchange of an Apple token is still running. */
export function isAppleExchangeInFlight(): boolean {
  return exchangeInFlight;
}

/** Tests only. */
export function resetAppleSignInForTests(): void {
  exchangeInFlight = false;
}

/** A raw nonce (32 random bytes as hex) and its SHA-256 for Apple. */
export async function createNonce(
  randomBytes: (count: number) => Uint8Array,
  sha256Hex: (data: string) => Promise<string>,
): Promise<{ raw: string; hashed: string }> {
  const raw = Array.from(randomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
  return { raw, hashed: await sha256Hex(raw) };
}

/** Given and family name, normalized and cut to the database's 50 characters. Null when there's none. */
export function appleNameToDisplayName(fullName: AppleName | null | undefined): string | null {
  if (!fullName) return null;
  const joined = normalizeDisplayName([fullName.givenName ?? '', fullName.familyName ?? ''].join(' '));
  if (joined === '') return null;
  // Cut by code points (Postgres char_length), so an emoji is never split.
  return Array.from(joined).slice(0, DISPLAY_NAME_MAX_LENGTH).join('').trim();
}

function codeOf(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
}

/** Maps an Apple or Supabase error to fixed copy. */
export function describeAppleSignInError(err: unknown): string {
  const name = typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : '';
  const message = typeof err === 'object' && err !== null && 'message' in err ? String(err.message) : '';
  if (/not enabled|unsupported provider/i.test(message)) return APPLE_SIGN_IN_COPY.notSetUp;
  if (name === 'AuthRetryableFetchError' || /network request failed|failed to fetch|network/i.test(message)) {
    return APPLE_SIGN_IN_COPY.network;
  }
  return APPLE_SIGN_IN_COPY.failed;
}

/**
 * The whole native flow. Never throws. Ends on every path: 'cancelled' (silent) when the person
 * closes Apple's sheet; 'error' with copy for anything else; 'signed-in' once Supabase has a session
 * (the auth listener and the root layout's resume effect take it from there); 'pending' when the
 * exchange passed its time limit. Then the original request is kept: if it later succeeds, Apple's
 * one-time name is still saved, and onLateResult reports the late answer. Each Supabase call has a
 * time limit; Apple's own sheet has none, because the person may still be using it.
 */
export async function signInWithApple(deps: AppleSignInDeps): Promise<AppleSignInOutcome> {
  const limit = deps.timeoutMs ?? APPLE_SIGN_IN_TIMEOUT_MS;
  if (exchangeInFlight) return { status: 'error', message: APPLE_SIGN_IN_COPY.stillWorking };

  let credential: AppleCredential;
  let rawNonce: string;
  try {
    const nonce = await createNonce(deps.randomBytes, deps.sha256Hex);
    rawNonce = nonce.raw;
    credential = await deps.signInAsync({
      requestedScopes: [AppleAuthenticationScope.FULL_NAME, AppleAuthenticationScope.EMAIL],
      nonce: nonce.hashed,
    });
  } catch (err) {
    return codeOf(err) === APPLE_CANCELED ? { status: 'cancelled' } : { status: 'error', message: APPLE_SIGN_IN_COPY.failed };
  }
  if (!credential.identityToken) return { status: 'error', message: APPLE_SIGN_IN_COPY.failed };
  const token = credential.identityToken;
  const name = appleNameToDisplayName(credential.fullName);

  exchangeInFlight = true;
  const exchange = Promise.resolve().then(() => deps.auth.signInWithIdToken({ provider: 'apple', token, nonce: rawNonce }));
  // Cleared when the request itself ends, not when we stop waiting for it.
  const settled = exchange.then(
    () => {
      exchangeInFlight = false;
    },
    () => {
      exchangeInFlight = false;
    },
  );

  /** What one answer of the exchange means, with the name saved on success. */
  async function finish(res: Awaited<typeof exchange>): Promise<SignInOutcome> {
    if (res.error) return { status: 'error', message: describeAppleSignInError(res.error) };
    const userId = res.data.user?.id ?? null;
    if (name !== null && userId !== null) await saveFirstSignInName(deps, userId, name, limit);
    return { status: 'signed-in' };
  }

  let res: Awaited<typeof exchange> | typeof TIMED_OUT;
  try {
    res = await within(exchange, limit);
  } catch (err) {
    await settled;
    return { status: 'error', message: describeAppleSignInError(err) };
  }
  if (res !== TIMED_OUT) {
    await settled;
    return finish(res);
  }

  // Outcome unknown. Keep the request: a late session still arrives through the auth listener, and
  // Apple's name (sent only this once) must still be saved.
  void settled
    .then(() => exchange)
    .then(finish, (err: unknown): SignInOutcome => ({ status: 'error', message: describeAppleSignInError(err) }))
    .then((outcome) => deps.onLateResult?.(outcome));
  return { status: 'pending', message: APPLE_SIGN_IN_COPY.slow };
}

/** Writes Apple's first-sign-in name. Never throws; failures leave the name step to ask. */
async function saveFirstSignInName(deps: AppleSignInDeps, userId: string, name: string, limit: number): Promise<void> {
  const profileWrite = within(
    Promise.resolve()
      .then(() => deps.setDisplayNameIfEmpty(userId, name))
      .then((res) => (res.ok ? res.written : null)),
    limit,
  ).then(
    (res) => (res === TIMED_OUT ? null : res),
    () => null,
  );
  deps.onNameWrite(userId, profileWrite);
  // Metadata too, so the name is on the account itself (Profile falls back to it). Best effort.
  const metadataWrite = within(
    Promise.resolve().then(() => deps.auth.updateUser({ data: { full_name: name } })),
    limit,
  ).catch(() => null);
  await Promise.all([profileWrite, metadataWrite]);
}

/**
 * Whether this build has Sign in with Apple (review R1): false only when app.config.ts took it out
 * for a free Personal Team build (APPLE_PERSONAL_TEAM=1 sets `extra.appleSignIn = false`).
 * Pass `Constants.expoConfig?.extra`.
 */
export function appleSignInEnabledInBuild(extra: unknown): boolean {
  return !(typeof extra === 'object' && extra !== null && (extra as { appleSignIn?: unknown }).appleSignIn === false);
}

/**
 * Whether to show the Apple button: iOS only (ADR 0028; Apple's rule 4.8 is about the iOS app, and
 * web and Android keep Google alone), only in a build that has the entitlement, and only when the
 * device supports it. A failed check is false.
 */
export async function appleSignInAvailable(
  os: string,
  isAvailableAsync: () => Promise<boolean>,
  enabledInBuild = true,
): Promise<boolean> {
  if (os !== 'ios' || !enabledInBuild) return false;
  try {
    return (await isAvailableAsync()) === true;
  } catch {
    return false;
  }
}
