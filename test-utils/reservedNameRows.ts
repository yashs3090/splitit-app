// Rule N's boundary rows (docs/specs/2026-12-01-delete-account.md contract T; criteria 2 and 40), one
// table for both sides. `db`: what profiles_display_name_not_deleted_label allows for the raw value
// (supabase/tests/database/account_tombstone.test.sql runs the same rows). `lib`: what
// validateDisplayName(normalizeDisplayName(raw)) allows. They differ only on the two-space row: lib
// folds the spaces before checking, and the stored value is always lib-normalized.
export type ReservedNameRow = { raw: string; db: boolean; lib: boolean };

export const RESERVED_NAME_ROWS: readonly ReservedNameRow[] = [
  { raw: 'Deleted account', db: false, lib: false },
  { raw: 'deleted ACCOUNT', db: false, lib: false },
  { raw: '  Deleted account  ', db: false, lib: false },
  { raw: 'Deleted accounts', db: true, lib: true },
  { raw: 'Deleted account.', db: true, lib: true },
  { raw: 'Deleted  account', db: true, lib: false },
];
