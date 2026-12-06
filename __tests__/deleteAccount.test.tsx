// Delete account screens (docs/specs/2026-12-01-delete-account.md T7; criteria 45–52 and 54): the
// Profile row on both entry routes, /delete-account's states (loading, nothing open, open items,
// failed check, confirm, deleting, every error), the sign-in notice after deleting, and a session
// that ends mid-delete. Runs on iOS, Android and web (Platform.OS set explicitly, lesson 2026-11-19).
// openItems is mocked at lib/accountDeletion.ts's export (its math is lib/accountDeletion.test.ts's);
// deleteMyAccount and afterAccountDeleted are the real ones against the fake Supabase, so the rpc
// count and the sign-out are real. Copy is imported from lib, so a test can't pass on a string the
// screen built itself.
import { router as appRouter } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { ReactElement } from 'react';
import { BackHandler, Platform, StyleSheet, Text } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';

import * as accountDeletion from '@/lib/accountDeletion';
import { DELETE_ACCOUNT_COPY as COPY, stillOpenLine, type OpenItem, type OpenItemsResult } from '@/lib/accountDeletion';
import { clearAccountDeletedNotice } from '@/lib/accountDeletedNotice';
import { payMethodKey } from '@/lib/sentCheck';
import { storage as realStorage } from '@/lib/storage';
import { supabase as realSupabase } from '@/lib/supabase';
import { colors } from '@/lib/theme';
import { fakeSession, type FakeResult, type FakeSupabase, type MemoryStorage } from '@/test-utils/fakes';

