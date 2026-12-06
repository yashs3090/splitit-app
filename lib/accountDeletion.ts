// Delete account (docs/specs/2026-12-01-delete-account.md, T5; Amendment A1): the open-items check
// (contract O), the delete call (contract D), what happens on this device afterwards, and every
// string the delete-account screen shows. The screen builds no strings and does no money math.
//
// Contract O reuses the app's existing math and adds none:
// - bills: the plan comes from billSettlePlanOf (lib/homeSections.ts), the one builder Home's settle
//   facts use, and the viewer's balance from settle's balanceFor;
// - groups: viewerNet, isSettledUp (±1¢, GROUP_IGNORE_CENTS) and waitingLines' needsMe.
// It isn't capped at Home's 20 bills. Any read failing, timing out or coming back cut off gives
// { status: 'error' }: a partial list is never shown. The list is advisory; the database doesn't
// check it (the person may delete with open items).
import { TIMED_OUT, within } from './asyncTimeout';
import { isCutOff, SETTLE_DATA_MAX_BILLS, SETTLE_DATA_ROW_CAP, fetchSettleData, isBusyError, type BillData, type CountedRaw } from './bills';
import { formatShortDate } from './billView';
import type { KeyValueStorage } from './chunkedStorage';
import { DELETED_ACCOUNT_NAME } from './displayName';
import { feedSeenKey, forgetFeedPlaces } from './feedSeen';
import { clearGroupDeletedNotice } from './groupDeletedNotice';
import { fetchGroupSnapshot, listMyGroups, type GroupSnapshot } from './groups';
import { groupNameOf } from './groupScreenText';
import { viewerNet, waitingLines } from './groupView';
import { billSettlePlanOf, rowTitle } from './homeSections';
import { formatCents } from './money';
import { payMethodKey, sentCheckBlobKey } from './sentCheck';
import { balanceFor, type BillSettlePlan, type SettleBalance } from './settle';
import { signOutThisDevice } from './signOut';
import { isSettledUp } from './simplify';
import { storage as deviceStorage } from './storage';
import { supabase } from './supabase';
import { setAccountDeletedNotice } from './accountDeletedNotice';
import { resetTabsBadge } from './tabBadges';
import { nameStepSkipKey } from './useDisplayNameStatus';

/** How long one read of the check, or the delete call, may take (starting value; docs/before-production.md). */
export const ACCOUNT_REQUEST_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------------------------
// Copy (C-*). Lib owns every string.

export const DELETE_ACCOUNT_COPY = {
  /** C-P1: the Profile row and its hint. */
  row: 'Delete account',
  rowHint: 'Shows what happens before anything is deleted',
  /** The stack header's title (the browser tab on web) and its back control. */
  screenTitle: 'Delete account',
  back: 'Back',
  backHint: 'Goes back',
  /** C-L1 */
  loading: 'Checking your bills and groups…',
  /** C-F1 */
  checkFailed: "Couldn't check your bills and groups. Check your connection and try again.",
  tryAgain: 'Try again',
  tryAgainHint: 'Checks your bills and groups again',
  continueAnyway: 'Continue anyway',
  continueAnywayHint: 'Goes on to delete without the list',
  /** C-O1, C-O2 */
  openTitle: 'You have unsettled bills or groups',
  openBody:
    "If you delete your account, these stay as they are. Other people will still see what you owe or are owed, but you won't be able to settle up in SplitIt.",
  /** C-O4 */
  continue: 'Continue',
  continueHint: 'Goes on to confirm deleting your account',
  backToProfile: 'Back to Profile',
  /** C-N1, C-N2 (three paragraphs) */
  confirmTitle: 'Delete your account?',
  confirmBody: [
    'This permanently deletes your SplitIt sign-in, email address, name, username and Venmo username. Bills and groups only you were in are deleted too.',
    `On bills and groups you share, your items, shares and payments stay so other people's totals don't change. You'll show there as "${DELETED_ACCOUNT_NAME}".`,
    "You can't undo this.",
  ] as readonly string[],
  /** C-N4 */
  deleteButton: 'Delete account',
  deleteHint: 'Deletes your account now. This cannot be undone.',
  cancel: 'Cancel',
  cancelHint: 'Keeps your account and goes back',
  /** C-D1 */
  deleting: 'Deleting…',
  /** C-E1..C-E3 */
  errors: {
    network: "Couldn't delete your account. Check your connection and try again.",
    busy: "That didn't go through. Please try again.",
    not_allowed: "You're signed out. Sign in again to delete your account.",
    // Review R1: the call's answer was lost and the follow-up check failed too (a retry is a safe no-op).
    unknown: "We couldn't confirm the delete. Check your connection and try again.",
  } satisfies Record<DeleteAccountError, string>,
  /** C-S1, C-S2 (the sign-in notice) */
  deleted: 'Your account was deleted.',
  appleSteps:
    'To also remove SplitIt from your Apple ID: open Settings, tap your name, then Sign-In & Security, then Sign in with Apple, choose SplitIt and tap Stop Using.',
  dismiss: 'Dismiss',
  dismissHint: 'Hides this message',
  /** Deleted, but this device couldn't sign out (decision DA-T7-4): one more try. */
  signOutAgain: 'Sign out',
  signOutAgainHint: 'Signs you out on this device',
  /** Row hints (DA-10: rows open the bill or group). */
  openBillHint: 'Opens this bill',
  openGroupHint: 'Opens this group',
} as const;

