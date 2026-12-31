"use client";
import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";
import { Ban, IndianRupee, Undo2 } from "lucide-react";
import { api, newKey, type Invoice, type InvoiceItem, type ReturnRec } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { customerName, fmtDate, inr, lineAmountPaise, qtyStr, todayISO, toPaise, unitLabel } from "@/lib/format";
import { ShareButtons } from "@/components/ShareButtons";
import { PaymentSheet } from "@/components/PaymentSheet";
import { Badge, Button, Card, cn, ErrorBox, Field, Input, Sheet, Spinner } from "@/components/ui";

export default function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: inv, error, loading, setData, reload } = useApi<Invoice>(`/api/invoices/${id}`);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [jamaOpen, setJamaOpen] = useState(false);
  const [undoRet, setUndoRet] = useState<ReturnRec | null>(null);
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

  const final = inv.status === "final";
  const hasReturns = Number(inv.returns_total) > 0;
  const bal = Number(inv.final_balance);
  const canReturn = final && inv.items.some((it) => Number(it.quantity) > Number(it.returned_quantity));
  const left = toPaise(inv.subtotal) - toPaise(inv.returns_total);
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Bill {inv.invoice_number}</h1>
          <p className="text-stone-500">{fmtDate(inv.invoice_date)}</p>
        </div>
        {inv.status === "cancelled" ? <Badge tone="red">Cancelled</Badge> : hasReturns ? <Badge tone="amber">Items returned</Badge> : <Badge tone="green">Saved</Badge>}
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
                <div className="font-semibold">{it.name_en}</div>
                <div className="tabular text-sm text-stone-500">{qtyStr(it.quantity)} {unitLabel(it.unit)} × {inr(it.rate)}</div>
                {Number(it.returned_quantity) > 0 && <div className="text-[13px] font-semibold text-red-700">Returned {qtyStr(it.returned_quantity)} {unitLabel(it.unit)}</div>}
              </div>
              <div className="tabular font-bold">{inr(it.amount)}</div>
            </div>
          ))}
        </div>

        {inv.returns.length > 0 && (
          <div className="mt-2 rounded-xl bg-red-50/60 p-3 ring-1 ring-red-100">
            <div className="mb-1 font-bold text-red-800">Returned items</div>
            {inv.returns.map((r) => (
              <div key={r.id} className={cn("border-t border-red-100 py-2 first:border-t-0", r.status === "cancelled" && "opacity-60")}>
                <div className="flex items-center justify-between text-sm text-stone-600">
                  <span>{fmtDate(r.return_date)}{r.reason ? ` · ${r.reason}` : ""}</span>
                  {r.status === "cancelled" ? <Badge tone="red">Cancelled</Badge>
                    : final && <button className="font-semibold text-red-700 underline-offset-2 hover:underline" onClick={() => setUndoRet(r)}>Undo</button>}
                </div>
                {r.items.map((ri) => (
                  <div key={ri.line_no} className={cn("tabular flex justify-between text-[15px]", r.status === "cancelled" && "line-through")}>
                    <span>{ri.name_en} {qtyStr(ri.quantity)} {unitLabel(ri.unit)} × {inr(ri.rate)}</span>
                    <span className="font-semibold text-red-700">− {inr(ri.amount)}</span>
                  </div>
                ))}
                {r.status === "cancelled" && r.cancel_reason && <div className="text-[13px] text-stone-500">Undone: {r.cancel_reason}</div>}
              </div>
            ))}
          </div>
        )}

        <div className="tabular mt-2 space-y-1 border-t border-stone-200 pt-2">
          <Line l="Items total" v={inr(inv.subtotal)} />
          {hasReturns && <>
            <Line l="Returned" v={`− ${inr(inv.returns_total)}`} tone="red" />
            <Line l="Net bill" v={inr(inv.net_total)} bold />
          </>}
          <Line l="Previous baaki" v={inr(inv.previous_balance)} />
          <Line l="Jama" v={inr(inv.total_jama)} />
          <Line l={bal < 0 ? "Advance" : "Baaki"} v={inr(Math.abs(bal))} strong />
          {inv.current_balance !== null && Number(inv.current_balance) !== bal && (
            <p className="pt-1 text-sm text-stone-500">Customer&apos;s total baaki today: <b>{inr(inv.current_balance)}</b></p>
          )}
        </div>
        {inv.notes && <p className="mt-2 text-stone-600">Note: {inv.notes}</p>}
      </Card>

      {final && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="lg" className="whitespace-nowrap" disabled={!canReturn} onClick={() => setReturnOpen(true)}>
            <Undo2 className="h-5 w-5" /> Return items
          </Button>
          <Button size="lg" className="whitespace-nowrap" onClick={() => setJamaOpen(true)}>
            <IndianRupee className="h-5 w-5" /> Jama
          </Button>
        </div>
      )}

      <ShareButtons inv={inv} />

      {final && (
        <Button variant="ghost" className="w-full text-red-700" onClick={() => setCancelOpen(true)}>
          <Ban className="h-5 w-5" /> Cancel bill
        </Button>
      )}

      <ReturnSheet open={returnOpen} inv={inv} onClose={() => setReturnOpen(false)} onSaved={(x) => { setData(x); setReturnOpen(false); }} />
      <UndoReturnSheet ret={undoRet} onClose={() => setUndoRet(null)} onDone={(x) => { setData(x); setUndoRet(null); }} />
      <PaymentSheet open={jamaOpen} onClose={() => setJamaOpen(false)} title={`Jama — ${inv.invoice_number}`}
        customer={{ id: inv.customer_id, name: inv.customer_name, balance: inv.current_balance ?? undefined }}
        invoiceId={inv.id} suggested={bal > 0 ? { label: "This bill", amount: String(bal) } : undefined}
        onSaved={() => { setJamaOpen(false); reload(); }} />

      <Sheet open={cancelOpen} onClose={() => setCancelOpen(false)} title="Cancel bill?">
        <p className="mb-3 text-stone-700">
          The bill stays on record (marked cancelled) and {inr(left)} is removed from the customer&apos;s baaki.
          {Number(inv.total_jama) > 0 && <> The {inr(inv.total_jama)} jama stays (cancel it separately from the customer&apos;s khata if it is wrong).</>}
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

