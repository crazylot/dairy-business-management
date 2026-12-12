"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, CheckCircle2, ChevronDown, Plus, Trash2 } from "lucide-react";
import { api, newKey, type Customer, type Invoice, type Product, UNIT_SHORT, UNITS } from "@/lib/api";
import { customerName, inr, lineAmountPaise, paiseToString, qtyStr, toPaise, todayISO, unitLabel } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { ShareButtons } from "@/components/ShareButtons";
import { CustomerPicker, type PickedCustomer } from "@/components/CustomerPicker";
import { NameBlock, PageTitle } from "@/components/AppShell";
import { Badge, Button, Card, cn, ErrorBox, Input, Label, Select, Sheet, Spinner } from "@/components/ui";

type RateSource = "default" | "customer" | "edited";
type Line = { key: string; product_id: number | null; quantity: string; unit: string; rate: string; source: RateSource };
type RateRow = { product_id: number; default_rate: string; customer_rate: string | null };

const clean = (s: string) => {
  const t = s.replace(/[^\d.]/g, "");
  const i = t.indexOf(".");
  return i === -1 ? t : t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, "");
};
/** "250.00" -> "250", "250.50" -> "250.5" for easy editing */
const tidy = (s: string) => (s.includes(".") ? s.replace(/\.?0+$/, "") : s);
const blankLine = (): Line => ({ key: newKey(), product_id: null, quantity: "", unit: "kg", rate: "", source: "default" });
const MODES = [["cash", "Cash"], ["upi", "UPI"], ["bank", "Bank"], ["cheque", "Cheque"]] as const;