/** C-N3: "You still have 1 unsettled bill or group." / "You still have 3 unsettled bills or groups." */
export function stillOpenLine(n: number): string {
  return n === 1 ? 'You still have 1 unsettled bill or group.' : `You still have ${n} unsettled bills or groups.`;
}

// ---------------------------------------------------------------------------------------------
// Contract O

export type OpenItemState = 'owe' | 'owed' | 'to_claim' | 'unfinished';
/** One open bill or group. `cents` for owe / owed; `alsoOwedCents` for a bill where I both owe and am owed (C-O5). */
export type OpenItem = {
  kind: 'bill' | 'group';
  id: string;
  label: string;
  state: OpenItemState;
  cents: number | null;
  alsoOwedCents: number | null;
};
export type OpenItemsResult = { status: 'ok'; items: OpenItem[] } | { status: 'error' };
export type OpenState = Pick<OpenItem, 'state' | 'cents' | 'alsoOwedCents'>;

const NO_AMOUNT = { cents: null, alsoOwedCents: null } as const;

/**
 * Contract O rule 3 on balanceFor's answer, first match wins: owe (with any owed amount for C-O5),
 * owed, then for an unknown balance 'blocked' → to_claim and the other blocked plans → unfinished.
 * Decision DA-T5-1: an early plan (the bill isn't fully claimed) where nothing is owed either way is
 * 'unfinished' rather than "not open": the person's share can still change.
 */
export function openStateOf(b: SettleBalance, status: BillSettlePlan['status']): OpenState | null {
  if (b.known) {
    if (b.owesCents > 0) return { state: 'owe', cents: b.owesCents, alsoOwedCents: b.owedCents > 0 ? b.owedCents : null };
    if (b.owedCents > 0) return { state: 'owed', cents: b.owedCents, alsoOwedCents: null };
    if (status === 'early' || (status === 'routes' && !b.final)) return { state: 'unfinished', ...NO_AMOUNT };
    return null;
  }
  if (status === 'blocked') return { state: 'to_claim', ...NO_AMOUNT };
  if (status === 'blocked_all_zero' || status === 'blocked_payers' || status === 'blocked_bad_payer') return { state: 'unfinished', ...NO_AMOUNT };
  return null;
}

/** A bill's open state for `myId`, from its plan (billSettlePlanOf). */
export function billOpenState(plan: BillSettlePlan, myId: string): OpenState | null {
  return openStateOf(balanceFor(plan, myId), plan.status);
}

/** A group's open state for `myId`: its net (with ±1¢ forgiveness), then a waiting bill that needs me. */
export function groupOpenState(snapshot: GroupSnapshot, myId: string): OpenState | null {
  const net = viewerNet(snapshot, myId);
  if (!isSettledUp(net) && net < 0) return { state: 'owe', cents: -net, alsoOwedCents: null };
  if (!isSettledUp(net) && net > 0) return { state: 'owed', cents: net, alsoOwedCents: null };
  const nameOf = groupNameOf(snapshot.members, myId);
  if (waitingLines(snapshot, myId, nameOf).some((w) => w.needsMe)) return { state: 'to_claim', ...NO_AMOUNT };
  return null;
}

