// The register, the page Split opens on: every transaction for the months and filters picked,
// to read, search, refile and add to; the list's own heading says how many and how much. The
// charts are in Reports, and statements are gone through in the Inbox before they land here.

import { useMemo } from "react";
import { applyFilters, type Filters } from "./analytics";
import { type Txn } from "./types";
import FilterChips from "./FilterChips";
import TransactionsPanel, { type Change, type Rule } from "./TransactionsPanel";

export default function RegisterView({
  txns,
  income,
  me,
  allCategories,
  f,
  set,
  onAdd,
  onClassify,
  onRemember,
}: {
  txns: Txn[];
  income: string;
  me: string;
  allCategories: string[];
  f: Filters;
  set: (patch: Partial<Filters>) => void;
  onAdd: (txn: Txn | null) => void;
  onClassify: (changes: Change[]) => Promise<void>;
  onRemember: (rules: Rule[]) => Promise<void>;
}) {
  const view = useMemo(() => applyFilters(txns, f), [txns, f]);

  return (
    <>
      <FilterChips f={f} set={set} me={me} />

      <TransactionsPanel
        txns={view}
        all={txns}
        me={me}
        income={income}
        categories={allCategories}
        onMerchant={(merchant) => set({ merchant })}
        onAdd={onAdd}
        onClassify={onClassify}
        onRemember={onRemember}
      />
    </>
  );
}
