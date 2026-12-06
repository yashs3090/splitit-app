// lib/profile.ts, the display-name reads and writes added for Sign in with Apple (ADR 0028):
// getMyDisplayName (the name step's gate read), saveDisplayName (the step's save) and
// setDisplayNameIfEmpty (Apple's first-sign-in name, which must never overwrite a name already set).
// display_name is updatable by its owner through the existing column grant; no migration.
import { type FakeSupabase, type RecordedQuery } from '@/test-utils/fakes';

import { getMyDisplayName, saveDisplayName, setDisplayNameIfEmpty, USERNAME_REQUEST_TIMEOUT_MS } from './profile';
import { supabase as realSupabase } from './supabase';

jest.mock('./supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});

const supabase = realSupabase as unknown as FakeSupabase;
const ME = 'bbbbbbbb-0000-4000-8000-00000000000a';

const calls = (q: RecordedQuery) => q.calls.map((c) => [c.method, ...c.args]);
const lastQuery = (): RecordedQuery => {
  const q = supabase.__queries[supabase.__queries.length - 1];
  if (!q) throw new Error('no query was made');
  return q;
};

beforeEach(() => {
  jest.clearAllMocks();
  supabase.__queries.length = 0;
  supabase.__setTable('profiles', { data: [], error: null });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('getMyDisplayName', () => {
  it('reads only display_name for the own row', async () => {
    supabase.__setTable('profiles', { data: { display_name: 'Ada' }, error: null });
    await expect(getMyDisplayName(ME)).resolves.toEqual({ ok: true, displayName: 'Ada' });
    expect(lastQuery().table).toBe('profiles');
    expect(calls(lastQuery())).toEqual([['select', 'display_name'], ['eq', 'id', ME], ['single']]);
  });

  it('null comes through as null (the step will ask)', async () => {
    supabase.__setTable('profiles', { data: { display_name: null }, error: null });
    await expect(getMyDisplayName(ME)).resolves.toEqual({ ok: true, displayName: null });
  });

  it('a blank name counts as no name', async () => {
    supabase.__setTable('profiles', { data: { display_name: '   ' }, error: null });
    await expect(getMyDisplayName(ME)).resolves.toEqual({ ok: true, displayName: null });
  });

  it('an error, a malformed row or a throw is { ok: false }', async () => {
    supabase.__setTable('profiles', { data: null, error: { code: 'PGRST116', message: 'no rows' } });
    await expect(getMyDisplayName(ME)).resolves.toEqual({ ok: false });
    supabase.__setTable('profiles', { data: { display_name: 7 }, error: null });
    await expect(getMyDisplayName(ME)).resolves.toEqual({ ok: false });
    supabase.__setTable('profiles', () => {
      throw new Error('boom');
    });
    await expect(getMyDisplayName(ME)).resolves.toEqual({ ok: false });
  });

  it('gives up after the time limit, as { ok: false }', async () => {
    jest.useFakeTimers();
    supabase.__setTable('profiles', () => new Promise(() => {}));
    const res = getMyDisplayName(ME);
    await jest.advanceTimersByTimeAsync(USERNAME_REQUEST_TIMEOUT_MS);
    await expect(res).resolves.toEqual({ ok: false });
  });
});

describe('saveDisplayName', () => {
  it('normalizes, updates display_name on the own row and returns the stored value', async () => {
    supabase.__setTable('profiles', { data: [{ display_name: 'Ada Lovelace' }], error: null });
    await expect(saveDisplayName(ME, '  Ada   Lovelace ')).resolves.toEqual({ ok: true, value: 'Ada Lovelace' });
    expect(calls(lastQuery())).toEqual([
      ['update', { display_name: 'Ada Lovelace' }],
      ['eq', 'id', ME],
      ['select', 'display_name'],
    ]);
  });

  it('an empty or too-long name makes no request', async () => {
    await expect(saveDisplayName(ME, '   ')).resolves.toEqual({ ok: false, reason: 'empty' });
    await expect(saveDisplayName(ME, 'a'.repeat(51))).resolves.toEqual({ ok: false, reason: 'too_long' });
    expect(supabase.__queries).toHaveLength(0);
  });

  it('maps 23514, 42501, zero rows and other failures', async () => {
    supabase.__setTable('profiles', { data: null, error: { code: '23514', message: 'check' } });
    await expect(saveDisplayName(ME, 'Ada')).resolves.toEqual({ ok: false, reason: 'invalid' });
    supabase.__setTable('profiles', { data: null, error: { code: '42501', message: 'denied' } });
    await expect(saveDisplayName(ME, 'Ada')).resolves.toEqual({ ok: false, reason: 'not_allowed' });
    supabase.__setTable('profiles', { data: [], error: null });
    await expect(saveDisplayName(ME, 'Ada')).resolves.toEqual({ ok: false, reason: 'not_allowed' });
    supabase.__setTable('profiles', { data: null, error: { code: '08006', message: 'network' } });
    await expect(saveDisplayName(ME, 'Ada')).resolves.toEqual({ ok: false, reason: 'error' });
    supabase.__setTable('profiles', { data: [{ display_name: 5 }], error: null });
    await expect(saveDisplayName(ME, 'Ada')).resolves.toEqual({ ok: false, reason: 'error' });
  });

  it('a save that passes the time limit reads as an error (retrying the same name is harmless)', async () => {
    jest.useFakeTimers();
    supabase.__setTable('profiles', () => new Promise(() => {}));
    const res = saveDisplayName(ME, 'Ada');
    await jest.advanceTimersByTimeAsync(USERNAME_REQUEST_TIMEOUT_MS);
    await expect(res).resolves.toEqual({ ok: false, reason: 'error' });
  });
});

describe('setDisplayNameIfEmpty', () => {
  it('updates only where display_name is null, and returns the name it wrote', async () => {
    supabase.__setTable('profiles', { data: [{ display_name: 'Ada Lovelace' }], error: null });
    await expect(setDisplayNameIfEmpty(ME, 'Ada Lovelace')).resolves.toEqual({ ok: true, written: 'Ada Lovelace' });
    expect(calls(lastQuery())).toEqual([
      ['update', { display_name: 'Ada Lovelace' }],
      ['eq', 'id', ME],
      ['is', 'display_name', null],
      ['select', 'display_name'],
    ]);
  });

  it('zero rows (a name was already set) writes nothing: written is null', async () => {
    supabase.__setTable('profiles', { data: [], error: null });
    await expect(setDisplayNameIfEmpty(ME, 'Ada')).resolves.toEqual({ ok: true, written: null });
  });

  it('an invalid name makes no request', async () => {
    await expect(setDisplayNameIfEmpty(ME, '  ')).resolves.toEqual({ ok: false });
    expect(supabase.__queries).toHaveLength(0);
  });

  it('an error, a throw or the time limit is { ok: false }', async () => {
    supabase.__setTable('profiles', { data: null, error: { code: '42501', message: 'denied' } });
    await expect(setDisplayNameIfEmpty(ME, 'Ada')).resolves.toEqual({ ok: false });
    supabase.__setTable('profiles', () => {
      throw new Error('boom');
    });
    await expect(setDisplayNameIfEmpty(ME, 'Ada')).resolves.toEqual({ ok: false });
    jest.useFakeTimers();
    supabase.__setTable('profiles', () => new Promise(() => {}));
    const res = setDisplayNameIfEmpty(ME, 'Ada');
    await jest.advanceTimersByTimeAsync(USERNAME_REQUEST_TIMEOUT_MS);
    await expect(res).resolves.toEqual({ ok: false });
  });
});
