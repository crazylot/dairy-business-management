"""Pydantic request/response schemas. Decimals are serialized as strings to keep exact precision."""
from __future__ import annotations

import datetime as dt
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

UNITS = ("kg", "g", "litre", "ml", "piece", "packet", "dozen")
PaymentMode = Literal["cash", "upi", "bank", "cheque", "other"]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


def _strip(v):
    return v.strip() if isinstance(v, str) else v


# ---------- auth ----------
class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class UserOut(ORM):
    id: int
    username: str
    full_name: str
    role: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=6, max_length=128)


class UserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[A-Za-z0-9_.@-]+$")
    full_name: str = Field(default="", max_length=120)
    password: str = Field(min_length=6, max_length=128)
    role: Literal["owner", "staff"] = "staff"


# ---------- settings ----------
class BusinessSettingsIn(BaseModel):
    business_name: str = Field(min_length=1, max_length=200)
    business_name_hi: str | None = Field(default=None, max_length=200)
    address: str | None = None
    phone: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=120)
    invoice_prefix: str = Field(default="INV", min_length=1, max_length=20, pattern=r"^[A-Za-z0-9-]+$")
    invoice_footer: str | None = None


class BusinessSettingsOut(ORM):
    business_name: str
    business_name_hi: str | None
    address: str | None
    phone: str | None
    email: str | None
    invoice_prefix: str
    invoice_footer: str | None
    has_logo: bool = False


# ---------- products ----------
class ProductIn(BaseModel):
    name_en: str = Field(min_length=1, max_length=100)
    name_hi: str | None = Field(default=None, max_length=100)
    aliases: list[str] = Field(default_factory=list)
    unit: Literal[UNITS] = "kg"  # type: ignore[valid-type]
    default_rate: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    is_active: bool = True
    sort_order: int = 100

    _s = field_validator("name_en", "name_hi", mode="before")(_strip)

    @field_validator("aliases")
    @classmethod
    def _clean_aliases(cls, v: list[str]) -> list[str]:
        seen, out = set(), []
        for a in v:
            a = a.strip().lower()
            if a and a not in seen:
                seen.add(a)
                out.append(a)
        return out


class ProductOut(ORM):
    id: int
    name_en: str
    name_hi: str | None
    aliases: list[str]
    unit: str
    default_rate: Decimal
    is_active: bool
    sort_order: int


