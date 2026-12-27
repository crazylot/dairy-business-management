"""Goods returned against a bill (credit notes).

The bill is never edited. A return is its own record linked to the bill, and posts a CREDIT
"return" entry to the customer's khata at the rate printed on the bill. Cancelling a return keeps
the record (status=cancelled) and posts a DEBIT "return_reversal" entry.
"""
from __future__ import annotations

import datetime as dt
from collections import defaultdict
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..audit import audit
from ..models import Invoice, InvoiceItem, InvoiceReturn, InvoiceReturnItem, Payment
from ..money import ZERO, format_qty, line_amount, money, qty, today
from . import ledger


class ReturnError(ValueError):
    pass


def returned_by_item(inv: Invoice) -> dict[int, tuple[Decimal, Decimal]]:
    """invoice_item_id -> (quantity, amount) already returned, counting active returns only."""
    out: dict[int, list[Decimal]] = defaultdict(lambda: [Decimal("0"), ZERO])
    for r in inv.returns:
        if r.status != "active":
            continue
        for ri in r.items:
            out[ri.invoice_item_id][0] += qty(ri.quantity)
            out[ri.invoice_item_id][1] += money(ri.amount)
    return {k: (qty(q), money(a)) for k, (q, a) in out.items()}


def active_returns_total(inv: Invoice) -> Decimal:
    return money(sum((money(r.total) for r in inv.returns if r.status == "active"), ZERO))


def create_return(db: Session, invoice_id: int, *, items: list[tuple[int, Decimal]], return_date: dt.date | None,
                  reason: str | None, idempotency_key: str, user_id: int | None = None) -> tuple[InvoiceReturn, bool]:
    """items: [(invoice_item_id, quantity)]. Returns (return, created)."""
    existing = db.execute(select(InvoiceReturn).where(InvoiceReturn.idempotency_key == idempotency_key)
                          ).scalar_one_or_none()
    if existing:
        return existing, False
    try:
        inv = load_invoice_with_returns(db, invoice_id)
        if inv is None:
            raise ReturnError("Bill not found")
        ledger.lock_customer(db, inv.customer_id)
        db.refresh(inv)  # re-read returns after taking the lock so two returns cannot overspend one line
        if inv.status != "final":
            raise ReturnError("This bill is cancelled; items cannot be returned on it")
        rdate = return_date or today()
        if rdate < inv.invoice_date:
            raise ReturnError("Return date cannot be before the bill date")
        if rdate > today():
            raise ReturnError("Return date cannot be in the future")

        lines = {it.id: it for it in inv.items}
        wanted: dict[int, Decimal] = defaultdict(lambda: Decimal("0"))
        for item_id, q in items:
            if item_id not in lines:
                raise ReturnError("An item is not on this bill")
            q = qty(q)
            if q <= 0:
                raise ReturnError("Quantity must be more than zero")
            wanted[item_id] += q
        if not wanted:
            raise ReturnError("Choose at least one item to return")

        already = returned_by_item(inv)
        ret_items, total = [], ZERO
        for n, (item_id, q) in enumerate(sorted(wanted.items(), key=lambda kv: lines[kv[0]].line_no), start=1):
            it: InvoiceItem = lines[item_id]
            done_q, done_amt = already.get(item_id, (Decimal("0"), ZERO))
            left = qty(it.quantity) - done_q
            if q > left:
                raise ReturnError(f"{it.name_en}: only {format_qty(left)} {it.unit} can be returned "
                                  f"(billed {format_qty(it.quantity)}, already returned {format_qty(done_q)})")
            # Returning everything that is left credits exactly what remains of the line, so paise never drift.
            amt = money(money(it.amount) - done_amt) if q == left else line_amount(q, it.rate)
            ret_items.append(InvoiceReturnItem(invoice_item_id=it.id, line_no=n, name_en=it.name_en,
                                               name_hi=it.name_hi, quantity=q, unit=it.unit, rate=money(it.rate),
                                               amount=amt))
            total += amt
        total = money(total)
        if total <= 0:
            raise ReturnError("The returned items have no value (rate is zero)")

        r = InvoiceReturn(invoice_id=inv.id, customer_id=inv.customer_id, return_date=rdate, total=total,
                          reason=reason, status="active", idempotency_key=idempotency_key, created_by_id=user_id,
                          items=ret_items)
        db.add(r)
        db.flush()
        summary = ", ".join(f"{i.name_en} {format_qty(i.quantity)}{i.unit}" for i in ret_items)
        ledger.post_entry(db, customer_id=inv.customer_id, entry_date=rdate, entry_type="return", credit=total,
                          invoice_id=inv.id, return_id=r.id,
                          description=f"Return on bill {inv.invoice_number}: {summary}"[:500], user_id=user_id)
        audit(db, user_id, "create", "return", r.id, invoice_id=inv.id, number=inv.invoice_number, total=total,
              items=[{"invoice_item_id": i.invoice_item_id, "quantity": i.quantity, "amount": i.amount}
                     for i in ret_items], reason=reason)
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(r)
    return r, True


