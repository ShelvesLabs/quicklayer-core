// Whose play the statistics show: the account signed in now first, the others the history knows
// by the order they first played, every account last. The ids are opaque: another account goes by
// the name it had while signed in here, or by a number. A history of one account shows all play.
// The panel and the pages share the one choice the engine keeps.
import { type ShChoiceOption, ShDropdownRow, ShSection } from "@shelveslabs/ui";
import type { AccountScope, Engine, Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import { useStore } from "./hooks";

type Translate = TranslateOf<PresentationKey>;

/** What the choice needs from the engine: the accounts, the kept choice and its change. */
export type AccountChoiceEngine = Pick<Engine, "state" | "accounts" | "chooseScope">;

const choiceValue = (scope: AccountScope) => (typeof scope === "string" ? scope : scope.account);

const scopeOf = (value: string): AccountScope =>
  value === "signed-in" || value === "device" ? value : { account: value };

/** The other accounts by the name each had here, the ones without one numbered in turn. */
function otherOptions(
  others: readonly string[],
  names: Readonly<Record<string, string>>,
  t: Translate,
): ShChoiceOption[] {
  let unnamed = 0;
  return others.map((id) => ({
    value: id,
    label: names[id] ?? t("stats.account.numbered", { number: ++unnamed }),
  }));
}

function accountOptions(engine: AccountChoiceEngine, t: Translate): ShChoiceOption[] {
  const { account, accountNames } = engine.state.get();
  const others = engine.accounts().filter((id) => id !== account);
  return [
    ...(account === null ? [] : [{ value: "signed-in", label: t("stats.account.this") }]),
    ...otherOptions(others, accountNames, t),
    { value: "device", label: t("stats.scope.all") },
  ];
}

/** The kept choice as the page reads it: an account no longer kept, or the one signed in now,
 *  reads as its own option, and a history of one account reads every account. */
export function shownScope(
  scope: AccountScope,
  account: string | null,
  accounts: readonly string[],
): AccountScope {
  if (accounts.length < 2) return "device";
  if (typeof scope !== "string") return scopeOfAccount(scope.account, account, accounts);
  return scope === "signed-in" && account === null ? "device" : scope;
}

function scopeOfAccount(
  id: string,
  account: string | null,
  accounts: readonly string[],
): AccountScope {
  if (id === account) return "signed-in";
  return accounts.includes(id) ? { account: id } : "device";
}

/** The scope the page reads with, from the engine's state and accounts. */
export function useShownScope(engine: AccountChoiceEngine): AccountScope {
  const { scope, account } = useStore(engine.state);
  return shownScope(scope, account, engine.accounts());
}

/** The choice as one row, for the panel's top: the same kept value the pages read. Draws nothing
 *  while the history has play of one account or none. */
export function AccountRow(props: { engine: AccountChoiceEngine; t: Translate }) {
  const { engine, t } = props;
  const scope = useShownScope(engine);
  if (engine.accounts().length < 2) return null;
  return (
    <ShDropdownRow
      label={t("stats.scope.label")}
      menuTitle={t("stats.scope.label")}
      options={accountOptions(engine, t)}
      value={choiceValue(scope)}
      onChange={(value) => void engine.chooseScope(scopeOf(value))}
    />
  );
}

/** The choice in a section of its own, as the pages draw it. */
export function AccountChoice(props: { engine: AccountChoiceEngine; t: Translate }) {
  if (props.engine.accounts().length < 2) return null;
  return (
    <ShSection>
      <AccountRow {...props} />
    </ShSection>
  );
}
