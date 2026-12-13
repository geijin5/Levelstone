/**
 * Something for the business, paid with the owner's own money (a personal card, cash). It's an
 * expense like any other, but no business bank or card paid it: the owner put that much in. So it
 * is "paid from" the owner's investment account (equity), and no bank balance changes.
 */
export type EquityAccount = { name: string; account_type: string; detail_type: string; system_role: string | null };

const NOT_PUT_IN = /draw|distribut|dividend|retained|opening|stock|treasury/i;

/** can this account stand for money the owner put in? Not draws, and not the accounts the books keep for themselves */
export const isOwnMoney = (a: EquityAccount) => a.account_type === "equity" && !a.system_role && !NOT_PUT_IN.test(`${a.name} ${a.detail_type}`);

/** the one to offer: "Owner investment" or "contributions" by name first, then the general owner's equity */
export function ownMoneyAccount<T extends EquityAccount & { is_active: boolean }>(accounts: T[]): T | null {
  const rank = (a: T) => (/invest|contribut/i.test(a.name) ? 0 : /contribut/i.test(a.detail_type) ? 1 : /owner/i.test(`${a.name} ${a.detail_type}`) ? 2 : 3);
  return accounts.filter((a) => a.is_active && isOwnMoney(a)).sort((a, b) => rank(a) - rank(b))[0] ?? null;
}