const STATE_ORDER: Readonly<Record<OpenItemState, number>> = { owe: 0, owed: 1, to_claim: 2, unfinished: 3 };

/**
 * The screen's order (contract O; lesson 2026-11-27: display order lives here, not in a shared
 * helper): owe, owed, to_claim, unfinished; within each, groups first (in the order given), then
 * bills newest first. Drops the `createdAt` sort key.
 */
export function sortOpenItems(items: readonly (OpenItem & { createdAt: string | null })[]): OpenItem[] {
  const indexed = items.map((item, i) => ({ item, i }));
  indexed.sort((a, b) => {
    const s = STATE_ORDER[a.item.state] - STATE_ORDER[b.item.state];
    if (s !== 0) return s;
    if (a.item.kind !== b.item.kind) return a.item.kind === 'group' ? -1 : 1;
    if (a.item.kind === 'bill') {
      const ta = Date.parse(a.item.createdAt ?? '') || 0;
      const tb = Date.parse(b.item.createdAt ?? '') || 0;
      if (ta !== tb) return tb - ta;
    }
    return a.i - b.i;
  });
  return indexed.map(({ item: { createdAt: _createdAt, ...rest } }) => rest);
}

/** What one row shows: C-O3, the C-O5 second line, and a label that says all of it. */
export function openRowText(item: OpenItem): { line: string; second: string | null; a11yLabel: string; a11yHint: string } {
  const amount = item.cents === null ? '' : formatCents(item.cents);
  const line =
    item.state === 'owe' ? `You owe ${amount}` : item.state === 'owed' ? `You're owed ${amount}` : item.state === 'to_claim' ? 'Items to claim' : 'Not finished yet';
  const second = item.alsoOwedCents === null ? null : `and you're owed ${formatCents(item.alsoOwedCents)}`;
  return {
    line,
    second,
    a11yLabel: [item.label, line, second].filter((x): x is string => x !== null).join(', '),
    a11yHint: item.kind === 'bill' ? DELETE_ACCOUNT_COPY.openBillHint : DELETE_ACCOUNT_COPY.openGroupHint,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

class CheckFailed extends Error {}

/** A read with the time limit; a timeout or a thrown read fails the whole check. */
async function limited<T>(p: PromiseLike<T>): Promise<T> {
  const res = await within(Promise.resolve(p), ACCOUNT_REQUEST_TIMEOUT_MS);
  if (res === TIMED_OUT) throw new CheckFailed();
  return res;
}

/** Contract O step 1: the ids of every bill I'm on, then those not in a group, with their created_at. */
async function myBillRows(myId: string): Promise<{ id: string; createdAt: string }[]> {
  const exact = { count: 'exact' } as const;
  const last = SETTLE_DATA_ROW_CAP - 1;
  const mine: CountedRaw = await limited(supabase.from('bill_participants').select('bill_id', exact).eq('user_id', myId).range(0, last));
  if (mine.error || isCutOff(mine)) throw new CheckFailed();
  const ids = [...new Set((mine.data as unknown[]).map((r) => (isObject(r) && typeof r.bill_id === 'string' && UUID_RE.test(r.bill_id) ? r.bill_id : null)))];
  if (ids.some((id) => id === null)) throw new CheckFailed();
  if (ids.length === 0) return [];
  const rows: CountedRaw = await limited(
    supabase
      .from('bills')
      .select('id, group_id, created_at', exact)
      .in('id', ids as string[])
      .is('group_id', null)
      .range(0, last),
  );
  if (rows.error || isCutOff(rows)) throw new CheckFailed();
  return (rows.data as unknown[]).map((r) => {
    if (!isObject(r) || typeof r.id !== 'string' || !ids.includes(r.id) || r.group_id !== null || typeof r.created_at !== 'string') throw new CheckFailed();
    return { id: r.id, createdAt: r.created_at };
  });
}

/** Contract O step 2: every bill's BillData, in batches of SETTLE_DATA_MAX_BILLS. Any bill missing fails the check. */
async function billData(ids: readonly string[]): Promise<Map<string, BillData>> {
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += SETTLE_DATA_MAX_BILLS) batches.push(ids.slice(i, i + SETTLE_DATA_MAX_BILLS));
  const results = await Promise.all(batches.map((batch) => limited(fetchSettleData(batch))));
  const out = new Map<string, BillData>();
  for (const res of results) {
    if (!res.ok) throw new CheckFailed();
    for (const [id, data] of res.bills) out.set(id, data);
  }
  if (!ids.every((id) => out.has(id))) throw new CheckFailed();
  return out;
}

/** A bill's label: rowTitle (Home's "Your bill" / "Hana's bill") plus " · " and the short date. */
function billLabel(data: BillData, createdAt: string, myId: string): string {
  const hostName = data.participants.find((p) => p.userId === data.bill.host_id)?.displayName ?? null;
  return `${rowTitle({ hostId: data.bill.host_id, hostName }, myId)} · ${formatShortDate(createdAt)}`;
}

async function openBills(myId: string): Promise<(OpenItem & { createdAt: string | null })[]> {
  const rows = await myBillRows(myId);
  if (rows.length === 0) return [];
  const data = await billData(rows.map((r) => r.id));
  const out: (OpenItem & { createdAt: string | null })[] = [];
  for (const row of rows) {
    const bill = data.get(row.id);
    if (bill === undefined) throw new CheckFailed();
    let plan: BillSettlePlan;
    try {
      plan = billSettlePlanOf(bill);
    } catch {
      throw new CheckFailed(); // a plan that can't be built: never guess
    }
    const open = billOpenState(plan, myId);
    if (open !== null) out.push({ kind: 'bill', id: row.id, label: billLabel(bill, row.createdAt, myId), ...open, createdAt: row.createdAt });
  }
  return out;
}

async function openGroups(myId: string): Promise<(OpenItem & { createdAt: string | null })[]> {
  const list = await limited(listMyGroups());
  if (!list.ok) throw new CheckFailed();
  const snaps = await Promise.all(list.groups.map((g) => limited(fetchGroupSnapshot(g.id))));
  const out: (OpenItem & { createdAt: string | null })[] = [];
  list.groups.forEach((g, i) => {
    const res = snaps[i];
    if (res === undefined || !res.ok) throw new CheckFailed();
    const open = groupOpenState(res.snapshot, myId);
    if (open !== null) out.push({ kind: 'group', id: g.id, label: g.name, ...open, createdAt: null });
  });
  return out;
}

/** Contract O: everything still open for `myId`, in the screen's order, or { status: 'error' }. Never throws. */
export async function openItems(myId: string): Promise<OpenItemsResult> {
  try {
    const [groups, bills] = await Promise.all([openGroups(myId), openBills(myId)]);
    return { status: 'ok', items: sortOpenItems([...groups, ...bills]) };
  } catch {
    return { status: 'error' };
  }
}

// ---------------------------------------------------------------------------------------------
// Contract D

export type DeleteAccountError = 'not_allowed' | 'busy' | 'network' | 'unknown';
export type DeleteAccountResult = { ok: true } | { ok: false; error: DeleteAccountError };

function deleteError(error: unknown): DeleteAccountError {
  if (isBusyError(error)) return 'busy';
  const code = isObject(error) ? error.code : undefined;
  return code === '42501' ? 'not_allowed' : 'network';
}

/** The call itself: 'network' means its outcome is unknown (timed out, thrown, or an unknown code). */
async function callDelete(): Promise<DeleteAccountResult> {
  try {
    const res = await within(Promise.resolve(supabase.rpc('delete_my_account', {})), ACCOUNT_REQUEST_TIMEOUT_MS);
    if (res === TIMED_OUT) return { ok: false, error: 'network' };
    if (res.error) return { ok: false, error: deleteError(res.error) };
    return { ok: true };
  } catch (thrown) {
    return { ok: false, error: isBusyError(thrown) ? 'busy' : 'network' };
  }
}

/**
 * Review R1: whether the caller's own profile is already a tombstone. The token still works after the
 * delete (R2 of the spec), and `deleted_at` is readable by authenticated, so the own row answers.
 * 'unknown' when the read fails, times out or comes back malformed.
 */
async function ownDeletedState(userId: string): Promise<'deleted' | 'live' | 'unknown'> {
  try {
    const res = await within(
      Promise.resolve(supabase.from('profiles').select('deleted_at').eq('id', userId).maybeSingle()),
      ACCOUNT_REQUEST_TIMEOUT_MS,
    );
    if (res === TIMED_OUT || res.error) return 'unknown';
    if (!isObject(res.data)) return 'unknown';
    const at = res.data.deleted_at;
    if (at === null) return 'live';
    return typeof at === 'string' && at !== '' ? 'deleted' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * delete_my_account() (contract D), once, with an empty argument object. 42501 → not_allowed; a lock
 * clash (40P01, 40001, 55P03) → busy. When the outcome is unknown (a timeout, a thrown error or any
 * other code) and `userId` is given, the caller's own `profiles.deleted_at` is read (review R1): set →
 * the delete went through ({ ok: true }); still null → network; the read failing too → unknown. A
 * retry is always safe: the function succeeds with no write when the account is already deleted.
 * Never throws; never returns server text.
 */
export async function deleteMyAccount(userId?: string): Promise<DeleteAccountResult> {
  const res = await callDelete();
  if (res.ok || res.error !== 'network' || userId === undefined) return res;
  const state = await ownDeletedState(userId);
  if (state === 'deleted') return { ok: true };
  return { ok: false, error: state === 'live' ? 'network' : 'unknown' };
}

/**
 * Whether the signed-in account has a Sign in with Apple identity (Option M's steps, C-S2). Read
 * before deleting, from the session's user: `app_metadata.providers` (supabase-js's UserAppMetadata,
 * checked on the installed @supabase/auth-js), its `provider`, or `identities`.
 */
export function accountHasApple(user: unknown): boolean {
  if (!isObject(user)) return false;
  const meta = isObject(user.app_metadata) ? user.app_metadata : {};
  if (Array.isArray(meta.providers) && meta.providers.includes('apple')) return true;
  if (meta.provider === 'apple') return true;
  return Array.isArray(user.identities) && user.identities.some((i) => isObject(i) && i.provider === 'apple');
}

export type AfterDeletedOptions = {
  storage?: KeyValueStorage;
  signOut?: () => Promise<{ ok: boolean }>;
  /**
   * Set the sign-in notice (default true). False when the session had already ended before the
   * delete answered (DA-9: the outcome reached nobody, so the sign-in screen shows no notice).
   */
  announce?: boolean;
};

/**
 * After a successful delete (criterion 38): clears this user's device-local data (the remembered pay
 * method, the "did it go through?" answers, the Activity seen state, the name-step skip), forgets
 * the in-memory feed places, group-deleted notice and Tabs badge, sets the sign-in notice, then signs
 * out on this device (which also clears the scan result, any pending invite and every check-in).
 * Other users' keys and the device's Appearance choice stay. A failed sign-out is tried once more;
 * `signedOut: false` lets the screen offer it again. Never throws.
 */
export async function afterAccountDeleted(userId: string, hadApple: boolean, opts: AfterDeletedOptions = {}): Promise<{ signedOut: boolean }> {
  const store = opts.storage ?? deviceStorage;
  const signOut = opts.signOut ?? signOutThisDevice;
  const keys = [payMethodKey(userId), sentCheckBlobKey(userId), feedSeenKey(userId), nameStepSkipKey(userId)].filter((k): k is string => k !== null);
  await Promise.all(keys.map((k) => within(Promise.resolve().then(() => store.removeItem(k)), ACCOUNT_REQUEST_TIMEOUT_MS).catch(() => undefined)));
  forgetFeedPlaces();
  clearGroupDeletedNotice();
  resetTabsBadge();
  if (opts.announce !== false) setAccountDeletedNotice({ hadApple });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if ((await signOut()).ok) return { signedOut: true };
    } catch {
      // tried again below
    }
  }
  return { signedOut: false };
}
