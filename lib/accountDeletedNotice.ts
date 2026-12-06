// The sign-in screen's one-shot notice after the person deletes their own account
// (docs/specs/2026-12-01-delete-account.md T5, C-S1 / C-S2, criterion 50). lib/accountDeletion.ts's
// afterAccountDeleted sets it just before signing out; the sign-in screen takes it once on mount.
// In memory only: an app restart drops it, which is fine for a "just happened" line, and nothing
// about the deleted account is written to the device. Not keyed to an account: there is none left.

export type AccountDeletedNotice = { hadApple: boolean };

let pending: AccountDeletedNotice | null = null;

/** Replaces any earlier notice. */
export function setAccountDeletedNotice(notice: AccountDeletedNotice): void {
  pending = { hadApple: notice.hadApple === true };
}

/** The notice, once; null afterwards (and before any was set). */
export function takeAccountDeletedNotice(): AccountDeletedNotice | null {
  const notice = pending;
  pending = null;
  return notice;
}

/** Drops any notice (tests). */
export function clearAccountDeletedNotice(): void {
  pending = null;
}