export default function NewBillPage() {
  const { data: products, error: prodError } = useApi<Product[]>("/api/products");

  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [prevBalance, setPrevBalance] = useState("0");
  const [custRates, setCustRates] = useState<Map<number, string>>(new Map());
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [payment, setPayment] = useState("");
  const [mode, setMode] = useState("cash");
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [remember, setRemember] = useState(false);
  const [idemKey, setIdemKey] = useState(newKey());

  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dupWarn, setDupWarn] = useState<string | null>(null);
  const [saved, setSaved] = useState<Invoice | null>(null);
  const [tried, setTried] = useState(false);

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);

  /** Rate priority: customer's special rate > product default rate. */
  const rateFor = useCallback((pid: number, rates: Map<number, string>) => {
    const r = rates.get(pid) ?? byId.get(pid)?.default_rate ?? "";
    return { rate: tidy(r), source: (rates.has(pid) ? "customer" : "default") as RateSource };
  }, [byId]);

  const chooseCustomer = useCallback(async (c: PickedCustomer | null) => {
    setCustomer(c);
    setError(null);
    if (!c) { setPrevBalance("0"); setCustRates(new Map()); return; }
    try {
      const [full, rates] = await Promise.all([
        api.get<Customer>(`/api/customers/${c.id}`),
        api.get<RateRow[]>(`/api/customers/${c.id}/rates`),
      ]);
      setCustomer({ id: full.id, name: full.name, name_hi: full.name_hi, phone: full.phone, balance: full.balance });
      setPrevBalance(full.balance);
      const map = new Map(rates.filter((r) => r.customer_rate !== null).map((r) => [r.product_id, r.customer_rate as string]));
      setCustRates(map);
      // re-price rows the user has not typed a rate into
      setLines((ls) => ls.map((l) => (l.product_id == null || l.source === "edited" ? l : { ...l, ...rateFor(l.product_id, map) })));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [rateFor]);

  // "New Bill" from a customer's page arrives as /bill/new?customer=ID
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("customer");
    if (id && products) chooseCustomer({ id: Number(id), name: "", phone: null });
  }, [products, chooseCustomer]);

  function update(key: string, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }
  function pickProduct(key: string, pid: string) {
    const p = byId.get(Number(pid));
    if (!p) return;
    update(key, { product_id: p.id, unit: p.unit, ...rateFor(p.id, custRates) });
    setTimeout(() => document.getElementById(`qty-${key}`)?.focus(), 0);
  }
  function addLine() {
    setLines((ls) => [...ls, blankLine()]);
  }
  function removeLine(key: string) {
    setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((l) => l.key !== key)));
  }

  // ---------------------------------------------------------------- totals (exact paise math)
  const isBlank = (l: Line) => l.product_id == null && !l.quantity;
  const filled = lines.filter((l) => !isBlank(l));
  const subtotal = filled.reduce((s, l) => s + lineAmountPaise(l.quantity, l.rate), 0n);
  const prev = toPaise(prevBalance);
  const payable = prev + subtotal;
  const pay = toPaise(payment);
  const remaining = payable - pay;
  const hasOverride = filled.some((l) => l.source === "edited");

  const problems: string[] = [];
  if (!customer) problems.push("Select a customer first");
  if (filled.length === 0) problems.push("Add at least one product");
  filled.forEach((l, i) => {
    if (l.product_id == null) problems.push(`Line ${i + 1}: choose a product`);
    else if (!(Number(l.quantity) > 0)) problems.push(`Line ${i + 1}: enter quantity`);
    else if (l.rate === "") problems.push(`Line ${i + 1}: enter rate`);
  });

  function openReview() {
    setTried(true);
    if (problems.length) return;
    setError(null);
    setReview(true);
  }

  async function save(force = false) {
    if (problems.length || !customer) return;
    setSaving(true);
    setError(null);
    try {
      if (!force) {
        const d = await api.post<{ duplicate: boolean; invoice_number: string | null }>("/api/billing/duplicate-check",
          { customer_id: customer.id, subtotal: paiseToString(subtotal) });
        if (d.duplicate) { setDupWarn(d.invoice_number); setSaving(false); return; }
      }
      const inv = await api.post<Invoice>("/api/invoices", {
        idempotency_key: idemKey, customer_id: customer.id, invoice_date: date, payment_amount: paiseToString(pay > 0n ? pay : 0n),
        payment_mode: mode, notes: notes.trim() || null, remember_rates: remember,
        items: filled.map((l) => {
          const p = byId.get(l.product_id!)!;
          return { product_id: p.id, name_en: p.name_en, name_hi: p.name_hi, quantity: l.quantity, unit: l.unit, rate: l.rate };
        }),
      });
      setSaved(inv);
      setReview(false);
      setDupWarn(null);
      window.scrollTo(0, 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setSaved(null); setCustomer(null); setPrevBalance("0"); setCustRates(new Map()); setLines([blankLine()]);
    setPayment(""); setMode("cash"); setNotes(""); setDate(todayISO()); setRemember(false); setTried(false);
    setError(null); setIdemKey(newKey());
    window.history.replaceState(null, "", "/bill/new");
  }

  // ================================================================ after saving
  if (saved) {
    const bal = Number(saved.balance_after);
    return (
      <div className="space-y-4">
        <Card className="text-center">
          <CheckCircle2 className="mx-auto h-16 w-16 text-brand-600" />
          <h1 className="mt-2 text-2xl font-bold">Bill saved!</h1>
          <p className="mt-1 text-stone-600">Bill no. <b>{saved.invoice_number}</b> · {customerName(saved.customer_name, saved.customer_name_hi)}</p>
          <div className="tabular mt-4 grid grid-cols-3 gap-2 text-center">
            <Stat label="Bill" value={inr(saved.subtotal)} />
            <Stat label="Jama" value={inr(saved.payment_received)} tone="green" />
            <Stat label={bal < 0 ? "Advance" : "Baaki"} value={inr(Math.abs(bal))} tone={bal > 0 ? "red" : "green"} />
          </div>
        </Card>
        <ShareButtons inv={saved} />
        <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" size="lg" onClick={reset}><Plus className="h-5 w-5" /> Next bill</Button>
          <Link href={`/customers/${saved.customer_id}`} className="inline-flex h-14 items-center justify-center gap-2 rounded-xl font-semibold text-brand-800 ring-1 ring-stone-200 hover:bg-brand-50">
            <BookOpen className="h-5 w-5" /> Customer khata
          </Link>
        </div>
      </div>
    );
  }

  // ================================================================ the form
  return (
    <div className="space-y-5">
      <PageTitle title="New Bill" />

      {/* ---------- Step 1: customer ---------- */}
      <Step n={1} title="Customer">
        <CustomerPicker value={customer} onChange={chooseCustomer} showRecent />
        {customer && customer.balance !== undefined && (
          <div className={cn("mt-2 flex items-center justify-between rounded-xl px-3 py-2 text-[16px]",
            prev > 0n ? "bg-red-50 text-red-800" : prev < 0n ? "bg-sky-50 text-sky-900" : "bg-stone-50 text-stone-600")}>
            <span>{prev > 0n ? "Old baaki" : prev < 0n ? "Advance" : "No old baaki"}</span>
            {prev !== 0n && <b className="tabular text-lg">{inr(prev < 0n ? -prev : prev)}</b>}
          </div>
        )}
      </Step>

      {/* ---------- Step 2: products ---------- */}
      <Step n={2} title="Products">
        <ErrorBox message={prodError} />
        {!products ? <Spinner /> : products.length === 0 ? (
          <p className="rounded-xl bg-amber-50 p-3 text-amber-900">No products yet. Add them in <Link href="/settings" className="font-semibold underline">Settings</Link> first.</p>
        ) : (
          <div className="space-y-3">
            {lines.map((l, i) => {
              const amt = lineAmountPaise(l.quantity, l.rate);
              const p = l.product_id != null ? byId.get(l.product_id) : undefined;
              const bad = tried && !isBlank(l) && (l.product_id == null || !(Number(l.quantity) > 0) || l.rate === "");
              return (
                <div key={l.key} className={cn("rounded-2xl border-2 bg-white p-3", bad ? "border-red-300" : "border-stone-200")}>
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 font-bold text-brand-800">{i + 1}</span>
                    <Select aria-label={`Product ${i + 1}`} value={l.product_id ?? ""} onChange={(e) => pickProduct(l.key, e.target.value)}
                      className={cn("h-12 flex-1 text-[17px] font-semibold", l.product_id == null && "text-stone-400")}>
                      <option value="" disabled>— Choose product —</option>
                      {products.map((x) => <option key={x.id} value={x.id} className="text-stone-900">{x.name_en}</option>)}
                    </Select>
                    <Button variant="ghost" size="icon" aria-label={`Remove line ${i + 1}`} onClick={() => removeLine(l.key)}>
                      <Trash2 className="h-5 w-5 text-red-600" />
                    </Button>
                  </div>
                  <div className="mt-3 grid grid-cols-[1fr_6.5rem_1fr] gap-2">
                    <div>
                      <Label htmlFor={`qty-${l.key}`}>Qty</Label>
                      <Input id={`qty-${l.key}`} inputMode="decimal" value={l.quantity} placeholder="0"
                        onChange={(e) => update(l.key, { quantity: clean(e.target.value) })} className="text-right text-lg font-semibold" />
                    </div>
                    <div>
                      <Label htmlFor={`unit-${l.key}`}>Unit</Label>
                      <Select id={`unit-${l.key}`} value={l.unit} onChange={(e) => update(l.key, { unit: e.target.value })} className="px-1.5 text-[15px]">
                        {UNITS.map((u) => <option key={u} value={u}>{UNIT_SHORT[u] ?? u}</option>)}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor={`rate-${l.key}`}>Rate ₹</Label>
                      <Input id={`rate-${l.key}`} inputMode="decimal" value={l.rate} placeholder="0"
                        onChange={(e) => update(l.key, { rate: clean(e.target.value), source: "edited" })} className="text-right text-lg font-semibold" />
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[14px] text-stone-500">
                      {p && l.source === "customer" && <Badge tone="green">Customer rate</Badge>}
                      {p && l.source === "default" && <Badge>Default rate</Badge>}
                      {p && l.source === "edited" && <Badge tone="amber">Rate changed</Badge>}
                      {p && l.quantity && l.rate && <span className="tabular ml-2">{qtyStr(l.quantity)} {unitLabel(l.unit)} × {inr(l.rate)}</span>}
                    </span>
                    <span className="text-right">
                      <span className="block text-[12px] text-stone-500">Amount</span>
                      <span className="tabular text-xl font-bold">{inr(amt)}</span>
                    </span>
                  </div>
                </div>
              );
            })}
            <Button variant="outline" size="lg" className="w-full border-dashed" onClick={addLine}>
              <Plus className="h-6 w-6" /> Add product
            </Button>
            {hasOverride && customer && (
              <label className="flex items-start gap-3 rounded-xl bg-stone-50 p-3 text-[15px]">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-0.5 h-5 w-5 accent-brand-700" />
                <span>Remember changed rates for this customer<br />
                  <span className="text-[13px] text-stone-500">Leave unticked to change the rate for this bill only.</span></span>
              </label>
            )}
          </div>
        )}
      </Step>

      {/* ---------- Step 3: summary ---------- */}
      <Step n={3} title="Summary">
        <div className="tabular space-y-2 text-[17px]">
          <Row label="Items total" value={inr(subtotal)} />
          <Row label={prev < 0n ? "Advance" : "Previous baaki"} value={prev < 0n ? `− ${inr(-prev)}` : inr(prev)} />
          <div className="flex items-center justify-between border-t-2 border-stone-200 pt-2 text-xl font-bold">
            <span>Total payable</span><span>{inr(payable < 0n ? 0n : payable)}</span>
          </div>
        </div>
      </Step>

      {/* ---------- Step 4: payment ---------- */}
      <Step n={4} title="Jama received today">
        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-bold text-stone-400">₹</span>
          <Input aria-label="Jama received" inputMode="decimal" value={payment} placeholder="0"
            onChange={(e) => setPayment(clean(e.target.value))} className="h-16 pl-10 text-right text-3xl font-bold" />
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {payable > 0n && (
            <button type="button" onClick={() => setPayment(paiseToString(payable).replace(/\.00$/, ""))}
              className="rounded-full bg-brand-50 px-3 py-1.5 text-[15px] font-semibold text-brand-800 ring-1 ring-brand-200">
              Full {inr(payable)}
            </button>
          )}
          <button type="button" onClick={() => setPayment("")} className="rounded-full bg-stone-50 px-3 py-1.5 text-[15px] font-semibold text-stone-600 ring-1 ring-stone-200">
            Nothing (₹0)
          </button>
        </div>
        {pay > 0n && (
          <div className="mt-3 grid grid-cols-4 gap-2" role="radiogroup" aria-label="Mode">
            {MODES.map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)}
                className={cn("rounded-xl py-2 text-center leading-tight ring-1", mode === k ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-stone-700 ring-stone-200")}>
                <span className="block font-semibold">{label}</span>
              </button>
            ))}
          </div>
        )}
        <div className={cn("mt-3 flex items-center justify-between rounded-xl p-3 text-xl font-bold",
          remaining > 0n ? "bg-red-50 text-red-800" : "bg-brand-50 text-brand-800")}>
          <span className="text-[17px]">{remaining < 0n ? "Advance" : "Remaining baaki"}</span>
          <span className="tabular">{inr(remaining < 0n ? -remaining : remaining)}</span>
        </div>

        <button type="button" onClick={() => setMoreOpen((v) => !v)} className="mt-3 flex items-center gap-1 text-[15px] font-semibold text-stone-600">
          <ChevronDown className={cn("h-4 w-4 transition", moreOpen && "rotate-180")} /> Date & note
        </button>
        {moreOpen && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div><Label htmlFor="bill-date">Date</Label><Input id="bill-date" type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></div>
            <div><Label htmlFor="bill-note">Note</Label><Input id="bill-note" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
        )}
      </Step>

      {/* ---------- Step 5: review & save (sticky on phones) ---------- */}
      <div className="sticky bottom-[5.5rem] z-20 md:bottom-4">
        <div className="rounded-2xl bg-white/95 p-1.5 shadow-lg ring-1 ring-stone-200 backdrop-blur">
          {tried && problems.length > 0 && <p className="mb-2 px-2 text-center text-[15px] font-semibold text-red-700">{problems[0]}</p>}
          <Button size="lg" className="h-14 w-full text-xl" onClick={openReview}>
            <CheckCircle2 className="h-7 w-7" /> Generate Bill
          </Button>
        </div>
      </div>

      {/* Final check before saving */}
      <Sheet open={review} onClose={() => !saving && setReview(false)} title="Check the bill">
        {customer && (
          <div className="space-y-3">
            <div className="rounded-xl bg-stone-50 p-3">
              <div className="text-[13px] text-stone-500">Customer</div>
              <NameBlock name={customer.name} name_hi={customer.name_hi} />
            </div>
            <div className="divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200">
              {filled.map((l) => {
                const p = byId.get(l.product_id!)!;
                return (
                  <div key={l.key} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div>
                      <div className="font-semibold">{p.name_en}</div>
                      <div className="tabular text-[14px] text-stone-500">{qtyStr(l.quantity)} {unitLabel(l.unit)} × {inr(l.rate)}</div>
                    </div>
                    <div className="tabular font-bold">{inr(lineAmountPaise(l.quantity, l.rate))}</div>
                  </div>
                );
              })}
            </div>
            <div className="tabular space-y-1.5 rounded-xl bg-brand-50 p-3 text-[17px]">
              <Row label="Items total" value={inr(subtotal)} />
              <Row label={prev < 0n ? "Advance" : "Previous baaki"} value={prev < 0n ? `− ${inr(-prev)}` : inr(prev)} />
              <Row label="Total payable" value={inr(payable < 0n ? 0n : payable)} bold />
              <Row label={`Jama${pay > 0n ? ` (${MODES.find((m) => m[0] === mode)?.[1]})` : ""}`} value={`− ${inr(pay)}`} />
              <div className="flex justify-between border-t border-brand-200 pt-2 text-xl font-bold">
                <span>{remaining < 0n ? "Advance" : "Baaki"}</span>
                <span className={remaining > 0n ? "text-red-700" : "text-brand-700"}>{inr(remaining < 0n ? -remaining : remaining)}</span>
              </div>
            </div>
            {date !== todayISO() && <p className="text-[15px] text-amber-800">Date: <b>{date}</b></p>}
            {dupWarn && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
                A bill for the same customer and amount ({dupWarn}) was made a few minutes ago. Make it again?
                <div className="mt-1 text-[13px]">A bill with the same total was saved a few minutes ago.</div>
              </div>
            )}
            <ErrorBox message={error} />
            <div className="flex gap-2 pt-1">
              <Button variant="outline" size="lg" className="flex-1" onClick={() => { setReview(false); setDupWarn(null); }} disabled={saving}>← Edit</Button>
              <Button size="lg" className="flex-[2] text-lg" loading={saving} onClick={() => save(!!dupWarn)}>
                <CheckCircle2 className="h-6 w-6" /> {dupWarn ? "Yes, make it again" : "Generate Bill"}
              </Button>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-3">
      <h2 className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-700 text-lg font-bold text-white">{n}</span>
        <span className="text-xl font-bold">{title}</span>
      </h2>
      {children}
    </Card>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return <div className={cn("flex justify-between gap-2", bold && "font-bold")}><span className="text-stone-600">{label}</span><span>{value}</span></div>;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "green" | "red" }) {
  return (
    <div className="rounded-xl bg-stone-50 py-2">
      <div className="text-[13px] text-stone-500">{label}</div>
      <div className={cn("text-lg font-bold", tone === "green" && "text-brand-700", tone === "red" && "text-red-700")}>{value}</div>
    </div>
  );
}
