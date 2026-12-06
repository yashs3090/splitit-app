// lib/appleSignIn: the native Sign in with Apple flow (ADR 0028). Everything is injected, so no
// device or native module is needed: Apple's sheet, the random bytes and SHA-256, Supabase auth, the
// display-name write and the hand-off to the name step's status.
import { AppleAuthenticationScope } from 'expo-apple-authentication';

import {
  APPLE_SIGN_IN_COPY,
  APPLE_SIGN_IN_TIMEOUT_MS,
  appleSignInAvailable,
  appleSignInEnabledInBuild,
  appleNameToDisplayName,
  createNonce,
  describeAppleSignInError,
  isAppleExchangeInFlight,
  resetAppleSignInForTests,
  signInWithApple,
  type AppleSignInDeps,
} from './appleSignIn';

const USER = 'aaaaaaaa-0000-4000-8000-000000000001';
const RAW_BYTES = Uint8Array.from({ length: 32 }, (_, i) => i);
const RAW_HEX = Array.from(RAW_BYTES, (b) => b.toString(16).padStart(2, '0')).join('');

function codedError(code: string, message = code): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

type Fakes = AppleSignInDeps & {
  signInAsync: jest.Mock;
  randomBytes: jest.Mock;
  sha256Hex: jest.Mock;
  auth: { signInWithIdToken: jest.Mock; updateUser: jest.Mock };
  setDisplayNameIfEmpty: jest.Mock;
  onNameWrite: jest.Mock;
  onLateResult: jest.Mock;
};

function makeDeps(fullName: { givenName: string | null; familyName: string | null } | null = null): Fakes {
  return {
    signInAsync: jest.fn(async () => ({ identityToken: 'apple-id-token', fullName })),
    randomBytes: jest.fn(() => RAW_BYTES),
    sha256Hex: jest.fn(async (s: string) => `sha256(${s})`),
    auth: {
      signInWithIdToken: jest.fn(async () => ({ data: { user: { id: USER }, session: {} }, error: null })),
      updateUser: jest.fn(async () => ({ data: { user: { id: USER } }, error: null })),
    },
    setDisplayNameIfEmpty: jest.fn(async (_id: string, name: string) => ({ ok: true, written: name })),
    onNameWrite: jest.fn(),
    onLateResult: jest.fn(),
  } as unknown as Fakes;
}

beforeEach(() => {
  resetAppleSignInForTests();
});

afterEach(() => {
  jest.useRealTimers();
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createNonce', () => {
  it('raw is 32 random bytes as hex; hashed is its SHA-256', async () => {
    const randomBytes = jest.fn(() => RAW_BYTES);
    const sha256Hex = jest.fn(async (s: string) => `h:${s}`);
    await expect(createNonce(randomBytes, sha256Hex)).resolves.toEqual({ raw: RAW_HEX, hashed: `h:${RAW_HEX}` });
    expect(randomBytes).toHaveBeenCalledWith(32);
    expect(sha256Hex).toHaveBeenCalledWith(RAW_HEX);
  });
});

describe('signInWithApple: nonce and token', () => {
  it('sends the HASHED nonce to Apple and the RAW nonce with the id token to Supabase', async () => {
    const deps = makeDeps();
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'signed-in' });
    expect(deps.signInAsync).toHaveBeenCalledWith({
      requestedScopes: [AppleAuthenticationScope.FULL_NAME, AppleAuthenticationScope.EMAIL],
      nonce: `sha256(${RAW_HEX})`,
    });
    expect(deps.auth.signInWithIdToken).toHaveBeenCalledWith({ provider: 'apple', token: 'apple-id-token', nonce: RAW_HEX });
  });

  it('a fresh nonce for every attempt', async () => {
    const deps = makeDeps();
    await signInWithApple(deps);
    await signInWithApple(deps);
    expect(deps.randomBytes).toHaveBeenCalledTimes(2);
  });
});

