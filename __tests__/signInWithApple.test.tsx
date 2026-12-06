// Sign in with Apple on the sign-in screen (ADR 0028): router tests through the whole app (root
// layout, the (auth) layout, the resume effect, the (app) layout's gates). The Apple button shows on
// iOS only, and only when the device supports it; web and Android keep Google alone. Google keeps
// working next to it. expo-apple-authentication and expo-crypto are mocked here (test-utils/jestSetup.ts
// has a quiet "not available" stand-in for every other suite).
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import * as AppleAuthentication from 'expo-apple-authentication';
import Constants from 'expo-constants';
import { AccessibilityInfo, Platform } from 'react-native';

import { APPLE_SIGN_IN_COPY, APPLE_SIGN_IN_TIMEOUT_MS, resetAppleSignInForTests } from '@/lib/appleSignIn';
import { NAME_STEP_COPY } from '@/lib/displayName';
import { resetResumeGateForTests } from '@/lib/resumeGate';
import { resetDisplayNameStatusForTests } from '@/lib/useDisplayNameStatus';
import { storage as realStorage } from '@/lib/storage';
import { supabase as realSupabase } from '@/lib/supabase';
import { type FakeResult, type FakeSupabase, type MemoryStorage, type RecordedQuery } from '@/test-utils/fakes';
import { TAB_BAR_TEST_ID } from '@/test-utils/tabBar';

// The real name-step status, so the Apple name paths below go through the (app) layout's gate.
jest.unmock('@/lib/useDisplayNameStatus');
jest.mock('@/lib/tabBadges', () => jest.requireActual<typeof import('@/test-utils/tabBar')>('@/test-utils/tabBar').quietFeedBadges());
jest.mock('@/lib/supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});
jest.mock('@/lib/storage', () => {
  const { createMemoryStorage } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { storage: createMemoryStorage() };
});
let mockCodeCounter = 0;
jest.mock('expo-web-browser', () => ({
  ...jest.requireActual<typeof import('expo-web-browser')>('expo-web-browser'),
  openAuthSessionAsync: jest.fn(async (_url: string, redirectUrl: string) => ({
    type: 'success',
    url: `${redirectUrl}?code=apple-suite-pkce-${++mockCodeCounter}`,
  })),
}));
const mockScheme = jest.fn<'light' | 'dark' | null, []>(() => 'light');
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () => mockScheme(),
}));
// Apple's native button stands in as a pressable that records the props the screen gave it.
type MockButtonProps = { onPress: () => void; accessibilityLabel?: string };
jest.mock('expo-apple-authentication', () => {
  const types = jest.requireActual<typeof import('expo-apple-authentication')>('expo-apple-authentication');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    AppleAuthenticationScope: types.AppleAuthenticationScope,
    AppleAuthenticationButtonType: types.AppleAuthenticationButtonType,
    AppleAuthenticationButtonStyle: types.AppleAuthenticationButtonStyle,
    isAvailableAsync: jest.fn(async () => true),
    signInAsync: jest.fn(),
    AppleAuthenticationButton: jest.fn((props: MockButtonProps) =>
      React.createElement(
        RN.Pressable,
        { accessibilityRole: 'button', accessibilityLabel: props.accessibilityLabel, onPress: props.onPress },
        React.createElement(RN.Text, null, 'Apple'),
      ),
    ),
  };
});
// The build's `extra` (app.config.ts sets appleSignIn: false for a free Personal Team build, review R1).
let mockExtra: Record<string, unknown> | undefined;
jest.mock('expo-constants', () => {
  const actual = jest.requireActual<{ default: { expoConfig: Record<string, unknown> | null } }>('expo-constants').default;
  const constants = new Proxy(actual, {
    get: (target, key) =>
      key === 'expoConfig' ? { ...(target.expoConfig ?? {}), extra: mockExtra } : Reflect.get(target, key),
  });
  return { __esModule: true, default: constants };
});
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomBytes: jest.fn((n: number) => new Uint8Array(n).fill(171)),
  digestStringAsync: jest.fn(async (_alg: string, data: string) => `hashed-${data}`),
}));

const supabase = realSupabase as unknown as FakeSupabase;
const storage = realStorage as unknown as MemoryStorage;
const apple = AppleAuthentication as jest.Mocked<typeof AppleAuthentication>;
const AppleButton = AppleAuthentication.AppleAuthenticationButton as unknown as jest.Mock;
const RAW_NONCE = 'ab'.repeat(32);
const APP_DIR = './app';

function codedError(code: string): Error & { code: string } {
  return Object.assign(new Error('native text that must not show'), { code });
}

