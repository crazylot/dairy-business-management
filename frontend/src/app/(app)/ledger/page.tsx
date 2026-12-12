"use client";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import type { Customer } from "@/lib/api";
import { useApi, useDebounced } from "@/lib/hooks";
import { inr } from "@/lib/format";
import { NameBlock, PageTitle } from "@/components/AppShell";
import { Card, cn, Empty, ErrorBox, Input, Spinner } from "@/components/ui";

/** Khata: pick a customer to open their full khata. Customers who owe money come first. */
export default function LedgerPage() {
  const [q, setQ] = useState("");
  const [onlyPending, setOnlyPending] = useState(true);
  const dq = useDebounced(q, 250);
  const params = new URLSearchParams();
  if (dq) params.set("q", dq);
  const { data, error, loading } = useApi<Customer[]>(`/api/customers?${params}`);

  const list = (data ?? [])
    .filter((c) => !onlyPending || dq || Number(c.balance) !== 0)
    .sort((a, b) => Number(b.balance) - Number(a.balance));
  const totalDue = (data ?? []).reduce((s, c) => s + Math.max(0, Number(c.balance)), 0);

  return (
    <div className="space-y-4">
      <PageTitle title="Khata" sub="Who owes how much. Tap a name for the full khata." />

      <div className="rounded-2xl bg-red-50 p-4 text-center ring-1 ring-red-200">
        <div className="text-[15px] font-semibold text-red-900">Total baaki</div>
        <div className="tabular text-3xl font-bold text-red-700">{data ? inr(totalDue) : "…"}</div>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400" />
        <Input className="h-14 pl-10 text-lg" placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="flex gap-2">
        {([[true, "With baaki"], [false, "All customers"]] as const).map(([v, l]) => (
          <button key={String(v)} onClick={() => setOnlyPending(v)}
            className={cn("rounded-full px-4 py-2 text-[15px] font-semibold", onlyPending === v ? "bg-stone-900 text-white" : "bg-white text-stone-600 ring-1 ring-stone-200")}>{l}</button>
        ))}
      </div>

      <ErrorBox message={error} />
      {loading && !data ? <Spinner /> : list.length === 0 ? (
        <Empty>{dq ? "No customers found" : "No baaki 🎉"}</Empty>
      ) : (
        <Card className="divide-y divide-stone-100 p-0">
          {list.map((c) => {
            const b = Number(c.balance);
            return (
              <Link key={c.id} href={`/customers/${c.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-stone-50">
                <span className="min-w-0 flex-1"><NameBlock name={c.name} name_hi={c.name_hi} /></span>
                <span className="text-right">
                  <span className="block text-[12px] text-stone-500">{b > 0 ? "Baaki" : b < 0 ? "Advance" : "Clear"}</span>
                  <span className={cn("tabular block text-lg font-bold", b > 0 ? "text-red-700" : b < 0 ? "text-sky-800" : "text-stone-400")}>{inr(Math.abs(b))}</span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-stone-400" />
              </Link>
            );
          })}
        </Card>
      )}
    </div>
  );
}