jest.mock('@/lib/supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});
jest.mock('@/lib/storage', () => {
  const { createMemoryStorage } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { storage: createMemoryStorage() };
});
jest.mock('@/lib/accountDeletion', () => {
  const actual = jest.requireActual<typeof import('@/lib/accountDeletion')>('@/lib/accountDeletion');
  return {
    ...actual,
    openItems: jest.fn(),
    afterAccountDeleted: jest.fn((...args: Parameters<typeof actual.afterAccountDeleted>) => actual.afterAccountDeleted(...args)),
  };
});

const supabase = realSupabase as unknown as FakeSupabase;
const storage = realStorage as unknown as MemoryStorage;
const openItems = accountDeletion.openItems as jest.MockedFunction<typeof accountDeletion.openItems>;
const afterDeleted = accountDeletion.afterAccountDeleted as jest.MockedFunction<typeof accountDeletion.afterAccountDeleted>;

const ME = '0e000000-0000-4000-8000-000000000001';
const BILL = 'b0000000-0000-4000-8000-000000000001';
const GROUP = '90000000-0000-4000-8000-000000000001';

const BILL_ITEM: OpenItem = { kind: 'bill', id: BILL, label: "Hana's bill · Nov 20", state: 'owe', cents: 500, alsoOwedCents: 300 };
const GROUP_ITEM: OpenItem = { kind: 'group', id: GROUP, label: 'Tahoe trip', state: 'owed', cents: 1200, alsoOwedCents: null };
const CLAIM_ITEM: OpenItem = { kind: 'bill', id: 'b0000000-0000-4000-8000-000000000002', label: 'Your bill · Nov 18', state: 'to_claim', cents: null, alsoOwedCents: null };

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve: (v: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Review R1: what the own-profile check after a lost answer reads. */
let ownDeletedAt: FakeResult = { data: { deleted_at: null }, error: null };
/** The delete rpc's answers, in order; a Deferred holds one open. */
let deleteReplies: (FakeResult | Deferred<FakeResult>)[] = [];
const deleteCalls = () => supabase.rpc.mock.calls.filter(([fn]) => fn === 'delete_my_account');

function signInAs(opts: { apple?: boolean } = {}) {
  const s = fakeSession('Ada Lovelace');
  const user = { ...s.user, id: ME, app_metadata: opts.apple ? { provider: 'apple', providers: ['apple'] } : { provider: 'google', providers: ['google'] } };
  supabase.__setInitialSession({ ...s, user } as typeof s);
}

function StandIn({ label }: { label: string }): ReactElement {
  return <Text>{label}</Text>;
}
const ROUTES = {
  appDir: './app',
  overrides: {
    '(app)/(tabs)/index': () => <StandIn label="Home stand-in" />,
    '(app)/bills/[id]/index': () => <StandIn label="Bill stand-in" />,
    '(app)/groups/[id]/index': () => <StandIn label="Group stand-in" />,
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  clearAccountDeletedNotice();
  storage.data.clear();
  supabase.__queries.length = 0;
  signInAs();
  deleteReplies = [];
  supabase.__setRpc((fn) => {
    if (fn === 'people_i_split_with') return { data: [], error: null };
    if (fn === 'delete_my_account') {
      const next = deleteReplies.shift() ?? { data: null, error: null };
      return 'promise' in next ? next.promise : next;
    }
    return { data: null, error: null };
  });
  ownDeletedAt = { data: { deleted_at: null }, error: null };
  supabase.__setTable('profiles', (q) =>
    q.calls[0]?.args[0] === 'deleted_at' ? ownDeletedAt : { data: { display_name: 'Ada L.', venmo_username: null }, error: null },
  );
  openItems.mockResolvedValue({ status: 'ok', items: [] });
});

afterEach(() => {
  jest.restoreAllMocks();
});

const press = async (el: ReactTestInstance) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const button = (name: string) => screen.getByRole('button', { name });
const header = (name: string) => screen.findByRole('header', { name });
const deleteButton = () => button(COPY.deleteButton);
const isDisabled = (el: ReactTestInstance) => el.props.accessibilityState?.disabled === true;

async function openScreen(items: OpenItem[] | 'error' = []) {
  openItems.mockResolvedValue(items === 'error' ? { status: 'error' } : { status: 'ok', items });
  const router = renderRouter(ROUTES, { initialUrl: '/delete-account' });
  await header(items === 'error' ? COPY.screenTitle : items.length > 0 ? COPY.openTitle : COPY.confirmTitle);
  return router;
}

describe.each(['ios', 'android', 'web'] as const)('Delete account (%s)', (os) => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', os);
  });

  // ----- The Profile row (criterion 45) -----

  it.each(['/profile', '/account'])('45: from %s, "Delete account" is the last control, below Sign out, in danger text; a double tap pushes once', async (path) => {
    const router = renderRouter(ROUTES, { initialUrl: path });
    await screen.findByRole('button', { name: COPY.row });
    // The screen's own controls end with Sign out then Delete account (the tab bar and header follow
    // in the tree, so they're left out by taking everything up to Delete account).
    const labels = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string | undefined);
    const at = labels.indexOf(COPY.row);
    expect(labels.slice(at - 1, at + 1)).toEqual(['Sign out', COPY.row]);
    expect(labels.filter((l) => l === COPY.row)).toHaveLength(1);
    expect(button(COPY.row).props.accessibilityHint).toBe(COPY.rowHint);
    expect(StyleSheet.flatten(screen.getByText(COPY.row).props.style).color).toBe(colors.light.danger);
    await act(async () => {
      fireEvent.press(button(COPY.row));
      fireEvent.press(button(COPY.row));
    });
    await waitFor(() => expect(router.getPathname()).toBe('/delete-account'));
    await header(COPY.confirmTitle);
    // One push: a single Back returns to where the row was.
    await act(async () => appRouter.back());
    await waitFor(() => expect(router.getPathname()).toBe(path));
    expect(openItems).toHaveBeenCalledTimes(1);
  });

  // ----- Loading and nothing open (criterion 46) -----

  it('46: C-L1 while the check is pending; then, with nothing open, the plain confirm without C-N3', async () => {
    const pending = deferred<OpenItemsResult>();
    openItems.mockReturnValue(pending.promise);
    renderRouter(ROUTES, { initialUrl: '/delete-account' });
    expect(await screen.findByText(COPY.loading)).toBeTruthy();
    expect(screen.getByRole('header', { name: COPY.screenTitle })).toBeTruthy();
    expect(openItems).toHaveBeenCalledWith(ME);
    await act(async () => pending.resolve({ status: 'ok', items: [] }));
    expect(await header(COPY.confirmTitle)).toBeTruthy();
    for (const p of COPY.confirmBody) expect(screen.getByText(p)).toBeTruthy();
    expect(deleteButton()).toBeTruthy();
    expect(button(COPY.cancel)).toBeTruthy();
    // Positive control above (the body is drawn); no C-N3 line with nothing open.
    expect(screen.queryByText(/You still have/)).toBeNull();
    expect(screen.queryByText(COPY.loading)).toBeNull();
  });

  // ----- Open items (criterion 47) -----

  it('47: the open list: C-O1, C-O2, a row per item with its C-O3 (and C-O5) text, and C-O4', async () => {
    await openScreen([GROUP_ITEM, BILL_ITEM, CLAIM_ITEM]);
    expect(screen.getByText(COPY.openBody)).toBeTruthy();
    expect(screen.getByText("You're owed $12.00")).toBeTruthy();
    expect(screen.getByText('You owe $5.00')).toBeTruthy();
    expect(screen.getByText("and you're owed $3.00")).toBeTruthy();
    expect(screen.getByText('Items to claim')).toBeTruthy();
    const row = button("Hana's bill · Nov 20, You owe $5.00, and you're owed $3.00");
    expect(row.props.accessibilityHint).toBe(COPY.openBillHint);
    expect(button("Tahoe trip, You're owed $12.00").props.accessibilityHint).toBe(COPY.openGroupHint);
    expect(button(COPY.continue)).toBeTruthy();
    expect(button(COPY.backToProfile)).toBeTruthy();
  });

  it.each([
    ['bill', BILL_ITEM, `/bills/${BILL}`, 'Bill stand-in'],
    ['group', GROUP_ITEM, `/groups/${GROUP}`, 'Group stand-in'],
  ] as const)('47: tapping a %s row opens it once', async (_kind, item, path, standIn) => {
    const router = await openScreen([item]);
    const row = button(accountDeletion.openRowText(item).a11yLabel);
    await act(async () => {
      fireEvent.press(row);
      fireEvent.press(row);
    });
    expect(await screen.findByText(standIn)).toBeTruthy();
    expect(router.getPathname()).toBe(path);
  });

  it.each([
    [[BILL_ITEM], stillOpenLine(1), '1 unsettled bill or group'],
    [[GROUP_ITEM, BILL_ITEM, CLAIM_ITEM], stillOpenLine(3), '3 unsettled bills or groups'],
  ] as const)('47: Continue goes to the confirm with C-N3 (%#)', async (items, line, words) => {
    await openScreen([...items]);
    await press(button(COPY.continue));
    expect(await header(COPY.confirmTitle)).toBeTruthy();
    expect(screen.getByText(line)).toBeTruthy();
    expect(line).toContain(words);
  });

  it('47: Back to Profile goes back to Profile', async () => {
    const router = renderRouter(ROUTES, { initialUrl: '/profile' });
    openItems.mockResolvedValue({ status: 'ok', items: [BILL_ITEM] });
    await press(await screen.findByRole('button', { name: COPY.row }));
    await header(COPY.openTitle);
    await press(button(COPY.backToProfile));
    await waitFor(() => expect(router.getPathname()).toBe('/profile'));
  });

  it('a cold deep link: Cancel leaves to the tabs underneath (the (app) anchor)', async () => {
    const router = await openScreen([]);
    await press(button(COPY.cancel));
    await waitFor(() => expect(router.getPathname()).toBe('/'));
    expect(await screen.findByText('Home stand-in')).toBeTruthy();
  });

  it('coming back from a row re-checks quietly and keeps the list on screen', async () => {
    const router = await openScreen([BILL_ITEM, GROUP_ITEM]);
    await press(button(accountDeletion.openRowText(BILL_ITEM).a11yLabel));
    await screen.findByText('Bill stand-in');
    const again = deferred<OpenItemsResult>();
    openItems.mockReturnValue(again.promise);
    await act(async () => appRouter.back());
    // The list stays while the quiet re-check runs (no loading state).
    expect(await header(COPY.openTitle)).toBeTruthy();
    expect(screen.queryByText(COPY.loading)).toBeNull();
    await act(async () => again.resolve({ status: 'ok', items: [GROUP_ITEM] }));
    await waitFor(() => expect(screen.queryByText('You owe $5.00')).toBeNull());
    expect(screen.getByText("You're owed $12.00")).toBeTruthy();
  });

  // ----- Failed check (criterion 48) -----

  it('48: a failed check shows C-F1; Try again re-runs it; Continue anyway goes to the confirm without C-N3', async () => {
    await openScreen('error');
    expect(screen.getByText(COPY.checkFailed)).toBeTruthy();
    openItems.mockResolvedValue({ status: 'ok', items: [BILL_ITEM] });
    await press(button(COPY.tryAgain));
    expect(await header(COPY.openTitle)).toBeTruthy();
    expect(openItems).toHaveBeenCalledTimes(2);

    openItems.mockResolvedValue({ status: 'error' });
    renderRouter(ROUTES, { initialUrl: '/delete-account' });
    await screen.findByText(COPY.checkFailed);
    await press(button(COPY.continueAnyway));
    expect(await header(COPY.confirmTitle)).toBeTruthy();
    expect(screen.getByText(COPY.confirmBody[2]!)).toBeTruthy();
    expect(screen.queryByText(/You still have/)).toBeNull();
  });

  // ----- Deleting (criterion 49) -----

  it('49: two taps send one delete_my_account; while pending the button reads "Deleting…" and nothing leaves', async () => {
    type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
    const handlers: BackListener[] = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.push(handler);
      return { remove: () => void handlers.splice(handlers.indexOf(handler), 1) };
    });
    const held = deferred<FakeResult>();
    deleteReplies = [held];
    const router = await openScreen([]);
    await act(async () => {
      fireEvent.press(deleteButton());
      fireEvent.press(deleteButton());
    });
    expect(deleteCalls()).toEqual([['delete_my_account', {}]]);
    const busy = button(COPY.deleting);
    expect(busy.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    expect(isDisabled(button(COPY.cancel))).toBe(true);
    expect(isDisabled(button(COPY.back))).toBe(true);
    await press(button(COPY.cancel));
    await press(button(COPY.back));
    expect(router.getPathname()).toBe('/delete-account');
    if (os === 'android') {
      const newest = handlers[handlers.length - 1];
      expect(newest?.({} as Parameters<BackListener>[0])).toBe(true);
    }
    await act(async () => held.resolve({ data: null, error: { code: '40P01', message: 'deadlock' } }));
  });

  // ----- Success (criterion 50) -----

  it.each([false, true])('50: success clears, signs out and lands on /sign-in with C-S1 (Apple steps: %s)', async (apple) => {
    signInAs({ apple });
    await storage.setItem(payMethodKey(ME)!, 'cash');
    const router = await openScreen([]);
    await press(deleteButton());
    await waitFor(() => expect(router.getPathname()).toBe('/sign-in'));
    expect(await screen.findByText(COPY.deleted)).toBeTruthy();
    if (apple) expect(screen.getByText(COPY.appleSteps)).toBeTruthy();
    else expect(screen.queryByText(COPY.appleSteps)).toBeNull();
    expect(afterDeleted).toHaveBeenCalledTimes(1);
    expect(afterDeleted).toHaveBeenCalledWith(ME, apple, { announce: true });
    expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
    expect(storage.data.has(payMethodKey(ME)!)).toBe(false);
    // Dismiss hides it, and it doesn't come back on the next visit.
    await press(button(COPY.dismiss));
    expect(screen.queryByText(COPY.deleted)).toBeNull();
    screen.unmount();
    supabase.__setInitialSession(null);
    renderRouter(ROUTES, { initialUrl: '/sign-in' });
    expect(await screen.findByRole('header', { name: 'SplitIt' })).toBeTruthy();
    expect(screen.queryByText(COPY.deleted)).toBeNull();
  });

  // ----- Errors (criterion 51) -----

  it.each([
    ['network (unknown code)', { code: 'XX000', message: 'boom' }, COPY.errors.network],
    ['busy', { code: '40001', message: 'serialization' }, COPY.errors.busy],
    ['not_allowed', { code: '42501', message: 'not_allowed' }, COPY.errors.not_allowed],
  ] as const)('51: %s shows its copy, re-enables the button, stays put; a retry that succeeds completes', async (_name, error, copy) => {
    deleteReplies = [{ data: null, error: { ...error } }];
    const router = await openScreen([]);
    await press(deleteButton());
    expect(await screen.findByText(copy)).toBeTruthy();
    expect(screen.queryByText('boom')).toBeNull();
    expect(isDisabled(deleteButton())).toBe(false);
    expect(router.getPathname()).toBe('/delete-account');
    expect(afterDeleted).not.toHaveBeenCalled();
    // A retry after a lost answer: the function succeeds with no write; the app finishes as in 50.
    await press(deleteButton());
    await waitFor(() => expect(router.getPathname()).toBe('/sign-in'));
    expect(deleteCalls()).toHaveLength(2);
    expect(await screen.findByText(COPY.deleted)).toBeTruthy();
  });

  // ----- A lost answer (review R1) -----

  it('R1: the answer is lost but the delete committed (deleted_at set) → success, as in 50', async () => {
    deleteReplies = [{ data: null, error: { code: 'XX000', message: 'gateway' } }];
    ownDeletedAt = { data: { deleted_at: '2026-12-04T10:00:00.000000+00:00' }, error: null };
    const router = await openScreen([]);
    await press(deleteButton());
    await waitFor(() => expect(router.getPathname()).toBe('/sign-in'));
    expect(await screen.findByText(COPY.deleted)).toBeTruthy();
    expect(afterDeleted).toHaveBeenCalledTimes(1);
    expect(deleteCalls()).toHaveLength(1);
  });

  it('R1: the answer is lost and the check fails too → the "couldn\'t confirm" copy, button enabled, no sign-out', async () => {
    deleteReplies = [{ data: null, error: { code: 'XX000', message: 'gateway' } }];
    ownDeletedAt = { data: null, error: { code: '08006', message: 'offline' } };
    const router = await openScreen([]);
    await press(deleteButton());
    expect(await screen.findByText(COPY.errors.unknown)).toBeTruthy();
    expect(isDisabled(deleteButton())).toBe(false);
    expect(router.getPathname()).toBe('/delete-account');
    expect(afterDeleted).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });

  // ----- The session ends mid-delete (criterion 52, DA-9) -----

  it('52: signed out while the delete is pending: /sign-in with no notice, and no crash', async () => {
    const held = deferred<FakeResult>();
    deleteReplies = [held];
    const router = await openScreen([]);
    await press(deleteButton());
    await act(async () => {
      await supabase.auth.signOut();
    });
    await waitFor(() => expect(router.getPathname()).toBe('/sign-in'));
    await act(async () => held.resolve({ data: null, error: null }));
    expect(await screen.findByRole('header', { name: 'SplitIt' })).toBeTruthy(); // the sign-in screen is up
    expect(screen.queryByText(COPY.deleted)).toBeNull();
    await waitFor(() => expect(afterDeleted).toHaveBeenCalledWith(ME, false, { announce: false }));
  });

  // ----- Deleted, but this device couldn't sign out (DA-T7-4) -----

  it('deleted but the sign-out fails twice: "Your account was deleted." with Sign out, which tries again', async () => {
    supabase.auth.signOut.mockImplementationOnce(async () => ({ error: { message: 'offline' } }) as never);
    supabase.auth.signOut.mockImplementationOnce(async () => ({ error: { message: 'offline' } }) as never);
    const router = await openScreen([]);
    await press(deleteButton());
    expect(await header(COPY.deleted)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.back })).toBeNull();
    await press(button(COPY.signOutAgain));
    await waitFor(() => expect(router.getPathname()).toBe('/sign-in'));
    expect(await screen.findByText(COPY.deleted)).toBeTruthy(); // the first attempt's notice
  });

  // ----- Headings (criterion 54) -----

  it('54: each state has exactly one heading', async () => {
    await openScreen([BILL_ITEM]);
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual([COPY.openTitle]);
    await press(button(COPY.continue));
    await header(COPY.confirmTitle);
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual([COPY.confirmTitle]);
  });
});