/** The stored display name; an update writes it only where it is null (the `is` filter), like Postgres. */
let storedName: string | null;
/** When set, profile updates wait for this before answering (to hold the Apple name write open). */
let holdUpdates: Promise<void> | null;
const isUpdate = (q: RecordedQuery) => q.calls.some((c) => c.method === 'update');

beforeEach(() => {
  jest.clearAllMocks();
  resetResumeGateForTests();
  resetDisplayNameStatusForTests();
  resetAppleSignInForTests();
  mockExtra = undefined;
  supabase.__queries.length = 0;
  storedName = 'Ana';
  holdUpdates = null;
  supabase.__setTable('profiles', async (q): Promise<FakeResult> => {
    if (!isUpdate(q)) return { data: { display_name: storedName, venmo_username: null }, error: null };
    if (holdUpdates) await holdUpdates;
    const onlyIfNull = q.calls.some((c) => c.method === 'is' && c.args[0] === 'display_name' && c.args[1] === null);
    if (onlyIfNull && storedName !== null) return { data: [], error: null };
    storedName = (q.calls.find((c) => c.method === 'update')?.args[0] as { display_name: string }).display_name;
    return { data: [{ display_name: storedName }], error: null };
  });
  storage.data.clear();
  supabase.__setInitialSession(null);
  supabase.__setRpc((fn) => (fn === 'my_bills' ? { data: [], error: null } : { data: null, error: null }));
  mockScheme.mockReturnValue('light');
  apple.isAvailableAsync.mockResolvedValue(true);
  apple.signInAsync.mockResolvedValue({
    identityToken: 'apple-id-token',
    fullName: null,
  } as unknown as AppleAuthentication.AppleAuthenticationCredential);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const appleButton = () => screen.queryByRole('button', { name: APPLE_SIGN_IN_COPY.button });
const googleButton = () => screen.getByRole('button', { name: 'Continue with Google' });

async function openSignIn() {
  const router = renderRouter(APP_DIR, { initialUrl: '/sign-in' });
  await screen.findByText('Continue with Google');
  // Let the availability check answer.
  await act(async () => {});
  return router;
}

async function press(el: Parameters<typeof fireEvent.press>[0]) {
  await act(async () => {
    fireEvent.press(el);
  });
}

describe('iOS', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'ios');
  });

  it('shows the Apple button when available: CONTINUE type ("Continue with Apple"), 44 pt tall, full width, ABOVE Google', async () => {
    await openSignIn();
    const button = appleButton();
    expect(button).not.toBeNull();
    const props = AppleButton.mock.lastCall?.[0] as Record<string, unknown>;
    expect(props).toMatchObject({
      buttonType: AppleAuthentication.AppleAuthenticationButtonType.CONTINUE,
      buttonStyle: AppleAuthentication.AppleAuthenticationButtonStyle.BLACK,
      cornerRadius: 22,
      accessibilityLabel: 'Continue with Apple',
      accessibilityState: { disabled: false },
      style: expect.objectContaining({ height: 44, alignSelf: 'stretch' }),
    });
    // Order on screen: Apple first, then Google.
    const buttons = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel ?? null);
    const appleIndex = buttons.indexOf('Continue with Apple');
    const all = screen.getAllByRole('button');
    const googleIndex = all.indexOf(googleButton());
    expect(appleIndex).toBeGreaterThanOrEqual(0);
    expect(appleIndex).toBeLessThan(googleIndex);
  });

  it('dark mode uses the WHITE style', async () => {
    mockScheme.mockReturnValue('dark');
    await openSignIn();
    expect(AppleButton.mock.lastCall?.[0]).toMatchObject({ buttonStyle: AppleAuthentication.AppleAuthenticationButtonStyle.WHITE });
  });

  it('hidden when the device says Apple sign-in is not available', async () => {
    apple.isAvailableAsync.mockResolvedValue(false);
    await openSignIn();
    expect(appleButton()).toBeNull();
    expect(googleButton()).toBeTruthy();
  });

  it('signs in: hashed nonce to Apple, raw nonce and the token to Supabase, then Home', async () => {
    const router = await openSignIn();
    await press(appleButton()!);
    expect(apple.signInAsync).toHaveBeenCalledWith({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce: `hashed-${RAW_NONCE}`,
    });
    expect(supabase.auth.signInWithIdToken).toHaveBeenCalledWith({ provider: 'apple', token: 'apple-id-token', nonce: RAW_NONCE });
    await waitFor(() => expect(router.getPathname()).toBe('/'));
    expect(await screen.findByTestId(TAB_BAR_TEST_ID)).toBeTruthy();
  });

  it('first sign-in with a name writes it (metadata and display_name where null)', async () => {
    apple.signInAsync.mockResolvedValue({
      identityToken: 'apple-id-token',
      fullName: { givenName: 'Ada', familyName: 'Lovelace' },
    } as unknown as AppleAuthentication.AppleAuthenticationCredential);
    storedName = null;
    const router = await openSignIn();
    await press(appleButton()!);
    await waitFor(() => expect(router.getPathname()).toBe('/'));
    expect(supabase.auth.updateUser).toHaveBeenCalledWith({ data: { full_name: 'Ada Lovelace' } });
    const write = supabase.__queries.find((q) => q.table === 'profiles' && q.calls.some((c) => c.method === 'update'));
    expect(write?.calls.map((c) => [c.method, ...c.args])).toEqual([
      ['update', { display_name: 'Ada Lovelace' }],
      ['eq', 'id', 'user-a'],
      ['is', 'display_name', null],
      ['select', 'display_name'],
    ]);
  });

  it('first sign-in: the name being written never flashes the name step; Home follows', async () => {
    storedName = null;
    let release!: () => void;
    holdUpdates = new Promise<void>((r) => (release = r));
    apple.signInAsync.mockResolvedValue({
      identityToken: 'apple-id-token',
      fullName: { givenName: 'Ada', familyName: null },
    } as unknown as AppleAuthentication.AppleAuthenticationCredential);
    const router = await openSignIn();
    await press(appleButton()!);
    await waitFor(() => expect(router.getPathname()).toBe('/'));
    expect(screen.queryByRole('header', { name: NAME_STEP_COPY.title })).toBeNull();
    await act(async () => release());
    await screen.findByTestId(TAB_BAR_TEST_ID);
    expect(screen.queryByRole('header', { name: NAME_STEP_COPY.title })).toBeNull();
    expect(storedName).toBe('Ada');
  });

  it('a name already on the profile is never overwritten by Apple\'s', async () => {
    storedName = 'Existing';
    apple.signInAsync.mockResolvedValue({
      identityToken: 'apple-id-token',
      fullName: { givenName: 'Ada', familyName: 'Lovelace' },
    } as unknown as AppleAuthentication.AppleAuthenticationCredential);
    const router = await openSignIn();
    await press(appleButton()!);
    await waitFor(() => expect(router.getPathname()).toBe('/'));
    await screen.findByTestId(TAB_BAR_TEST_ID);
    expect(storedName).toBe('Existing');
  });

  it('a hidden name (no name from Apple, none on the profile): the name step shows after sign-in', async () => {
    storedName = null;
    const router = await openSignIn();
    await press(appleButton()!);
    await waitFor(() => expect(router.getPathname()).toBe('/'));
    expect(await screen.findByRole('header', { name: NAME_STEP_COPY.title })).toBeTruthy();
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
  });

  it('cancelling Apple is silent: no banner, still on sign-in, both buttons usable again', async () => {
    apple.signInAsync.mockRejectedValue(codedError('ERR_REQUEST_CANCELED'));
    const router = await openSignIn();
    await press(appleButton()!);
    expect(router.getPathname()).toBe('/sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/cancelled/i)).toBeNull();
    expect(googleButton().props.accessibilityState).toMatchObject({ disabled: false });
    expect(supabase.auth.signInWithIdToken).not.toHaveBeenCalled();
  });

  it('an Apple error shows calm copy, never the native text', async () => {
    apple.signInAsync.mockRejectedValue(codedError('ERR_REQUEST_FAILED'));
    await openSignIn();
    await press(appleButton()!);
    expect(await screen.findByText(APPLE_SIGN_IN_COPY.failed)).toBeTruthy();
    expect(screen.queryByText(/native text/)).toBeNull();
  });

  it('a server error (provider not enabled) shows its copy', async () => {
    supabase.auth.signInWithIdToken.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { name: 'AuthApiError', message: 'Provider (issuer "https://appleid.apple.com") is not enabled' },
    } as never);
    await openSignIn();
    await press(appleButton()!);
    expect(await screen.findByText(APPLE_SIGN_IN_COPY.notSetUp)).toBeTruthy();
  });

  it('while Apple is open, Google is disabled, and a second Apple tap in the same tick does nothing', async () => {
    let finish!: (v: unknown) => void;
    apple.signInAsync.mockReturnValue(new Promise((r) => (finish = r)) as never);
    await openSignIn();
    await act(async () => {
      fireEvent.press(appleButton()!);
      fireEvent.press(appleButton()!);
    });
    expect(apple.signInAsync).toHaveBeenCalledTimes(1);
    expect(googleButton().props.accessibilityState).toMatchObject({ disabled: true });
    await press(googleButton());
    expect(supabase.auth.signInWithOAuth).not.toHaveBeenCalled();
    await act(async () => finish(Promise.reject(codedError('ERR_REQUEST_CANCELED'))));
    await waitFor(() => expect(googleButton().props.accessibilityState).toMatchObject({ disabled: false }));
  });

  it('a free Personal Team build (extra.appleSignIn = false) never shows the button (review R1)', async () => {
    mockExtra = { appleSignIn: false };
    expect(Constants.expoConfig?.extra).toEqual({ appleSignIn: false });
    await openSignIn();
    expect(appleButton()).toBeNull();
    expect(apple.isAvailableAsync).not.toHaveBeenCalled();
    expect(googleButton()).toBeTruthy();
  });

  it('while Apple is open: "Signing in…" in a live region, announced, and the Apple button dimmed and disabled (review R6)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    let finish!: (v: unknown) => void;
    apple.signInAsync.mockReturnValue(new Promise((r) => (finish = r)) as never);
    await openSignIn();
    await press(appleButton()!);
    const status = screen.getByText(APPLE_SIGN_IN_COPY.signingIn);
    expect(status.props.accessibilityLiveRegion).toBe('polite');
    expect(status.props['aria-live']).toBe('polite');
    expect(announce).toHaveBeenCalledWith(APPLE_SIGN_IN_COPY.signingIn);
    expect(AppleButton.mock.lastCall?.[0]).toMatchObject({ accessibilityState: { disabled: true } });
    await act(async () => finish(Promise.reject(codedError('ERR_REQUEST_CANCELED'))));
    expect(screen.queryByText(APPLE_SIGN_IN_COPY.signingIn)).toBeNull();
    expect(AppleButton.mock.lastCall?.[0]).toMatchObject({ accessibilityState: { disabled: false } });
  });

  it('a slow exchange (review R3): calm copy, Apple stays blocked; the late success clears it, saves the name and unblocks Apple', async () => {
    jest.useFakeTimers();
    storedName = null;
    apple.signInAsync.mockResolvedValue({
      identityToken: 'apple-id-token',
      fullName: { givenName: 'Ada', familyName: null },
    } as unknown as AppleAuthentication.AppleAuthenticationCredential);
    let land!: () => void;
    supabase.auth.signInWithIdToken.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          land = () => {
            const next = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes').fakeSession();
            resolve({ data: { session: next, user: next.user }, error: null } as never);
          };
        }) as never,
    );
    const router = await openSignIn();
    await press(appleButton()!);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(APPLE_SIGN_IN_TIMEOUT_MS);
    });
    expect(screen.getByText(APPLE_SIGN_IN_COPY.slow)).toBeTruthy();
    expect(AppleButton.mock.lastCall?.[0]).toMatchObject({ accessibilityState: { disabled: true } });
    // A tap now does nothing: the first exchange is still running.
    await press(appleButton()!);
    expect(apple.signInAsync).toHaveBeenCalledTimes(1);

    await act(async () => {
      land();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(storedName).toBe('Ada');
    expect(screen.queryByText(APPLE_SIGN_IN_COPY.slow)).toBeNull();
    jest.useRealTimers();
    // The fake's late answer doesn't emit SIGNED_IN; the screen is ready for the auth listener.
    expect(router.getPathname()).toBe('/sign-in');
    expect(AppleButton.mock.lastCall?.[0]).toMatchObject({ accessibilityState: { disabled: false } });
  });

  it('Google still works with the Apple button showing', async () => {
    const router = await openSignIn();
    expect(appleButton()).not.toBeNull();
    await press(googleButton());
    expect(supabase.auth.signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ provider: 'google' }));
    await waitFor(() => expect(router.getPathname()).toBe('/'));
  });
});

describe('web', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'web');
  });

  it('never shows the Apple button (even if the check would say yes), and never asks the native check', async () => {
    await openSignIn();
    expect(appleButton()).toBeNull();
    expect(apple.isAvailableAsync).not.toHaveBeenCalled();
    expect(googleButton()).toBeTruthy();
  });
});

describe('android', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
  });

  it('never shows the Apple button; Google still signs in', async () => {
    const router = await openSignIn();
    expect(appleButton()).toBeNull();
    expect(apple.isAvailableAsync).not.toHaveBeenCalled();
    await press(googleButton());
    await waitFor(() => expect(router.getPathname()).toBe('/'));
  });
});