/** Enter what came back. Credit is worked out at the rate on the bill; the bill itself is not changed. */
function ReturnSheet({ open, inv, onClose, onSaved }: { open: boolean; inv: Invoice; onClose: () => void; onSaved: (inv: Invoice) => void }) {
  const lines = useMemo(() => inv.items.filter((it) => Number(it.quantity) > Number(it.returned_quantity)), [inv.items]);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(todayISO());
  const [key, setKey] = useState(newKey());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setQty({}); setReason(""); setDate(todayISO()); setKey(newKey()); setError(null); }
  }, [open]);

  const leftOf = (it: InvoiceItem) => Number(it.quantity) - Number(it.returned_quantity);
  const leftStr = (it: InvoiceItem) => qtyStr(String(Math.round(leftOf(it) * 1000) / 1000));
  const chosen = lines.filter((it) => Number(qty[it.id]) > 0);
  const tooMuch = lines.filter((it) => Number(qty[it.id]) > leftOf(it) + 1e-9);
  const credit = chosen.reduce((s, it) => s + lineAmountPaise(qty[it.id], it.rate), 0n);
  const net = toPaise(inv.subtotal) - toPaise(inv.returns_total) - credit;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const out = await api.post<Invoice>(`/api/invoices/${inv.id}/returns`, {
        idempotency_key: key, return_date: date, reason: reason.trim() || null,
        items: chosen.map((it) => ({ invoice_item_id: it.id, quantity: qty[it.id] })),
      });
      onSaved(out);
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }

  return (
    <Sheet open={open} onClose={() => !saving && onClose()} title="Return items">
      <p className="mb-3 text-[15px] text-stone-500">Enter how much came back. It is credited at the bill&apos;s rate.</p>
      <div className="space-y-2">
        {lines.map((it) => {
          const bad = Number(qty[it.id]) > leftOf(it) + 1e-9;
          return (
            <div key={it.id} className={cn("rounded-xl p-3 ring-1", bad ? "ring-red-300" : "ring-stone-200")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold">{it.name_en}</div>
                  <div className="tabular text-[13px] text-stone-500">
                    Billed {qtyStr(it.quantity)} {unitLabel(it.unit)} × {inr(it.rate)}
                    {Number(it.returned_quantity) > 0 && <> · returned {qtyStr(it.returned_quantity)}</>}
                  </div>
                </div>
                <button type="button" className="shrink-0 rounded-full bg-stone-100 px-3 py-1 text-[14px] font-semibold text-stone-700"
                  onClick={() => setQty({ ...qty, [it.id]: leftStr(it) })}>All {leftStr(it)}</button>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <Input aria-label={`Returned quantity of ${it.name_en}`} inputMode="decimal" placeholder="0" className="tabular h-12 w-32 text-right text-lg"
                  value={qty[it.id] ?? ""} onChange={(e) => setQty({ ...qty, [it.id]: e.target.value.replace(/[^\d.]/g, "") })} />
                <span className="text-stone-500">{unitLabel(it.unit)}</span>
                <span className="tabular ml-auto font-semibold text-red-700">{Number(qty[it.id]) > 0 ? `− ${inr(lineAmountPaise(qty[it.id], it.rate))}` : ""}</span>
              </div>
              {bad && <p className="mt-1 text-[13px] text-red-700">Only {leftStr(it)} {unitLabel(it.unit)} can be returned</p>}
            </div>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Field label="Date"><Input type="date" value={date} min={inv.invoice_date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Reason (optional)"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. extra" /></Field>
      </div>
      <div className="tabular mt-3 space-y-1 rounded-xl bg-stone-50 p-3">
        <Line l="Return value" v={`− ${inr(credit)}`} tone="red" />
        <Line l="Bill after return" v={inr(net)} strong />
      </div>
      <div className="mt-3"><ErrorBox message={error} /></div>
      <div className="mt-4 flex gap-2">
        <Button variant="outline" size="lg" className="flex-1" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button size="lg" className="flex-[2]" loading={saving} disabled={chosen.length === 0 || tooMuch.length > 0 || credit <= 0n} onClick={save}>Save return</Button>
      </div>
    </Sheet>
  );
}

function UndoReturnSheet({ ret, onClose, onDone }: { ret: ReturnRec | null; onClose: () => void; onDone: (inv: Invoice) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setReason(""); setError(null); }, [ret]);
  if (!ret) return null;
  async function go() {
    setBusy(true);
    setError(null);
    try { onDone(await api.post<Invoice>(`/api/returns/${ret!.id}/cancel`, { reason })); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} title="Undo this return?">
      <p className="mb-3 text-stone-700">The <b>{inr(ret.total)}</b> return of {fmtDate(ret.return_date)} will be undone and added back to the bill. It stays in the history.</p>
      <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. entered by mistake" autoFocus /></Field>
      <div className="mt-3"><ErrorBox message={error} /></div>
      <div className="mt-4 flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onClose}>Keep</Button>
        <Button variant="danger" className="flex-1" disabled={reason.trim().length < 2} loading={busy} onClick={go}>Undo return</Button>
      </div>
    </Sheet>
  );
}

function Line({ l, v, strong, bold, tone }: { l: string; v: string; strong?: boolean; bold?: boolean; tone?: "red" }) {
  return (
    <div className={cn("flex justify-between", strong && "text-lg font-bold", bold && "font-semibold")}>
      <span className="text-stone-600">{l}</span><span className={cn(tone === "red" && "text-red-700")}>{v}</span>
    </div>
  );
}
