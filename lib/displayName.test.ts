import { DELETED_ACCOUNT_NAME, DISPLAY_NAME_MAX_LENGTH, displayNameFor, NAME_STEP_COPY, normalizeDisplayName, validateDisplayName } from './displayName';
import { RESERVED_NAME_ROWS } from '@/test-utils/reservedNameRows';

describe('displayNameFor', () => {
  it('prefers full_name, then name, then email', () => {
    expect(displayNameFor({ email: 'a@x.com', user_metadata: { full_name: ' Ada Lovelace ', name: 'Ada' } })).toBe(
      'Ada Lovelace',
    );
    expect(displayNameFor({ email: 'a@x.com', user_metadata: { full_name: '  ', name: 'Ada' } })).toBe('Ada');
    expect(displayNameFor({ email: 'a@x.com', user_metadata: { full_name: 42 } })).toBe('a@x.com');
    expect(displayNameFor({ email: 'a@x.com' })).toBe('a@x.com');
  });

  it('falls back when nothing usable is present', () => {
    expect(displayNameFor({})).toBe('your account');
    expect(displayNameFor(null)).toBe('your account');
  });
});

// Sign in with Apple (ADR 0028): the "What should friends call you?" step and the first-sign-in name.
describe('normalizeDisplayName', () => {
  it('trims, collapses inner whitespace and turns control characters into spaces', () => {
    expect(normalizeDisplayName('  Ada   Lovelace \n')).toBe('Ada Lovelace');
    expect(normalizeDisplayName('Ada\u0000\u0007Lovelace')).toBe('Ada Lovelace');
    expect(normalizeDisplayName('\t   ')).toBe('');
  });

  it('keeps case, accents and non-Latin letters', () => {
    expect(normalizeDisplayName('josé NÚÑEZ')).toBe('josé NÚÑEZ');
    expect(normalizeDisplayName('山田 太郎')).toBe('山田 太郎');
  });
});

describe('validateDisplayName (same bounds as profiles_display_name_length: 1 to 50 characters)', () => {
  it('empty is refused', () => {
    expect(validateDisplayName('')).toEqual({ ok: false, reason: 'empty' });
  });

  it('1 and 50 characters pass; 51 is too long', () => {
    expect(validateDisplayName('A')).toEqual({ ok: true });
    expect(validateDisplayName('a'.repeat(DISPLAY_NAME_MAX_LENGTH))).toEqual({ ok: true });
    expect(validateDisplayName('a'.repeat(DISPLAY_NAME_MAX_LENGTH + 1))).toEqual({ ok: false, reason: 'too_long' });
  });

  it('counts code points, as Postgres char_length does (an emoji is one, not two)', () => {
    const fifty = '😀'.repeat(DISPLAY_NAME_MAX_LENGTH);
    expect(fifty.length).toBe(100);
    expect(validateDisplayName(fifty)).toEqual({ ok: true });
    expect(validateDisplayName(fifty + '😀')).toEqual({ ok: false, reason: 'too_long' });
  });
});

describe('rule N: "Deleted account" is reserved (delete account contract T, criterion 40)', () => {
  it.each(RESERVED_NAME_ROWS.map((r) => [r.raw, r.lib] as const))('%j → allowed %s', (raw, allowed) => {
    const res = validateDisplayName(normalizeDisplayName(raw));
    expect(res).toEqual(allowed ? { ok: true } : { ok: false, reason: 'reserved' });
  });

  it('the two-space row is where lib and the database differ, and lib is the stricter side', () => {
    const row = RESERVED_NAME_ROWS.find((r) => r.raw === 'Deleted  account');
    expect(row).toEqual({ raw: 'Deleted  account', db: true, lib: false });
    // Every row the database refuses, lib refuses too.
    for (const r of RESERVED_NAME_ROWS) if (!r.db) expect(r.lib).toBe(false);
  });

  it('C-X6 copy', () => {
    expect(NAME_STEP_COPY.errors.reserved).toBe('That name is reserved. Try another.');
    expect(DELETED_ACCOUNT_NAME).toBe('Deleted account');
  });
});
