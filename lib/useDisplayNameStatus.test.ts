// lib/useDisplayNameStatus: one display_name read per signed-in user, shared by every caller, for the
// "What should friends call you?" step (Sign in with Apple, ADR 0028). Apple's first-sign-in name
// write (rememberDisplayNameWrite) takes over from any read in flight, so the step never flashes up
// for a name that is being saved. test-utils/jestSetup.ts mocks this module as "named" for every
// other suite; this file tests the real one.
import { act, renderHook, waitFor } from '@testing-library/react-native';

import * as profile from '@/lib/profile';
import { storage as realStorage } from '@/lib/storage';
import {
  FOLLOW_UP_READ_TIMEOUT_MS,
  markDisplayNameSet,
  nameStepSkipKey,
  rememberDisplayNameWrite,
  resetDisplayNameStatusForTests,
  useDisplayNameStatus,
} from '@/lib/useDisplayNameStatus';

jest.unmock('@/lib/useDisplayNameStatus');
jest.mock('@/lib/profile', () => ({ getMyDisplayName: jest.fn(), USERNAME_REQUEST_TIMEOUT_MS: 15_000 }));
jest.mock('@/lib/storage', () => {
  const { createMemoryStorage } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { storage: createMemoryStorage() };
});
const storage = realStorage as unknown as import('@/test-utils/fakes').MemoryStorage;

const getMyDisplayName = profile.getMyDisplayName as jest.MockedFunction<typeof profile.getMyDisplayName>;

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  jest.clearAllMocks();
  resetDisplayNameStatusForTests();
  storage.data.clear();
});

describe('useDisplayNameStatus', () => {
  it('a null user id is idle and makes no read', () => {
    const { result } = renderHook(() => useDisplayNameStatus(null));
    expect(result.current.status).toBe('idle');
    expect(getMyDisplayName).not.toHaveBeenCalled();
  });

  it('loading, then ready with the name', async () => {
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: 'Ada' });
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', displayName: 'Ada' }));
    expect(getMyDisplayName).toHaveBeenCalledWith('u1', 15_000);
  });

  it('the null-name prompt triggers: ready with displayName null', async () => {
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: null });
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', displayName: null, skipped: false }));
  });

  it('one read per user, kept across remounts', async () => {
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: 'Ada' });
    const a = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(a.result.current.status).toBe('ready'));
    a.unmount();
    const b = renderHook(() => useDisplayNameStatus('u1'));
    expect(b.result.current).toMatchObject({ status: 'ready', displayName: 'Ada' });
    expect(getMyDisplayName).toHaveBeenCalledTimes(1);
  });

  it('a failed read is an error (the layout lets the person through rather than block on it)', async () => {
    getMyDisplayName.mockResolvedValue({ ok: false });
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current.status).toBe('error'));
  });

  it('markNamed sets the name with no read; an older read that answers later is dropped', async () => {
    const read = deferred<profile.MyDisplayName>();
    getMyDisplayName.mockReturnValue(read.promise);
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    act(() => result.current.markNamed('Ada'));
    expect(result.current).toMatchObject({ status: 'ready', displayName: 'Ada' });
    await act(async () => read.resolve({ ok: true, displayName: null }));
    expect(result.current).toMatchObject({ status: 'ready', displayName: 'Ada' });
  });

  it("markDisplayNameSet for another user leaves this user's answer alone", async () => {
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: null });
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => markDisplayNameSet('u2', 'Bob'));
    expect(result.current).toMatchObject({ status: 'ready', displayName: null });
  });

  it('signing out (null) drops the answer; the next sign-in reads again', async () => {
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: 'Ada' });
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useDisplayNameStatus(id), {
      initialProps: { id: 'u1' as string | null },
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    rerender({ id: null });
    expect(result.current.status).toBe('idle');
    rerender({ id: 'u1' });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(getMyDisplayName).toHaveBeenCalledTimes(2);
  });
});

describe('rememberDisplayNameWrite (Apple first sign-in)', () => {
  it('before the layout mounts: loading while the write runs, then the written name, with no read', async () => {
    const write = deferred<string | null>();
    rememberDisplayNameWrite('u1', write.promise);
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    expect(result.current.status).toBe('loading');
    await act(async () => write.resolve('Ada Lovelace'));
    expect(result.current).toMatchObject({ status: 'ready', displayName: 'Ada Lovelace' });
    expect(getMyDisplayName).not.toHaveBeenCalled();
  });

  it('takes over from a read already in flight, so a stale null never shows the step', async () => {
    const read = deferred<profile.MyDisplayName>();
    getMyDisplayName.mockReturnValueOnce(read.promise);
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    const write = deferred<string | null>();
    act(() => rememberDisplayNameWrite('u1', write.promise));
    await act(async () => read.resolve({ ok: true, displayName: null }));
    expect(result.current.status).toBe('loading');
    await act(async () => write.resolve('Ada'));
    expect(result.current).toMatchObject({ status: 'ready', displayName: 'Ada' });
  });

  it('a write that stored nothing (a name was already set, or it failed) falls back to a read', async () => {
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: 'Existing Name' });
    rememberDisplayNameWrite('u1', Promise.resolve(null));
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', displayName: 'Existing Name' }));
    expect(getMyDisplayName).toHaveBeenCalledTimes(1);
    // The follow-up read has a shorter limit (review R7).
    expect(getMyDisplayName).toHaveBeenCalledWith('u1', FOLLOW_UP_READ_TIMEOUT_MS);
    expect(FOLLOW_UP_READ_TIMEOUT_MS).toBeLessThan(15_000);
  });

  it('a write that rejects also falls back to a read (never a spinner forever)', async () => {
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: null });
    rememberDisplayNameWrite('u1', Promise.reject(new Error('boom')));
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', displayName: null }));
  });
});

describe('Skip (review R5): remembered per user on this device', () => {
  it('markSkipped: ready, no name, skipped; saved under the user\'s key', async () => {
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: null });
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', skipped: false }));
    act(() => result.current.markSkipped());
    expect(result.current).toMatchObject({ status: 'ready', displayName: null, skipped: true });
    await waitFor(() => expect(storage.data.get(nameStepSkipKey('u1'))).toBe('1'));
  });

  it('a later launch (fresh memory) with no name reads the skip and stays skipped', async () => {
    storage.data.set(nameStepSkipKey('u1'), '1');
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: null });
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', displayName: null, skipped: true }));
  });

  it("another user's skip doesn't count", async () => {
    storage.data.set(nameStepSkipKey('u2'), '1');
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: null });
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', skipped: false }));
  });

  it('a storage failure counts as not skipped (the step shows)', async () => {
    jest.spyOn(storage, 'getItem').mockRejectedValueOnce(new Error('locked'));
    getMyDisplayName.mockResolvedValue({ ok: true, displayName: null });
    const { result } = renderHook(() => useDisplayNameStatus('u1'));
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', skipped: false }));
  });

});