describe('signInWithApple: cancel and errors', () => {
  it('cancelling the Apple sheet is silent: cancelled, and Supabase is never called', async () => {
    const deps = makeDeps();
    deps.signInAsync.mockRejectedValue(codedError('ERR_REQUEST_CANCELED'));
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'cancelled' });
    expect(deps.auth.signInWithIdToken).not.toHaveBeenCalled();
  });

  it('other Apple errors map to calm copy', async () => {
    for (const code of ['ERR_REQUEST_FAILED', 'ERR_REQUEST_NOT_HANDLED', 'ERR_REQUEST_UNKNOWN', 'ERR_INVALID_RESPONSE']) {
      const deps = makeDeps();
      deps.signInAsync.mockRejectedValue(codedError(code, 'raw native text'));
      await expect(signInWithApple(deps)).resolves.toEqual({ status: 'error', message: APPLE_SIGN_IN_COPY.failed });
    }
  });

  it('no identity token is an error', async () => {
    const deps = makeDeps();
    deps.signInAsync.mockResolvedValue({ identityToken: null, fullName: null });
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'error', message: APPLE_SIGN_IN_COPY.failed });
    expect(deps.auth.signInWithIdToken).not.toHaveBeenCalled();
  });

  it('a nonce failure is an error, and Apple is never opened', async () => {
    const deps = makeDeps();
    deps.sha256Hex.mockRejectedValue(new Error('no crypto'));
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'error', message: APPLE_SIGN_IN_COPY.failed });
    expect(deps.signInAsync).not.toHaveBeenCalled();
  });

  it('Supabase errors map to copy, never the server text', async () => {
    const cases: [unknown, string][] = [
      [{ name: 'AuthApiError', message: 'Provider (issuer "https://appleid.apple.com") is not enabled' }, APPLE_SIGN_IN_COPY.notSetUp],
      [{ name: 'AuthApiError', message: 'Unsupported provider: provider is not enabled' }, APPLE_SIGN_IN_COPY.notSetUp],
      [{ name: 'AuthRetryableFetchError', message: 'Failed to fetch' }, APPLE_SIGN_IN_COPY.network],
      [{ name: 'AuthApiError', message: 'Nonces mismatch' }, APPLE_SIGN_IN_COPY.failed],
    ];
    for (const [error, copy] of cases) {
      const deps = makeDeps();
      deps.auth.signInWithIdToken.mockResolvedValue({ data: { user: null, session: null }, error });
      await expect(signInWithApple(deps)).resolves.toEqual({ status: 'error', message: copy });
    }
  });

  it('a thrown Supabase call is an error', async () => {
    const deps = makeDeps();
    deps.auth.signInWithIdToken.mockRejectedValue(new TypeError('Network request failed'));
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'error', message: APPLE_SIGN_IN_COPY.network });
  });

  it('a Supabase call that passes the time limit is pending (outcome unknown), with calm copy', async () => {
    jest.useFakeTimers();
    const deps = makeDeps();
    deps.auth.signInWithIdToken.mockReturnValue(new Promise(() => {}));
    const res = signInWithApple(deps);
    await jest.advanceTimersByTimeAsync(APPLE_SIGN_IN_TIMEOUT_MS);
    await expect(res).resolves.toEqual({ status: 'pending', message: APPLE_SIGN_IN_COPY.slow });
    expect(deps.onLateResult).not.toHaveBeenCalled();
  });

  it('describeAppleSignInError: anything unknown is the generic line', () => {
    expect(describeAppleSignInError(undefined)).toBe(APPLE_SIGN_IN_COPY.failed);
    expect(describeAppleSignInError('weird')).toBe(APPLE_SIGN_IN_COPY.failed);
  });
});

