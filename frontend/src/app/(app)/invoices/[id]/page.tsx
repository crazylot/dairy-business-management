"use client";
import Link from "next/link";
import { use, useState } from "react";
import { Ban } from "lucide-react";
import { api, type Invoice } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { customerName, fmtDate, inr, qtyStr, unitLabel } from "@/lib/format";
import { ShareButtons } from "@/components/ShareButtons";
import { Badge, Button, Card, cn, ErrorBox, Field, Input, Sheet, Spinner } from "@/components/ui";

export default function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: inv, error, loading, setData } = useApi<Invoice>(`/api/invoices/${id}`);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [cErr, setCErr] = useState<string | null>(null);

  if (loading && !inv) return <Spinner />;
  if (error || !inv) return <ErrorBox message={error || "Not found"} />;

  async function cancel() {
    setBusy(true);
    setCErr(null);
    try {
      setData(await api.post<Invoice>(`/api/invoices/${id}/cancel`, { reason }));
      setCancelOpen(false);
    } catch (e) { setCErr((e as Error).message); } finally { setBusy(false); }
  }

  const bal = Number(inv.balance_after);
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Bill {inv.invoice_number}</h1>
          <p className="text-stone-500">{fmtDate(inv.invoice_date)}</p>
        </div>
        {inv.status === "cancelled" ? <Badge tone="red">Cancelled</Badge> : <Badge tone="green">Saved</Badge>}
      </div>

      {inv.status === "cancelled" && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-800">
          This bill is cancelled{inv.cancel_reason ? `: ${inv.cancel_reason}` : ""}. Its amount was removed from the customer&apos;s baaki.
        </div>
      )}

      <Card>
        <Link href={`/customers/${inv.customer_id}`} className="text-lg font-bold text-brand-800 underline-offset-4 hover:underline">{customerName(inv.customer_name, inv.customer_name_hi)}</Link>
        {inv.customer_phone && <div className="text-stone-500">{inv.customer_phone}</div>}
        <div className="mt-3 divide-y divide-stone-100">
          {inv.items.map((it) => (
            <div key={it.line_no} className="flex items-center justify-between py-2">
              <div>
                <div className="font-semibold">{it.name_hi ? `${it.name_hi} / ${it.name_en}` : it.name_en}</div>
                <div className="tabular text-sm text-stone-500">{qtyStr(it.quantity)} {unitLabel(it.unit)} × {inr(it.rate)}</div>
              </div>
              <div className="tabular font-bold">{inr(it.amount)}</div>
            </div>
          ))}
        </div>
        <div className="tabular mt-2 space-y-1 border-t border-stone-200 pt-2">
          <Line l="Items total" v={inr(inv.subtotal)} />
          <Line l="Previous baaki" v={inr(inv.previous_balance)} />
          <Line l="Jama" v={inr(inv.payment_received)} />
          <Line l={bal < 0 ? "Advance" : "Baaki"} v={inr(Math.abs(bal))} strong />
          {inv.current_balance !== null && inv.current_balance !== inv.balance_after && (
            <p className="pt-1 text-sm text-stone-500">Baaki today: <b>{inr(inv.current_balance)}</b></p>
          )}
        </div>
        {inv.notes && <p className="mt-2 text-stone-600">Note: {inv.notes}</p>}
      </Card>

      <ShareButtons inv={inv} />

      {inv.status === "final" && (
        <Button variant="ghost" className="w-full text-red-700" onClick={() => setCancelOpen(true)}>
          <Ban className="h-5 w-5" /> Cancel bill
        </Button>
      )}

      <Sheet open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel bill?">
        <p className="mb-3 text-stone-700">
          The bill stays on record (marked cancelled) and {inr(inv.subtotal)} is removed from the customer&apos;s baaki.
          {Number(inv.payment_received) > 0 && <> The {inr(inv.payment_received)} jama stays (cancel it separately from the customer&apos;s khata if it is wrong).</>}
        </p>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong customer" autoFocus /></Field>
        <div className="mt-3"><ErrorBox message={cErr} /></div>
        <div className="mt-4 flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setCancelOpen(false)}>Keep</Button>
          <Button variant="danger" className="flex-1" disabled={reason.trim().length < 2} loading={busy} onClick={cancel}>Cancel bill</Button>
        </div>
      </Sheet>
    </div>
  );
}

function Line({ l, v, strong }: { l: string; v: string; strong?: boolean }) {
  return <div className={cn("flex justify-between", strong && "text-lg font-bold")}><span className="text-stone-600">{l}</span><span>{v}</span></div>;
}
