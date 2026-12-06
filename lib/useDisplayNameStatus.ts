/**
 * The signed-in user's display name, for the one-time "What should friends call you?" step in
 * app/(app)/_layout.tsx (Sign in with Apple, ADR 0028). Apple sends the person's name only on the
 * first sign-in, and someone can hide it, so a profile can have no display name. The step asks once.
 *
 * Same shape as lib/useUsernameStatus: one getMyDisplayName read per signed-in user (15 s limit),
 * kept in memory and shared by every caller. A null user id (signed out) drops the kept answer, so
 * nothing about one user survives into the next session. An answer for an older read is dropped.
 *
 * Apple's first-sign-in name write (lib/appleSignIn.ts) reports itself through
 * rememberDisplayNameWrite before the layout mounts or while its read is in flight: the status stays
 * 'loading' until the write ends, so the step never flashes up for a name that is being saved.
 *
 * The step is an offer, not a requirement (review R5, SIWA-13): "Skip" keeps the name empty (bills
 * show "A friend") and is remembered per user on this device (`splitit.nameStepSkipped.<userId>` in
 * lib/storage), so the step doesn't come back every launch. Profile's "Add your name"
 * (components/AddNameRow.tsx) saves a name in place. The skip is per user, so it isn't cleared on
 * sign-out; once there's a name it no longer matters.
 *
 * test-utils/jestSetup.ts mocks this module as "named" for every suite; its own tests unmock it.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { getMyDisplayName, USERNAME_REQUEST_TIMEOUT_MS } from './profile';
import { storage } from './storage';

/** The read after Apple's name write stored nothing: shorter than a first read (review R7). */
export const FOLLOW_UP_READ_TIMEOUT_MS = 5_000;

const SKIP_KEY_PREFIX = 'splitit.nameStepSkipped.';
/** The device key that remembers "Skip" for one user. */
export function nameStepSkipKey(userId: string): string {
  return SKIP_KEY_PREFIX + userId;
}

async function readSkipped(userId: string): Promise<boolean> {
  try {
    return (await storage.getItem(nameStepSkipKey(userId))) === '1';
  } catch {
    return false;
  }
}

export type DisplayNameState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; displayName: string | null; skipped: boolean };

export type DisplayNameStatus = DisplayNameState & {
  /** After the step saved a name: ready with it, without a read. */
  markNamed: (displayName: string) => void;
  /** "Skip": no name for now; remembered on this device for this user. */
  markSkipped: () => void;
};

type Entry = { userId: string; state: DisplayNameState; read: number };

const IDLE: DisplayNameState = { status: 'idle' };
const LOADING: DisplayNameState = { status: 'loading' };

let entry: Entry | null = null;
let reads = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function settle(read: number, state: DisplayNameState): void {
  if (entry === null || entry.read !== read) return;
  entry = { ...entry, state };
  emit();
}

function load(userId: string, timeoutMs: number = USERNAME_REQUEST_TIMEOUT_MS): void {
  const read = ++reads;
  entry = { userId, state: LOADING, read };
  emit();
  void getMyDisplayName(userId, timeoutMs)
    .then(async (res): Promise<DisplayNameState> => {
      if (!res.ok) return { status: 'error' };
      // Only an empty name needs the device's "skipped" answer.
      const skipped = res.displayName === null ? await readSkipped(userId) : false;
      return { status: 'ready', displayName: res.displayName, skipped };
    })
    // getMyDisplayName never rejects; kept so a surprise can't leave the layout spinning.
    .catch((): DisplayNameState => ({ status: 'error' }))
    .then((state) => settle(read, state));
}

/** A name was saved for `userId`: ready with it. Another user's entry is left alone. */
export function markDisplayNameSet(userId: string, displayName: string): void {
  if (entry === null || entry.userId !== userId) return;
  // Any read still in flight is older than the save, so it is dropped.
  entry = { userId, state: { status: 'ready', displayName, skipped: false }, read: ++reads };
  emit();
}

/** "Skip" on the step: ready with no name, and remembered on this device (best effort). */
export function markNameStepSkipped(userId: string): void {
  if (entry === null || entry.userId !== userId) return;
  entry = { userId, state: { status: 'ready', displayName: null, skipped: true }, read: ++reads };
  emit();
  void storage.setItem(nameStepSkipKey(userId), '1').catch(() => {});
}

/**
 * Apple's first-sign-in name write for `userId` has started. Until it ends the status is 'loading'
 * (any read in flight is dropped); then it is the written name, or, when nothing was written (a name
 * was already there, or the write failed), a fresh read decides.
 */
export function rememberDisplayNameWrite(userId: string, write: Promise<string | null>): void {
  const read = ++reads;
  entry = { userId, state: LOADING, read };
  emit();
  void write.then(
    (written) => {
      if (entry === null || entry.read !== read) return;
      if (written !== null) settle(read, { status: 'ready', displayName: written, skipped: false });
      else load(userId, FOLLOW_UP_READ_TIMEOUT_MS);
    },
    () => {
      if (entry !== null && entry.read === read) load(userId, FOLLOW_UP_READ_TIMEOUT_MS);
    },
  );
}

function clear(): void {
  if (entry === null) return;
  entry = null;
  reads += 1;
  emit();
}

export function useDisplayNameStatus(userId: string | null): DisplayNameStatus {
  const snapshot = useSyncExternalStore(subscribe, () => entry);
  // Never another user's answer, even for the render before the effect below starts this user's read.
  const state: DisplayNameState = userId === null ? IDLE : snapshot !== null && snapshot.userId === userId ? snapshot.state : LOADING;

  useEffect(() => {
    if (userId === null) clear();
    else if (entry === null || entry.userId !== userId) load(userId);
  }, [userId]);

  const markNamed = useCallback(
    (displayName: string) => {
      if (userId !== null) markDisplayNameSet(userId, displayName);
    },
    [userId],
  );
  const markSkipped = useCallback(() => {
    if (userId !== null) markNameStepSkipped(userId);
  }, [userId]);
  return { ...state, markNamed, markSkipped };
}

/** Tests only: forget the kept answer, with no listeners notified. */
export function resetDisplayNameStatusForTests(): void {
  entry = null;
  reads += 1;
}