describe('signInWithApple: the name (sent only on the first sign-in)', () => {
  it('first sign-in with a name: writes full_name to user metadata and display_name where it is null', async () => {
    const deps = makeDeps({ givenName: 'Ada', familyName: 'Lovelace' });
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'signed-in' });
    expect(deps.auth.updateUser).toHaveBeenCalledWith({ data: { full_name: 'Ada Lovelace' } });
    expect(deps.setDisplayNameIfEmpty).toHaveBeenCalledWith(USER, 'Ada Lovelace');
    // The name step's status is told about the write before it ends.
    expect(deps.onNameWrite).toHaveBeenCalledTimes(1);
    expect(deps.onNameWrite.mock.calls[0]?.[0]).toBe(USER);
    await expect(deps.onNameWrite.mock.calls[0]?.[1]).resolves.toBe('Ada Lovelace');
  });

  it('only a given name (or only a family name) is still a name', async () => {
    const deps = makeDeps({ givenName: ' Ada ', familyName: null });
    await signInWithApple(deps);
    expect(deps.setDisplayNameIfEmpty).toHaveBeenCalledWith(USER, 'Ada');
  });

  it('later sign-ins (no name from Apple) write nothing', async () => {
    const deps = makeDeps(null);
    await signInWithApple(deps);
    expect(deps.auth.updateUser).not.toHaveBeenCalled();
    expect(deps.setDisplayNameIfEmpty).not.toHaveBeenCalled();
    expect(deps.onNameWrite).not.toHaveBeenCalled();
  });

  it('a hidden name (both parts empty) writes nothing', async () => {
    const deps = makeDeps({ givenName: '', familyName: '   ' });
    await signInWithApple(deps);
    expect(deps.setDisplayNameIfEmpty).not.toHaveBeenCalled();
    expect(deps.onNameWrite).not.toHaveBeenCalled();
  });

  it('never overwrites an existing display_name: the write is the "only if null" one, and "nothing written" passes on null', async () => {
    const deps = makeDeps({ givenName: 'Ada', familyName: 'Lovelace' });
    deps.setDisplayNameIfEmpty.mockResolvedValue({ ok: true, written: null });
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'signed-in' });
    await expect(deps.onNameWrite.mock.calls[0]?.[1]).resolves.toBeNull();
  });

  it('a failed name write still signs in (the name step asks instead)', async () => {
    const deps = makeDeps({ givenName: 'Ada', familyName: 'Lovelace' });
    deps.auth.updateUser.mockRejectedValue(new Error('boom'));
    deps.setDisplayNameIfEmpty.mockResolvedValue({ ok: false });
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'signed-in' });
    await expect(deps.onNameWrite.mock.calls[0]?.[1]).resolves.toBeNull();
  });

  it('a name write that never answers still ends the sign-in after the time limit', async () => {
    jest.useFakeTimers();
    const deps = makeDeps({ givenName: 'Ada', familyName: null });
    deps.auth.updateUser.mockReturnValue(new Promise(() => {}));
    deps.setDisplayNameIfEmpty.mockReturnValue(new Promise(() => {}));
    const res = signInWithApple(deps);
    await jest.advanceTimersByTimeAsync(APPLE_SIGN_IN_TIMEOUT_MS);
    await expect(res).resolves.toEqual({ status: 'signed-in' });
    await expect(deps.onNameWrite.mock.calls[0]?.[1]).resolves.toBeNull();
  });
});

describe('appleNameToDisplayName', () => {
  it('joins given and family name, normalized', () => {
    expect(appleNameToDisplayName({ givenName: 'Ada', familyName: 'Lovelace' })).toBe('Ada Lovelace');
    expect(appleNameToDisplayName({ givenName: null, familyName: ' Lovelace ' })).toBe('Lovelace');
  });

  it('null, or nothing usable, is null', () => {
    expect(appleNameToDisplayName(null)).toBeNull();
    expect(appleNameToDisplayName({ givenName: null, familyName: null })).toBeNull();
    expect(appleNameToDisplayName({ givenName: ' ', familyName: '' })).toBeNull();
  });

  it('cuts to 50 characters (the database limit), never mid-emoji', () => {
    const long = appleNameToDisplayName({ givenName: 'a'.repeat(40), familyName: '😀'.repeat(20) });
    expect(long).not.toBeNull();
    expect(Array.from(long ?? '').length).toBe(50);
    expect(long?.endsWith('😀')).toBe(true);
  });
});

describe('appleSignInAvailable (iOS only; ADR 0028)', () => {
  it('iOS: whatever isAvailableAsync says', async () => {
    await expect(appleSignInAvailable('ios', async () => true)).resolves.toBe(true);
    await expect(appleSignInAvailable('ios', async () => false)).resolves.toBe(false);
  });

  it('iOS: a rejection is false', async () => {
    await expect(appleSignInAvailable('ios', () => Promise.reject(new Error('x')))).resolves.toBe(false);
  });

  it.each(['web', 'android'])('%s: false, and the native check is never asked', async (os) => {
    const isAvailableAsync = jest.fn(async () => true);
    await expect(appleSignInAvailable(os, isAvailableAsync)).resolves.toBe(false);
    expect(isAvailableAsync).not.toHaveBeenCalled();
  });
});

