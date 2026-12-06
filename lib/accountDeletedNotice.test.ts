import { clearAccountDeletedNotice, setAccountDeletedNotice, takeAccountDeletedNotice } from './accountDeletedNotice';

// Delete account T5, criterion 39: the sign-in screen's one-shot notice.
describe('accountDeletedNotice', () => {
  afterEach(() => clearAccountDeletedNotice());

  it('returns the notice once, then null', () => {
    expect(takeAccountDeletedNotice()).toBeNull(); // positive control: nothing before it is set
    setAccountDeletedNotice({ hadApple: true });
    expect(takeAccountDeletedNotice()).toEqual({ hadApple: true });
    expect(takeAccountDeletedNotice()).toBeNull();
  });

  it('keeps hadApple false as false', () => {
    setAccountDeletedNotice({ hadApple: false });
    expect(takeAccountDeletedNotice()).toEqual({ hadApple: false });
  });

  it('the newest set wins', () => {
    setAccountDeletedNotice({ hadApple: false });
    setAccountDeletedNotice({ hadApple: true });
    expect(takeAccountDeletedNotice()).toEqual({ hadApple: true });
  });

  it('clear drops a pending notice', () => {
    setAccountDeletedNotice({ hadApple: true });
    clearAccountDeletedNotice();
    expect(takeAccountDeletedNotice()).toBeNull();
  });
});
