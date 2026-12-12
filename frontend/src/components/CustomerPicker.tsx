"use client";
import { useEffect, useState } from "react";
import { Search, UserPlus, X } from "lucide-react";
import { api, type Customer } from "@/lib/api";
import { useDebounced } from "@/lib/hooks";
import { inr } from "@/lib/format";
import { NameBlock } from "@/components/AppShell";
import { Button, Card, cn, ErrorBox, Field, Input, Sheet } from "@/components/ui";

export type PickedCustomer = { id: number; name: string; name_hi?: string | null; phone: string | null; balance?: string };

function BalanceTag({ balance }: { balance?: string }) {
  if (balance === undefined) return null;
  const b = Number(balance);
  return (
    <span className={cn("tabular shrink-0 rounded-full px-2.5 py-0.5 text-[14px] font-semibold",
      b > 0 ? "bg-red-50 text-red-700" : b < 0 ? "bg-sky-50 text-sky-800" : "bg-stone-100 text-stone-500")}>
      {b > 0 ? `Baaki ${inr(b)}` : b < 0 ? `Advance ${inr(-b)}` : "Clear"}
    </span>
  );
}

export function CustomerPicker({ value, onChange, autoFocus, suggestions = [], initialQuery = "", showRecent = false }: {
  value: PickedCustomer | null;
  onChange: (c: PickedCustomer | null) => void;
  autoFocus?: boolean;
  suggestions?: PickedCustomer[];
  initialQuery?: string;
  /** With an empty search box, list customers so the owner can just tap one. */
  showRecent?: boolean;
}) {
  const [q, setQ] = useState(initialQuery);
  const dq = useDebounced(q, 200);
  const [results, setResults] = useState<Customer[]>([]);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (value || (!dq.trim() && !showRecent)) { setResults([]); return; }
    let alive = true;
    const qs = dq.trim() ? `?q=${encodeURIComponent(dq.trim())}` : "";
    api.get<Customer[]>(`/api/customers${qs}`).then((r) => alive && setResults(r.slice(0, dq.trim() ? 8 : 6))).catch(() => {});
    return () => { alive = false; };
  }, [dq, value, showRecent]);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border-2 border-brand-300 bg-brand-50 px-3 py-2.5">
        <div className="min-w-0">
          <NameBlock name={value.name} name_hi={value.name_hi} className="text-brand-900" />
          {value.phone && <div className="text-sm text-stone-500">📞 {value.phone}</div>}
        </div>
        <Button variant="ghost" size="sm" onClick={() => { onChange(null); setQ(""); }}><X className="h-4 w-4" /> Change</Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <span className="self-center text-sm text-stone-500">Did you mean?</span>
          {suggestions.map((s) => (
            <button key={s.id} type="button" onClick={() => onChange(s)}
              className="rounded-full border-2 border-brand-200 bg-white px-3 py-1.5 font-semibold text-brand-800 active:bg-brand-50">{s.name}</button>
          ))}
        </div>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400" />
        <Input className="h-14 pl-10 text-lg" placeholder="Search name or phone" value={q} autoFocus={autoFocus}
          onChange={(e) => setQ(e.target.value)} />
      </div>
      {results.length > 0 && (
        <Card className="divide-y divide-stone-100 p-0">
          {results.map((c) => (
            <button key={c.id} type="button" onClick={() => onChange(c)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left active:bg-stone-50">
              <span className="min-w-0">
                <NameBlock name={c.name} name_hi={c.name_hi} />
                {c.phone && <span className="text-sm text-stone-500">📞 {c.phone}</span>}
              </span>
              <BalanceTag balance={c.balance} />
            </button>
          ))}
        </Card>
      )}
      {dq.trim() && results.length === 0 && <p className="px-1 text-[15px] text-stone-500">No customer named “{dq.trim()}”.</p>}
      <Button type="button" variant="soft" className="w-full" onClick={() => setAdding(true)}>
        <UserPlus className="h-5 w-5" /> Add new customer
      </Button>
      <CustomerForm open={adding} onClose={() => setAdding(false)} initialName={q.trim()}
        onSaved={(c) => { setAdding(false); onChange(c); }} />
    </div>
  );
}

export function CustomerForm({ open, onClose, onSaved, initialName = "", customer }: {
  open: boolean; onClose: () => void; onSaved: (c: Customer) => void; initialName?: string; customer?: Customer | null;
}) {
  const [name, setName] = useState("");
  const [nameHi, setNameHi] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [opening, setOpening] = useState("");
  const [notes, setNotes] = useState("");
  const [active, setActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    // a Devanagari search term is most likely the Hindi name
    const deva = /[ऀ-ॿ]/.test(initialName);
    setName(customer?.name ?? (deva ? "" : initialName));
    setNameHi(customer?.name_hi ?? (deva ? initialName : ""));
    setPhone(customer?.phone ?? "");
    setAddress(customer?.address ?? "");
    setOpening("");
    setNotes(customer?.notes ?? "");
    setActive(customer?.is_active ?? true);
    setError(null);
  }, [open, customer, initialName]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body = { name, name_hi: nameHi.trim() || null, phone: phone || null, address: address || null, is_active: active, notes: notes.trim() || null };
      const c = customer
        ? await api.put<Customer>(`/api/customers/${customer.id}`, body)
        : await api.post<Customer>("/api/customers", { ...body, opening_balance: opening || "0" });
      onSaved(c);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={customer ? "Edit customer" : "New customer"}>
      <form onSubmit={save} className="space-y-3">
        <Field label="Customer Name (English) *"><Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Rahul Sharma" /></Field>
        <Field label="Name in Hindi (optional)" hint="Printed on the bill next to the English name">
          <Input lang="hi" value={nameHi} onChange={(e) => setNameHi(e.target.value)} placeholder="राहुल शर्मा" />
        </Field>
        <Field label="Phone (WhatsApp)"><Input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98xxxxxxxx" /></Field>
        <Field label="Address"><Input value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label="Note" hint="e.g. pays every Sunday">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {customer && (
          <label className="flex items-start gap-3 rounded-xl bg-stone-50 p-3">
            <input type="checkbox" className="mt-1 h-5 w-5 accent-brand-700" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span><b>Active</b><br /><span className="text-[14px] text-stone-500">Inactive customers are hidden from search and new bills. Their khata and old bills are kept.</span></span>
          </label>
        )}
        {!customer && (
          <Field label="Old baaki (optional)" hint="Money the customer already owes. Leave empty if none.">
            <Input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value.replace(/[^\d.-]/g, ""))} placeholder="0" />
          </Field>
        )}
        <ErrorBox message={error} />
        <div className="flex gap-2 pt-1">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose}>Cancel</Button>
          <Button type="submit" className="flex-1" loading={saving}>Save</Button>
        </div>
      </form>
    </Sheet>
  );
}
