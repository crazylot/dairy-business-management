"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowDownLeft, BarChart3, BookOpen, ChevronRight, IndianRupee, Plus, ReceiptText, Undo2, Users } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { dayLabel, fmtTime, inr } from "@/lib/format";
import { PeriodPicker, PRESETS, periodText, type Period } from "@/components/PeriodPicker";
import { NameBlock } from "@/components/AppShell";
import { Badge, buttonVariants, Card, cn, ErrorBox, Spinner } from "@/components/ui";

type Event = {
  type: "bill" | "jama" | "return"; id: number; created_at: string; customer_id: number; customer_name: string; customer_name_hi?: string | null;
  amount: string; status: string; reference: string; detail: string; invoice_id?: number | null;
};
type Activity = {
  date_from: string; date_to: string;
  totals: { sales: string; bills: number; jama: string; jama_count: number; cancelled: number };
  days: { date: string; sales: string; jama: string; items: Event[] }[];
};
type Dashboard = { today_sales: string; today_invoices: number; today_payments: string; total_outstanding: string };

const TILES = [
  { href: "/payments", label: "Jama", icon: IndianRupee },
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/ledger", label: "Khata", icon: BookOpen },
  { href: "/reports", label: "Reports", icon: BarChart3 },
];

export default function HomePage() {
  const [period, setPeriod] = useState<Period>(PRESETS.today());
  const { data: dash } = useApi<Dashboard>("/api/dashboard");
  const { data, error, loading } = useApi<Activity>(`/api/activity?date_from=${period.from}&date_to=${period.to}`);
  const single = period.from === period.to;

  return (
    <div className="space-y-5">
      {/* The one main action */}
      <Link href="/bill/new" className={cn(buttonVariants({ size: "lg" }), "h-auto w-full justify-start gap-4 rounded-2xl px-5 py-5")}>
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15"><Plus className="h-9 w-9" strokeWidth={2.5} /></span>
        <span className="text-left leading-tight">
          <span className="block text-2xl font-bold">New Bill</span>
          <span className="block text-[15px] font-normal opacity-90">Make a bill and share it on WhatsApp</span>
        </span>
      </Link>

      {/* Three numbers that matter today */}
      <div className="tabular grid grid-cols-3 gap-2">
        <Kpi label="Today's sales" value={dash ? inr(dash.today_sales) : "…"} />
        <Kpi label="Today's jama" value={dash ? inr(dash.today_payments) : "…"} tone="green" />
        <Kpi label="Total baaki" value={dash ? inr(dash.total_outstanding) : "…"} tone="red" href="/ledger" />
      </div>

      {/* Other sections */}
      <div className="grid grid-cols-2 gap-3">
        {TILES.map((t) => (
          <Link key={t.href} href={t.href} className="flex flex-col gap-2 rounded-2xl bg-white p-4 ring-1 ring-stone-200 active:bg-stone-50">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-800"><t.icon className="h-6 w-6" /></span>
            <span className="leading-tight">
              <span className="block text-lg font-bold">{t.label}</span>
            </span>
          </Link>
        ))}
      </div>

      {/* Transactions list */}
      <section className="space-y-3">
        <div>
          <h2 className="text-xl font-bold">Bills & Jama</h2>
          <p className="text-[15px] text-stone-500">{periodText(period)}</p>
        </div>
        <PeriodPicker value={period} onChange={setPeriod} chips={["today", "yesterday", "week", "custom"]} />
        <ErrorBox message={error} />
        {loading && !data ? <Spinner /> : data && (
          data.days.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-stone-200 p-8 text-center text-stone-500">
              <p>{single ? "No bills or jama on this day." : "No bills or jama in this period."}</p>
              {period.key === "today" && <Link href="/bill/new" className={cn(buttonVariants({ size: "sm" }), "mt-3")}><Plus className="h-4 w-4" /> Make today&apos;s first bill</Link>}
            </div>
          ) : data.days.map((day) => (
            <div key={day.date}>
              <div className="sticky top-14 z-10 -mx-4 flex items-baseline justify-between bg-cream/95 px-4 py-2 backdrop-blur md:top-0">
                <h3 className="font-bold">{dayLabel(day.date)}</h3>
                <span className="tabular text-[13px] text-stone-500">Sales <b className="text-stone-800">{inr(day.sales)}</b> · Jama <b className="text-emerald-700">{inr(day.jama)}</b></span>
              </div>
              <Card className="divide-y divide-stone-100 p-0">
                {day.items.map((e) => <EventRow key={`${e.type}-${e.id}`} e={e} />)}
              </Card>
            </div>
          ))
        )}
      </section>

      <Link href="/reports" className="flex items-center justify-between rounded-2xl bg-white px-4 py-3 text-[15px] ring-1 ring-stone-200">
        <span>Full reports</span>
        <ChevronRight className="h-5 w-5 text-brand-700" />
      </Link>
    </div>
  );
}

function Kpi({ label, value, tone, href }: { label: string; value: string; tone?: "green" | "red"; href?: string }) {
  const body = (
    <div className="h-full rounded-2xl bg-white p-3 text-center ring-1 ring-stone-200">
      <div className="text-[14px] font-semibold text-stone-700">{label}</div>
      <div className={cn("mt-1 text-lg font-bold sm:text-xl", tone === "green" && "text-emerald-700", tone === "red" && "text-red-700")}>{value}</div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function EventRow({ e }: { e: Event }) {
  if (e.type === "return") return <ReturnRow e={e} />;
  const isBill = e.type === "bill";
  const off = e.status === "cancelled" || e.status === "void";
  const href = isBill ? `/invoices/${e.id}` : `/customers/${e.customer_id}`;
  return (
    <Link href={href} className="flex items-center gap-3 px-3 py-3 active:bg-stone-50">
      <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
        isBill ? "bg-stone-100 text-stone-700" : "bg-emerald-50 text-emerald-700")}>
        {isBill ? <ReceiptText className="h-5 w-5" /> : <ArrowDownLeft className="h-5 w-5" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <NameBlock name={e.customer_name} name_hi={e.customer_name_hi} className="min-w-0" />
          {off && <Badge tone="red">Cancelled</Badge>}
        </div>
        <div className="truncate text-[13px] text-stone-500">
          {isBill ? `Bill · ${e.detail}` : `Jama · ${e.reference}${e.detail ? ` · ${e.detail}` : ""}`}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className={cn("tabular font-bold", off ? "text-stone-400 line-through" : isBill ? "text-stone-900" : "text-emerald-700")}>
          {isBill ? "" : "+"}{inr(e.amount)}
        </div>
        <div className="text-[12px] text-stone-400">{fmtTime(e.created_at)}</div>
      </div>
    </Link>
  );
}

/** Goods given back on a bill: shown in red and taken off the day's sales. */
function ReturnRow({ e }: { e: Event }) {
  const off = e.status === "cancelled";
  return (
    <Link href={`/invoices/${e.invoice_id}`} className="flex items-center gap-3 px-3 py-3 active:bg-stone-50">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-700"><Undo2 className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <NameBlock name={e.customer_name} name_hi={e.customer_name_hi} className="min-w-0" />
          {off && <Badge tone="red">Undone</Badge>}
        </div>
        <div className="truncate text-[13px] text-stone-500">Return · {e.reference} · {e.detail}</div>
      </div>
      <div className="shrink-0 text-right">
        <div className={cn("tabular font-bold", off ? "text-stone-400 line-through" : "text-red-700")}>−{inr(e.amount)}</div>
        <div className="text-[12px] text-stone-400">{fmtTime(e.created_at)}</div>
      </div>
    </Link>
  );
}