// ----- Web semantics (criterion 54): what react-native-web puts in the DOM -----

describe('on web, the busy and disabled states reach the DOM', () => {
  function webMarkup(make: (React: typeof import('react')) => ReactElement): string {
    let html = '';
    jest.isolateModules(() => {
      jest.doMock('react-native', () => jest.requireActual('react-native-web'));
      jest.doMock('@/components/ui/Icon', () => ({ Icon: () => null }));
      const React = jest.requireActual<typeof import('react')>('react');
      // @types/react-dom isn't installed; this is the one function used.
      const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (el: ReactElement) => string }>('react-dom/server');
      html = renderToStaticMarkup(make(React));
    });
    return html;
  }

  it('"Deleting…" is aria-busy and aria-disabled; Cancel is aria-disabled', () => {
    const html = webMarkup((React) => {
      const { Button } = jest.requireActual<typeof import('@/components/ui/Button')>('@/components/ui/Button');
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(Button, { label: COPY.deleting, accessibilityLabel: COPY.deleting, variant: 'danger', loading: true, onPress: () => {} }),
        React.createElement(Button, { label: COPY.cancel, variant: 'ghost', disabled: true, onPress: () => {} }),
      );
    });
    const deleting = html.match(/<[a-z]+ [^>]*aria-label="Deleting…"[^>]*>/)?.[0] ?? '';
    expect(deleting).toContain('aria-busy="true"');
    expect(deleting).toContain('aria-disabled="true"');
    expect(html).toMatch(/aria-disabled="true"[^>]*>(?:(?!<button).)*Cancel/s);
  });

  it('the Profile row is a button with its label', () => {
    const html = webMarkup((React) => {
      const { DeleteAccountRow } = jest.requireActual<typeof import('@/components/DeleteAccountRow')>('@/components/DeleteAccountRow');
      return React.createElement(DeleteAccountRow, { onPress: () => {} });
    });
    expect(html).toMatch(/role="button"[^>]*aria-label="Delete account"|aria-label="Delete account"[^>]*role="button"/);
  });
});
