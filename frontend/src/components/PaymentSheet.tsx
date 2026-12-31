"use client";
import { useEffect, useState } from "react";
import { api, newKey, type Payment } from "@/lib/api";
import { inr, todayISO } from "@/lib/format";
import { Button, ErrorBox, Field, Input, Select, Sheet } from "@/components/ui";

export function PaymentForm({ customer, onSaved, onCancel, invoiceId, suggested }: {
  customer: { id: number; name: string; balance?: string };
  /** Set when the Jama is taken against one bill (it is then counted on that bill). */
  invoiceId?: number;
  /** Amount offered as a one-tap button, e.g. what is left on the bill. */
  suggested?: { label: string; amount: string };
  onSaved: (p: Payment) => void;
  onCancel?: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayISO());
  const [mode, setMode] = useState("cash");
  const [note, setNote] = useState("");
  const [key, setKey] = useState(newKey()); // one key per form => double taps can't double-record
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setAmount(""); setNote(""); setKey(newKey()); setError(null); }, [customer.id]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const p = await api.post<Payment>("/api/payments", { idempotency_key: key, customer_id: customer.id, invoice_id: invoiceId ?? null, amount, payment_date: date, mode, note: note || null });
      setKey(newKey());
      setAmount("");
      setNote("");
      onSaved(p);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const bal = Number(customer.balance ?? 0);
  return (
    <form onSubmit={save} className="space-y-3">
      {customer.balance !== undefined && (
        <p className="text-[17px] text-stone-600">{bal >= 0 ? "Current baaki" : "Advance"}: <b className={bal > 0 ? "text-red-700" : "text-brand-700"}>{inr(Math.abs(bal))}</b></p>
      )}
      <Field label="Amount received ₹">
        <Input inputMode="decimal" className="h-16 text-right text-3xl font-bold" value={amount} autoFocus placeholder="0"
          onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} required />
      </Field>
      {suggested && Number(suggested.amount) > 0 && (
        <button type="button" className="mr-2 rounded-full bg-brand-50 px-3 py-1.5 text-[15px] font-semibold text-brand-800 ring-1 ring-brand-200" onClick={() => setAmount(suggested.amount)}>{suggested.label} {inr(suggested.amount)}</button>
      )}
      {bal > 0 && !(suggested && Number(suggested.amount) === bal) && (
        <button type="button" className="rounded-full bg-brand-50 px-3 py-1.5 text-[15px] font-semibold text-brand-800 ring-1 ring-brand-200" onClick={() => setAmount(String(bal))}>Full baaki {inr(bal)}</button>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Mode">
          <Select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="cheque">Cheque</option>
          </Select>
        </Field>
        <Field label="Date"><Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorBox message={error} />
      <div className="flex gap-2">
        {onCancel && <Button type="button" variant="outline" size="lg" className="flex-1" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" size="lg" className="flex-[2] text-lg" loading={saving} disabled={!(Number(amount) > 0)}>Save Jama</Button>
      </div>
    </form>
  );
}

export function PaymentSheet({ open, onClose, customer, onSaved, invoiceId, suggested, title }: {
  open: boolean; onClose: () => void; customer: { id: number; name: string; balance?: string }; onSaved: (p: Payment) => void;
  invoiceId?: number; suggested?: { label: string; amount: string }; title?: string;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title ?? `Jama — ${customer.name}`}>
      <PaymentForm customer={customer} onSaved={onSaved} onCancel={onClose} invoiceId={invoiceId} suggested={suggested} />
    </Sheet>
  );
}
