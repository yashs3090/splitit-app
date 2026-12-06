type UserLike = { email?: string | null; user_metadata?: Record<string, unknown> | null } | null | undefined;

/** What to call the signed-in user: Google's full_name, then name, then email. */
export function displayNameFor(user: UserLike): string {
  const meta = user?.user_metadata ?? {};
  for (const candidate of [meta.full_name, meta.name, user?.email]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return 'your account';
}

// ---------------------------------------------------------------------------
// The display name the person types (Sign in with Apple, ADR 0028): the "What should friends call
// you?" step, and the name Apple sends on the first sign-in. The database's rule is
// profiles_display_name_length: null, or char_length between 1 and 50 (migration
// 20261119055012_init_profiles.sql). char_length counts code points, so this does too.
// ---------------------------------------------------------------------------

/** The most characters (code points) a display name may have. Same bound as the database. */
export const DISPLAY_NAME_MAX_LENGTH = 50;

/** Control characters become spaces, whitespace runs become one space, then trimmed. Case is kept. */
export function normalizeDisplayName(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The name a deleted account shows everywhere (docs/specs/2026-12-01-delete-account.md C-X1). The
 * database stores it in the tombstone's display_name, so screens show it with no mapping. Reserved:
 * a live profile can't take it (rule N below).
 */
export const DELETED_ACCOUNT_NAME = 'Deleted account';

export type DisplayNameInvalidReason = 'empty' | 'too_long' | 'reserved';
export type DisplayNameValidation = { ok: true } | { ok: false; reason: DisplayNameInvalidReason };

/**
 * Rule N (delete account contract T): a live profile may not be called "Deleted account", compared
 * trimmed and case-insensitive. The database's CHECK profiles_display_name_not_deleted_label is
 * `lower(btrim(display_name)) <> 'deleted account'`; this is the same test on an already normalized
 * name. normalizeDisplayName has already turned "Deleted  account" (two spaces) into one space, so
 * it's reserved here, while the database alone would allow it; the stored value is always
 * normalized first, so the two sides agree on everything the app can send.
 */
function isReservedName(normalized: string): boolean {
  return normalized.trim().toLowerCase() === DELETED_ACCOUNT_NAME.toLowerCase();
}

/** Checks an already normalized name against the database's 1–50 character rule and rule N. */
export function validateDisplayName(normalized: string): DisplayNameValidation {
  const length = Array.from(normalized).length;
  if (length === 0) return { ok: false, reason: 'empty' };
  if (length > DISPLAY_NAME_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  if (isReservedName(normalized)) return { ok: false, reason: 'reserved' };
  return { ok: true };
}

/** Every way saving the name from the step can fail. */
export type SaveDisplayNameReason = DisplayNameInvalidReason | 'invalid' | 'not_allowed' | 'error';

/** Copy for the one-time "What should friends call you?" step (components/ChooseDisplayName.tsx). */
export const NAME_STEP_COPY = {
  title: 'What should friends call you?',
  intro: 'Friends see this name on the bills and groups you share.',
  fieldLabel: 'Your name',
  save: 'Continue',
  saveHint: 'Saves the name friends see',
  invalidHint: 'Type your name first.',
  /** Announced on iOS and Android as the step closes. */
  saved: 'Name saved',
  /** The step is an offer (SIWA-13): skipping keeps "A friend" until a name is added on Profile. */
  skip: 'Skip for now',
  skipHint: 'Friends see "A friend" until you add your name on Profile',
  /** Profile's opt-in form while there's no name (components/AddNameRow.tsx). */
  addName: 'Add your name',
  addNameHint: 'Opens a field to add the name friends see',
  saveName: 'Save name',
  cancel: 'Cancel',
  errors: {
    empty: 'Type the name friends know you by.',
    too_long: `Names are at most ${DISPLAY_NAME_MAX_LENGTH} characters.`,
    // C-X6 (delete account rule N).
    reserved: 'That name is reserved. Try another.',
    invalid: `Names are 1 to ${DISPLAY_NAME_MAX_LENGTH} characters.`,
    not_allowed: "Couldn't save your name. Sign out, sign back in, then try again.",
    error: "Couldn't save your name. Check your connection and try again.",
  } satisfies Record<SaveDisplayNameReason, string>,
} as const;
