// "What should friends call you?" (Sign in with Apple, ADR 0028): the one-time name step that
// app/(app)/_layout.tsx shows while the profile has no display name. Router tests through the whole
// app, on native and with Platform.OS = 'web'. The real lib/useDisplayNameStatus, lib/useUsernameStatus
// and lib/profile run against the fake Supabase (jestSetup mocks both hooks for every other suite).
import * as AppleAuthentication from 'expo-apple-authentication';
import { useLocalSearchParams } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { BackHandler, Platform, Text } from 'react-native';

import { APPLE_SIGN_IN_COPY, resetAppleSignInForTests } from '@/lib/appleSignIn';
import { NAME_STEP_COPY as COPY } from '@/lib/displayName';
import { PENDING_INVITE_KEY, savePendingInvite } from '@/lib/pendingInvite';
import { resetResumeGateForTests } from '@/lib/resumeGate';
import { storage as realStorage } from '@/lib/storage';
import { supabase as realSupabase } from '@/lib/supabase';
import { nameStepSkipKey, resetDisplayNameStatusForTests } from '@/lib/useDisplayNameStatus';
import { resetUsernameStatusForTests } from '@/lib/useUsernameStatus';
import { USERNAME_GATE_COPY } from '@/lib/username';
import { fakeSession, type FakeResult, type FakeSupabase, type MemoryStorage, type RecordedQuery } from '@/test-utils/fakes';
import { TAB_BAR_TEST_ID } from '@/test-utils/tabBar';

jest.unmock('@/lib/useDisplayNameStatus');
jest.unmock('@/lib/useUsernameStatus');
jest.mock('@/lib/tabBadges', () => jest.requireActual<typeof import('@/test-utils/tabBar')>('@/test-utils/tabBar').quietFeedBadges());
jest.mock('@/lib/supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});
jest.mock('@/lib/storage', () => {
  const { createMemoryStorage } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { storage: createMemoryStorage() };
});

// Apple's sheet and button (the invite-after-Apple paths, iOS only); the button is a plain pressable.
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
      React.createElement(RN.Pressable, { accessibilityRole: 'button', accessibilityLabel: props.accessibilityLabel, onPress: props.onPress }),
    ),
  };
});
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomBytes: jest.fn((n: number) => new Uint8Array(n).fill(1)),
  digestStringAsync: jest.fn(async (_alg: string, data: string) => `hashed-${data}`),
}));

const supabase = realSupabase as unknown as FakeSupabase;
const apple = AppleAuthentication as jest.Mocked<typeof AppleAuthentication>;

const BILL = '11111111-1111-4111-8111-111111111111';
const CODE = '0123456789abcdef0123';
function BillStandIn() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Text>{`Bill stand-in ${id}`}</Text>;
}
const ROUTES = { appDir: './app', overrides: { '(app)/bills/[id]/index': BillStandIn } };
const joins = () => supabase.rpc.mock.calls.filter(([fn]) => fn === 'join_bill');
const storage = realStorage as unknown as MemoryStorage;

/** The server's side: the stored display name, the username state, and how a save answers. */
type Server = {
  displayName: string | null;
  readError: boolean;
  saveError: { code: string; message: string } | null;
  usernameLocked: boolean;
};
let server: Server;

const isUpdate = (q: RecordedQuery) => q.calls.some((c) => c.method === 'update');
const nameReads = () => supabase.__queries.filter((q) => q.table === 'profiles' && !isUpdate(q) && q.calls[0]?.args[0] === 'display_name');
const nameWrites = () => supabase.__queries.filter((q) => q.table === 'profiles' && isUpdate(q));