describe('late answers (review R3)', () => {
  const ADA = { givenName: 'Ada', familyName: 'Lovelace' };

  it('an exchange that succeeds after the time limit still saves Apple\'s one-time name, then reports signed-in', async () => {
    jest.useFakeTimers();
    const deps = makeDeps(ADA);
    const exchange = deferred<unknown>();
    deps.auth.signInWithIdToken.mockReturnValue(exchange.promise);
    const res = signInWithApple(deps);
    await jest.advanceTimersByTimeAsync(APPLE_SIGN_IN_TIMEOUT_MS);
    await expect(res).resolves.toMatchObject({ status: 'pending' });
    expect(deps.setDisplayNameIfEmpty).not.toHaveBeenCalled();

    exchange.resolve({ data: { user: { id: USER }, session: {} }, error: null });
    await jest.advanceTimersByTimeAsync(0);
    expect(deps.setDisplayNameIfEmpty).toHaveBeenCalledWith(USER, 'Ada Lovelace');
    expect(deps.auth.updateUser).toHaveBeenCalledWith({ data: { full_name: 'Ada Lovelace' } });
    expect(deps.onNameWrite.mock.calls[0]?.[0]).toBe(USER);
    expect(deps.onLateResult).toHaveBeenCalledTimes(1);
    expect(deps.onLateResult).toHaveBeenCalledWith({ status: 'signed-in' });
  });

  it('a late failure is reported as an error, with no name write', async () => {
    jest.useFakeTimers();
    const deps = makeDeps(ADA);
    const exchange = deferred<unknown>();
    deps.auth.signInWithIdToken.mockReturnValue(exchange.promise);
    const res = signInWithApple(deps);
    await jest.advanceTimersByTimeAsync(APPLE_SIGN_IN_TIMEOUT_MS);
    await res;
    exchange.resolve({ data: { user: null, session: null }, error: { name: 'AuthApiError', message: 'Nonces mismatch' } });
    await jest.advanceTimersByTimeAsync(0);
    expect(deps.onLateResult).toHaveBeenCalledWith({ status: 'error', message: APPLE_SIGN_IN_COPY.failed });
    expect(deps.setDisplayNameIfEmpty).not.toHaveBeenCalled();
  });

  it('a late rejection is reported as an error too', async () => {
    jest.useFakeTimers();
    const deps = makeDeps();
    const exchange = deferred<unknown>();
    deps.auth.signInWithIdToken.mockReturnValue(exchange.promise);
    const res = signInWithApple(deps);
    await jest.advanceTimersByTimeAsync(APPLE_SIGN_IN_TIMEOUT_MS);
    await res;
    exchange.reject(new TypeError('Network request failed'));
    await jest.advanceTimersByTimeAsync(0);
    expect(deps.onLateResult).toHaveBeenCalledWith({ status: 'error', message: APPLE_SIGN_IN_COPY.network });
  });

  it('while the first exchange is still running, a second attempt is refused without opening Apple', async () => {
    jest.useFakeTimers();
    const deps = makeDeps();
    const exchange = deferred<unknown>();
    deps.auth.signInWithIdToken.mockReturnValue(exchange.promise);
    const first = signInWithApple(deps);
    await jest.advanceTimersByTimeAsync(APPLE_SIGN_IN_TIMEOUT_MS);
    await first;
    expect(isAppleExchangeInFlight()).toBe(true);

    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'error', message: APPLE_SIGN_IN_COPY.stillWorking });
    expect(deps.signInAsync).toHaveBeenCalledTimes(1);

    exchange.resolve({ data: { user: { id: USER }, session: {} }, error: null });
    await jest.advanceTimersByTimeAsync(0);
    expect(isAppleExchangeInFlight()).toBe(false);
    await signInWithApple(deps);
    expect(deps.signInAsync).toHaveBeenCalledTimes(2);
  });

  it('an exchange that answers in time is not in flight afterwards, and onLateResult is never called', async () => {
    const deps = makeDeps(ADA);
    await expect(signInWithApple(deps)).resolves.toEqual({ status: 'signed-in' });
    expect(isAppleExchangeInFlight()).toBe(false);
    expect(deps.onLateResult).not.toHaveBeenCalled();
  });
});

describe('appleSignInEnabledInBuild (review R1)', () => {
  it('on unless extra.appleSignIn is exactly false', () => {
    expect(appleSignInEnabledInBuild(undefined)).toBe(true);
    expect(appleSignInEnabledInBuild(null)).toBe(true);
    expect(appleSignInEnabledInBuild({})).toBe(true);
    expect(appleSignInEnabledInBuild({ appleSignIn: true })).toBe(true);
    expect(appleSignInEnabledInBuild({ appleSignIn: 'false' })).toBe(true);
    expect(appleSignInEnabledInBuild({ appleSignIn: false })).toBe(false);
  });

  it('a build without it: false on iOS, and the native check is never asked', async () => {
    const isAvailableAsync = jest.fn(async () => true);
    await expect(appleSignInAvailable('ios', isAvailableAsync, false)).resolves.toBe(false);
    expect(isAvailableAsync).not.toHaveBeenCalled();
  });
});