# ---------- customers ----------
class CustomerIn(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    name_hi: str | None = Field(default=None, max_length=150)
    phone: str | None = Field(default=None, max_length=20)
    address: str | None = None
    notes: str | None = None
    is_active: bool = True

    _s = field_validator("name", "name_hi", "phone", mode="before")(_strip)

    @field_validator("name_hi")
    @classmethod
    def _empty_hi(cls, v):
        return v or None

    @field_validator("phone")
    @classmethod
    def _phone(cls, v):
        if not v:
            return None
        digits = "".join(ch for ch in v if ch.isdigit() or ch == "+")
        if len(digits.lstrip("+")) < 10:
            raise ValueError("Phone number should have at least 10 digits")
        return digits


class CustomerCreate(CustomerIn):
    opening_balance: Decimal = Field(default=Decimal("0"), max_digits=12, decimal_places=2,
                                     description="Old udhaar (positive) or advance (negative)")


class CustomerOut(ORM):
    id: int
    name: str
    name_hi: str | None = None
    phone: str | None
    address: str | None
    notes: str | None
    is_active: bool
    total_purchases: Decimal = Decimal("0")
    total_payments: Decimal = Decimal("0")
    balance: Decimal = Decimal("0")
    last_activity: dt.date | None = None


class CustomerRateIn(BaseModel):
    product_id: int
    rate: Decimal = Field(ge=0, max_digits=12, decimal_places=2)


class CustomerRateOut(BaseModel):
    product_id: int
    product_name: str
    product_name_hi: str | None
    unit: str
    default_rate: Decimal
    customer_rate: Decimal | None


# ---------- billing / parsing ----------
class ParseIn(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    customer_id: int | None = None  # if the user already picked the customer


class ParsedItemOut(BaseModel):
    product_id: int | None
    name_en: str
    name_hi: str | None
    quantity: Decimal | None
    unit: str
    rate: Decimal | None
    rate_source: str  # typed | customer | default | missing
    amount: Decimal | None
    raw: str
    warnings: list[str] = []


class CustomerMatch(BaseModel):
    id: int
    name: str
    phone: str | None
    score: float


class ParseOut(BaseModel):
    customer_text: str | None
    customer: CustomerMatch | None
    customer_suggestions: list[CustomerMatch]
    items: list[ParsedItemOut]
    payment_amount: Decimal
    subtotal: Decimal
    previous_balance: Decimal
    total_payable: Decimal
    balance_after: Decimal
    unparsed: list[str]
    warnings: list[str]


class InvoiceItemIn(BaseModel):
    product_id: int | None = None
    name_en: str = Field(min_length=1, max_length=100)
    name_hi: str | None = Field(default=None, max_length=100)
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    unit: Literal[UNITS] = "kg"  # type: ignore[valid-type]
    rate: Decimal = Field(ge=0, max_digits=12, decimal_places=2)


class InvoiceCreate(BaseModel):
    idempotency_key: str = Field(min_length=8, max_length=64)
    customer_id: int
    invoice_date: dt.date | None = None
    items: list[InvoiceItemIn] = Field(min_length=1, max_length=100)
    payment_amount: Decimal = Field(default=Decimal("0"), ge=0, max_digits=12, decimal_places=2)
    payment_mode: PaymentMode = "cash"
    notes: str | None = None
    raw_input: str | None = Field(default=None, max_length=5000)
    # Off by default: a rate typed on one bill must not silently change the customer's permanent rate.
    remember_rates: bool = False


class InvoiceItemOut(ORM):
    id: int
    line_no: int
    product_id: int | None
    name_en: str
    name_hi: str | None
    quantity: Decimal
    unit: str
    rate: Decimal
    amount: Decimal
    returned_quantity: Decimal = Decimal("0")  # sum over active returns; what is left can still be returned


class ReturnItemIn(BaseModel):
    invoice_item_id: int
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)


class ReturnCreate(BaseModel):
    idempotency_key: str = Field(min_length=8, max_length=64)
    return_date: dt.date | None = None
    reason: str | None = Field(default=None, max_length=500)
    items: list[ReturnItemIn] = Field(min_length=1, max_length=100)

    _strip_reason = field_validator("reason", mode="before")(lambda v: (v.strip() or None) if isinstance(v, str) else v)


class ReturnItemOut(ORM):
    invoice_item_id: int
    line_no: int
    name_en: str
    name_hi: str | None
    quantity: Decimal
    unit: str
    rate: Decimal
    amount: Decimal


class ReturnOut(ORM):
    id: int
    return_date: dt.date
    total: Decimal
    reason: str | None
    status: str
    cancel_reason: str | None
    created_at: dt.datetime
    items: list[ReturnItemOut]


class InvoiceOut(ORM):
    id: int
    invoice_number: str
    customer_id: int
    customer_name: str
    customer_name_hi: str | None = None
    customer_phone: str | None
    invoice_date: dt.date
    status: str
    subtotal: Decimal
    previous_balance: Decimal
    payment_received: Decimal
    balance_after: Decimal
    notes: str | None
    cancel_reason: str | None
    created_at: dt.datetime
    items: list[InvoiceItemOut]
    current_balance: Decimal | None = None
    whatsapp_message: str | None = None
    whatsapp_message_short: str | None = None  # sent with the bill photo
    # Returns and later Jama against this bill. With none of them, net_total == subtotal,
    # total_jama == payment_received and final_balance == balance_after.
    returns: list[ReturnOut] = []
    returns_total: Decimal = Decimal("0")
    net_total: Decimal | None = None
    later_jama: Decimal = Decimal("0")
    total_jama: Decimal | None = None
    final_balance: Decimal | None = None


class InvoiceSummary(BaseModel):
    id: int
    invoice_number: str
    customer_id: int
    customer_name: str
    customer_name_hi: str | None = None
    invoice_date: dt.date
    status: str
    subtotal: Decimal
    payment_received: Decimal
    items_summary: str
    returns_total: Decimal = Decimal("0")


class CancelIn(BaseModel):
    reason: str = Field(min_length=2, max_length=500)


class DuplicateCheckIn(BaseModel):
    customer_id: int
    subtotal: Decimal


# ---------- payments ----------
class PaymentCreate(BaseModel):
    idempotency_key: str = Field(min_length=8, max_length=64)
    customer_id: int
    invoice_id: int | None = None  # set when the Jama is taken against a particular bill
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    payment_date: dt.date | None = None
    mode: PaymentMode = "cash"
    note: str | None = Field(default=None, max_length=500)


class PaymentOut(ORM):
    id: int
    customer_id: int
    customer_name: str
    customer_name_hi: str | None = None
    invoice_id: int | None
    payment_date: dt.date
    amount: Decimal
    mode: str
    note: str | None
    status: str
    void_reason: str | None
    created_at: dt.datetime
    balance_after: Decimal | None = None


# ---------- ledger ----------
class LedgerRow(BaseModel):
    id: int
    entry_date: dt.date
    entry_type: str
    description: str | None
    debit: Decimal
    credit: Decimal
    running_balance: Decimal
    invoice_id: int | None
    invoice_number: str | None
    payment_id: int | None
    return_id: int | None = None


class LedgerOut(BaseModel):
    customer: CustomerOut
    entries: list[LedgerRow]