def cancel_return(db: Session, return_id: int, reason: str, user_id: int | None = None) -> InvoiceReturn:
    r = db.get(InvoiceReturn, return_id)
    if r is None:
        raise ReturnError("Return not found")
    if r.status != "active":
        raise ReturnError("This return is already cancelled")
    try:
        ledger.lock_customer(db, r.customer_id)
        if r.invoice.status != "final":
            raise ReturnError("The bill is cancelled, so its returns cannot be changed")
        r.status = "cancelled"
        r.cancelled_at = dt.datetime.now(dt.timezone.utc)
        r.cancel_reason = reason
        ledger.post_entry(db, customer_id=r.customer_id, entry_date=today(), entry_type="return_reversal",
                          debit=r.total, invoice_id=r.invoice_id, return_id=r.id,
                          description=f"Return on bill {r.invoice.invoice_number} cancelled: {reason}"[:500],
                          user_id=user_id)
        audit(db, user_id, "cancel", "return", r.id, invoice_id=r.invoice_id, total=r.total, reason=reason)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return r


def load_invoice_with_returns(db: Session, invoice_id: int) -> Invoice | None:
    return db.execute(select(Invoice).options(
        selectinload(Invoice.items), selectinload(Invoice.customer),
        selectinload(Invoice.returns).selectinload(InvoiceReturn.items),
    ).where(Invoice.id == invoice_id)).scalar_one_or_none()


def later_jama(db: Session, inv: Invoice) -> Decimal:
    """Active Jama taken against this bill after it was made (the Jama typed on the bill itself is excluded)."""
    q = select(func.coalesce(func.sum(Payment.amount), 0)).where(Payment.invoice_id == inv.id,
                                                                 Payment.status == "active")
    if inv.idempotency_key:
        q = q.where((Payment.idempotency_key.is_(None)) |
                    (Payment.idempotency_key != f"inv-{inv.idempotency_key}"[:64]))
    return money(db.execute(q).scalar_one())


def bill_figures(db: Session, inv: Invoice) -> dict:
    """What the final bill shows: ordered - returned = net; previous baaki + net - all Jama = balance.

    With no returns and no later Jama these equal the snapshot printed when the bill was made.
    """
    returns_total = active_returns_total(inv)
    net = money(money(inv.subtotal) - returns_total)
    later = later_jama(db, inv)
    jama = money(money(inv.payment_received) + later)
    return {
        "returns_total": returns_total, "net_total": net, "later_jama": later, "total_jama": jama,
        "final_balance": money(money(inv.previous_balance) + net - jama),
    }


def returns_between(db: Session, date_from: dt.date, date_to: dt.date):
    """Active returns on bills that are still final, by return date: [(date, total, customer_id)]."""
    return db.execute(select(InvoiceReturn.return_date, InvoiceReturn.total, InvoiceReturn.customer_id)
                      .join(Invoice, Invoice.id == InvoiceReturn.invoice_id)
                      .where(InvoiceReturn.status == "active", Invoice.status == "final",
                             InvoiceReturn.return_date.between(date_from, date_to))).all()