beforeEach(() => {
  jest.clearAllMocks();
  resetResumeGateForTests();
  resetDisplayNameStatusForTests();
  resetUsernameStatusForTests();
  resetAppleSignInForTests();
  storage.data.clear();
  supabase.__queries.length = 0;
  supabase.__setInitialSession(fakeSession('Ana'));
  server = { displayName: null, readError: false, saveError: null, usernameLocked: true };
  supabase.__setRpc((fn, args) => {
    if (fn === 'my_username_status') return { data: [{ username: 'user4821', locked: server.usernameLocked }], error: null };
    if (fn === 'set_username') {
      server.usernameLocked = true;
      return { data: String(args?.p_username), error: null };
    }
    if (fn === 'my_bills') return { data: [], error: null };
    if (fn === 'join_bill') return { data: BILL, error: null };
    return { data: null, error: null } satisfies FakeResult;
  });
  supabase.__setTable('profiles', (q) => {
    if (isUpdate(q)) {
      if (server.saveError) return { data: null, error: server.saveError };
      const update = q.calls.find((c) => c.method === 'update')?.args[0] as { display_name: string };
      server.displayName = update.display_name;
      return { data: [{ display_name: server.displayName }], error: null };
    }
    if (server.readError) return { data: null, error: { code: '08006', message: 'network' } };
    // Home's own profile read (Venmo prompt) asks for more columns; answer both shapes.
    return { data: { display_name: server.displayName, venmo_username: null }, error: null };
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const stepShown = () => screen.queryByRole('header', { name: COPY.title }) !== null;
const findStep = () => screen.findByRole('header', { name: COPY.title });
const field = () => screen.getByLabelText(COPY.fieldLabel);
const continueButton = () => screen.getByRole('button', { name: COPY.save });
async function typeName(text: string) {
  await act(async () => {
    fireEvent.changeText(field(), text);
  });
}
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
async function saveName(name: string) {
  await typeName(name);
  await press(continueButton());
}
async function homeReady() {
  expect(await screen.findByTestId(TAB_BAR_TEST_ID)).toBeTruthy();
}

describe.each(['ios', 'android', 'web'] as const)('What should friends call you? (%s)', (os) => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', os);
  });

  it('a profile with a name: no step; Home shows after one name read', async () => {
    server.displayName = 'Ana';
    renderRouter(ROUTES, { initialUrl: '/' });
    await homeReady();
    expect(stepShown()).toBe(false);
    expect(nameReads()).toHaveLength(1);
  });

  it('no name: the step shows in place of Home; Continue is off until a name is typed', async () => {
    renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    expect(screen.queryByTestId(TAB_BAR_TEST_ID)).toBeNull();
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByRole('button', { name: USERNAME_GATE_COPY.signOut })).toBeTruthy();
    await typeName('   ');
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: true });
    await typeName('Ana');
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('saving the name writes display_name, closes the step and shows Home with no second read', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    await typeName('  Ana   Silva ');
    await act(async () => {
      fireEvent.press(continueButton());
    });
    await homeReady();
    expect(router.getPathname()).toBe('/');
    expect(nameWrites().map((q) => q.calls.map((c) => [c.method, ...c.args]))).toEqual([
      [
        ['update', { display_name: 'Ana Silva' }],
        ['eq', 'id', 'user-a'],
        ['select', 'display_name'],
      ],
    ]);
    expect(nameReads()).toHaveLength(1);
  });

  it('a double tap on Continue saves once', async () => {
    renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    await typeName('Ana');
    await act(async () => {
      fireEvent.press(continueButton());
      fireEvent.press(continueButton());
    });
    await homeReady();
    expect(nameWrites()).toHaveLength(1);
  });

  it('a failed save shows calm copy and stays on the step', async () => {
    server.saveError = { code: '08006', message: 'raw server text' };
    renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    await typeName('Ana');
    await act(async () => {
      fireEvent.press(continueButton());
    });
    expect(await screen.findByText(COPY.errors.error)).toBeTruthy();
    expect(screen.queryByText(/raw server text/)).toBeNull();
    expect(stepShown()).toBe(true);
  });

  it('a name over 50 characters shows the limit and cannot be saved', async () => {
    renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    await typeName('a'.repeat(51));
    expect(screen.getByText(COPY.errors.too_long)).toBeTruthy();
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('"Deleted account" is reserved (delete account rule N, C-X6): the error shows and nothing is written', async () => {
    renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    await typeName(' deleted ACCOUNT ');
    expect(screen.getByText(COPY.errors.reserved)).toBeTruthy();
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => {
      fireEvent.press(continueButton());
    });
    expect(nameWrites()).toHaveLength(0);
    // Positive control: a different name clears the error and can be saved.
    await typeName('Deleted accounts');
    expect(screen.queryByText(COPY.errors.reserved)).toBeNull();
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('a failed name read does not block the app: Home shows', async () => {
    server.readError = true;
    renderRouter(ROUTES, { initialUrl: '/' });
    await homeReady();
    expect(stepShown()).toBe(false);
  });

  it('comes before "Choose your username"; after the name, the username step shows', async () => {
    server.usernameLocked = false;
    renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    expect(screen.queryByRole('header', { name: USERNAME_GATE_COPY.title })).toBeNull();
    await typeName('Ana');
    await act(async () => {
      fireEvent.press(continueButton());
    });
    expect(await screen.findByRole('header', { name: USERNAME_GATE_COPY.title })).toBeTruthy();
    expect(stepShown()).toBe(false);
  });

  it('Sign out from the step signs out and lands on sign-in', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: USERNAME_GATE_COPY.signOut }));
    });
    await waitFor(() => expect(router.getPathname()).toBe('/sign-in'));
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
  // ----- entry routes (review R4) -----

  it('cold-start deep link to a bill: the step, then the bill, URL unchanged', async () => {
    const router = renderRouter(ROUTES, { initialUrl: `/bills/${BILL}` });
    await findStep();
    expect(screen.queryByText(`Bill stand-in ${BILL}`)).toBeNull();
    expect(router.getPathname()).toBe(`/bills/${BILL}`);
    await saveName('Ana');
    expect(await screen.findByText(`Bill stand-in ${BILL}`)).toBeTruthy();
    expect(router.getPathname()).toBe(`/bills/${BILL}`);
    expect(nameWrites()).toHaveLength(1);
  });

  if (os === 'ios') {
    it('a stored invite resumed after an Apple sign-in with no name: the step, then the invited bill', async () => {
      supabase.__setInitialSession(null);
      apple.signInAsync.mockResolvedValue({ identityToken: 'tok', fullName: null } as never);
      await savePendingInvite(storage, CODE, Date.now());
      const router = renderRouter(ROUTES, { initialUrl: '/sign-in' });
      const button = await screen.findByRole('button', { name: APPLE_SIGN_IN_COPY.button });
      await press(button);
      await waitFor(() => expect(router.getPathname()).toBe(`/bills/${BILL}`));
      await findStep();
      await saveName('Ana');
      expect(await screen.findByText(`Bill stand-in ${BILL}`)).toBeTruthy();
      expect(router.getPathname()).toBe(`/bills/${BILL}`);
      expect(joins()).toHaveLength(1);
    });

    it("an Apple first sign-in WITH a name and a stored invite: the USER_UPDATED from the name write doesn't send it back Home", async () => {
      supabase.__setInitialSession(null);
      apple.signInAsync.mockResolvedValue({ identityToken: 'tok', fullName: { givenName: 'Ada', familyName: null } } as never);
      await savePendingInvite(storage, CODE, Date.now());
      // On a phone these are separate moments: SIGNED_IN renders, the resume starts its (slow,
      // SecureStore) invite read, and only then does the name write's USER_UPDATED arrive. Both the
      // invite read and the metadata write are held so each lands in its own render.
      let releaseRead!: () => void;
      const readGate = new Promise<void>((r) => (releaseRead = r));
      const realGet = storage.getItem.bind(storage);
      jest.spyOn(storage, 'getItem').mockImplementation(async (key) => {
        await readGate;
        return realGet(key);
      });
      let releaseUpdate!: () => void;
      const updateGate = new Promise<void>((r) => (releaseUpdate = r));
      const realUpdate = supabase.auth.updateUser.getMockImplementation();
      supabase.auth.updateUser.mockImplementationOnce(async (attrs) => {
        await updateGate;
        return realUpdate!(attrs);
      });
      const router = renderRouter(ROUTES, { initialUrl: '/sign-in' });
      await press(await screen.findByRole('button', { name: APPLE_SIGN_IN_COPY.button }));
      await act(async () => {}); // SIGNED_IN rendered; the resume is waiting on storage
      await act(async () => releaseUpdate()); // USER_UPDATED, still on the sign-in screen
      await act(async () => {});
      expect(supabase.auth.updateUser).toHaveBeenCalledWith({ data: { full_name: 'Ada' } });
      await act(async () => releaseRead());
      expect(await screen.findByText(`Bill stand-in ${BILL}`)).toBeTruthy();
      // Let every late effect run (the resume effect's re-run, its storage read): the route must stay.
      for (let i = 0; i < 10; i += 1) {
        await act(async () => {});
      }
      expect(router.getPathname()).toBe(`/bills/${BILL}`);
      expect(stepShown()).toBe(false);
      expect(joins()).toHaveLength(1);
      // The resume ran once: USER_UPDATED (same user) must not start a second one, which could find
      // the invite already taken and replace the route with Home.
      const inviteReads = (storage.getItem as jest.Mock).mock.calls.filter(([key]) => key === PENDING_INVITE_KEY);
      expect(inviteReads).toHaveLength(1);
    });
  }

  if (os === 'android') {
    it('the hardware back button stays on the step', async () => {
      type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
      const handlers: BackListener[] = [];
      jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
        handlers.push(handler);
        return { remove: () => void handlers.splice(handlers.indexOf(handler), 1) };
      });
      renderRouter(ROUTES, { initialUrl: `/bills/${BILL}` });
      await findStep();
      const newest = handlers[handlers.length - 1];
      let handled: boolean | null | undefined = false;
      await act(async () => {
        handled = newest?.({} as Parameters<BackListener>[0]);
      });
      expect(handled).toBe(true);
      expect(stepShown()).toBe(true);
    });
  }

  // ----- Skip (review R5, SIWA-13) -----

  it('"Skip for now" closes the step with no write, remembers it, and a later launch does not ask again', async () => {
    const first = renderRouter(ROUTES, { initialUrl: '/' });
    await findStep();
    await press(screen.getByRole('button', { name: COPY.skip }));
    await homeReady();
    expect(nameWrites()).toHaveLength(0);
    await waitFor(() => expect(storage.data.get(nameStepSkipKey('user-a'))).toBe('1'));
    first.unmount();

    // A new launch: memory is fresh, the device remembers.
    resetDisplayNameStatusForTests();
    resetUsernameStatusForTests();
    resetResumeGateForTests();
    renderRouter(ROUTES, { initialUrl: '/' });
    await homeReady();
    expect(stepShown()).toBe(false);
  });

  it("after a skip, Profile offers \"Add your name\": an opt-in field that saves in place, with no step", async () => {
    storage.data.set(nameStepSkipKey('user-a'), '1');
    const router = renderRouter(ROUTES, { initialUrl: '/profile' });
    await press(await screen.findByRole('button', { name: COPY.addName }));
    await typeName('Ana');
    await press(screen.getByRole('button', { name: COPY.saveName }));
    await waitFor(() => expect(screen.queryByRole('button', { name: COPY.addName })).toBeNull());
    expect(screen.getByText('Ana')).toBeTruthy();
    expect(stepShown()).toBe(false);
    expect(router.getPathname()).toBe('/profile');
    expect(nameWrites().map((q) => q.calls[0])).toEqual([{ method: 'update', args: [{ display_name: 'Ana' }] }]);
  });
});
