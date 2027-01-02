"""Bilingual (English + Hindi) PDF invoice using fpdf2 + HarfBuzz text shaping.

Why fpdf2 rather than ReportLab: Devanagari needs complex text shaping (conjuncts like क्ख,
pre-base matras like ि). fpdf2's HarfBuzz integration renders these correctly; ReportLab does not
out of the box. Page size is A5 so the bill is readable on a phone when shared on WhatsApp.
"""
from __future__ import annotations

import io
import threading
from pathlib import Path

import pypdfium2 as pdfium
from fpdf import FPDF
from fpdf.enums import XPos, YPos

from ..models import BusinessSettings, Invoice
from ..money import format_inr, format_qty, money

FONT_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"
GREEN = (22, 101, 52)
LIGHT = (240, 247, 242)
GREY = (90, 90, 90)
RED = (176, 32, 32)
LIGHT_RED = (253, 242, 242)

# Bill photo: laid out on one very tall page (so no page breaks), then cropped to the content.
PHOTO_PAGE_MM = 5000
PHOTO_WIDTH_PX = 1240
PHOTO_MAX_HEIGHT_PX = 16000
PT_PER_MM = 72 / 25.4
_pdfium_lock = threading.Lock()  # PDFium is not thread-safe and requests run in a thread pool


class InvoicePDF(FPDF):
    def __init__(self, page_format="A5"):
        super().__init__(orientation="P", unit="mm", format=page_format)
        self.add_font("Noto", "", str(FONT_DIR / "NotoSans-Regular.ttf"))
        self.add_font("Noto", "B", str(FONT_DIR / "NotoSans-Bold.ttf"))
        self.add_font("NotoDeva", "", str(FONT_DIR / "NotoSansDevanagari-Regular.ttf"))
        self.add_font("NotoDeva", "B", str(FONT_DIR / "NotoSansDevanagari-Bold.ttf"))
        self.set_fallback_fonts(["NotoDeva"], exact_match=False)
        self.set_text_shaping(True)
        self.set_margins(10, 10, 10)
        self.set_auto_page_break(True, margin=14)
        self.footer_text = ""

    def footer(self):
        self.set_y(-11)
        self.set_font("Noto", "", 7)
        self.set_text_color(*GREY)
        self.cell(0, 4, f"{self.footer_text}   ·   Page {self.page_no()}/{{nb}}", align="C")


def _unit_label(unit: str) -> str:
    return {"litre": "L", "piece": "pc", "packet": "pkt"}.get(unit, unit)


def customer_display_name(name: str, name_hi: str | None) -> str:
    """"राहुल शर्मा (Rahul Sharma)" when a Hindi name was entered, otherwise just the English name."""
    name_hi = (name_hi or "").strip()
    if not name_hi or name_hi == name.strip():
        return name
    return f"{name_hi} ({name})"


def render_invoice_pdf(inv: Invoice, bs: BusinessSettings, figures: dict | None = None) -> bytes:
    """figures: from services.returns.bill_figures. Without it the bill prints its original snapshot."""
    pdf, _ = _build_invoice(inv, bs, figures)
    return bytes(pdf.output())


def render_invoice_image(inv: Invoice, bs: BusinessSettings, figures: dict | None = None) -> bytes:
    """The same bill as one PNG picture, for customers who prefer a photo to a PDF."""
    pdf, bottom = _build_invoice(inv, bs, figures, page_format=(148, PHOTO_PAGE_MM))
    if pdf.pages_count > 1:
        raise ValueError("This bill is too long for a photo. Please send the PDF.")
    height = bottom + 6
    data = bytes(pdf.output())
    with _pdfium_lock:
        doc = pdfium.PdfDocument(data)
        try:
            page = doc[0]
            scale = min(PHOTO_WIDTH_PX / page.get_width(), PHOTO_MAX_HEIGHT_PX / (height * PT_PER_MM))
            crop_bottom = page.get_height() - height * PT_PER_MM
            img = page.render(scale=scale, crop=(0, crop_bottom, 0, 0)).to_pil().convert("RGB")
        finally:
            doc.close()
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def _build_invoice(inv: Invoice, bs: BusinessSettings, figures: dict | None, page_format="A5") -> tuple[InvoicePDF, float]:
    """Lay out the bill. Returns the document and the y (mm) where the content ends on the last page."""
    pdf = InvoicePDF(page_format)
    pdf.footer_text = "Computer generated bill"
    pdf.alias_nb_pages()
    pdf.add_page()
    w = pdf.epw

    # ---------------- header
    top = pdf.get_y()
    text_x = pdf.l_margin
    if bs.logo_data:
        try:
            pdf.image(io.BytesIO(bs.logo_data), x=pdf.l_margin, y=top, h=18)
            text_x = pdf.l_margin + 22
        except Exception:  # bad image should never block billing
            pass
    pdf.set_xy(text_x, top)
    pdf.set_text_color(*GREEN)
    pdf.set_font("Noto", "B", 15)
    title = bs.business_name + (f" / {bs.business_name_hi}" if bs.business_name_hi else "")
    pdf.multi_cell(w - (text_x - pdf.l_margin), 7, title, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_text_color(*GREY)
    pdf.set_font("Noto", "", 8.5)
    contact = " | ".join(x for x in [bs.address, f"Ph: {bs.phone}" if bs.phone else None, bs.email] if x)
    if contact:
        pdf.set_x(text_x)
        pdf.multi_cell(w - (text_x - pdf.l_margin), 4.2, contact, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_y(max(pdf.get_y(), top + 19) + 1)
    pdf.set_draw_color(*GREEN)
    pdf.set_line_width(0.6)
    pdf.line(pdf.l_margin, pdf.get_y(), pdf.l_margin + w, pdf.get_y())
    pdf.ln(2)

    # ---------------- bill meta
    pdf.set_text_color(0, 0, 0)
    pdf.set_font("Noto", "B", 12)
    pdf.cell(w / 2, 7, "BILL / बिल")
    pdf.set_font("Noto", "", 9)
    pdf.cell(w / 2, 7, f"No: {inv.invoice_number}", align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.cell(w / 2, 5, "")
    pdf.cell(w / 2, 5, f"Date / दिनांक: {inv.invoice_date.strftime('%d-%m-%Y')}", align="R",
             new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    c = inv.customer
    pdf.ln(1)
    pdf.set_fill_color(*LIGHT)
    pdf.set_font("Noto", "", 8)
    pdf.set_text_color(*GREY)
    pdf.cell(w, 5, "  ग्राहक का नाम / Customer Name:", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_text_color(0, 0, 0)
    pdf.set_font("Noto", "B", 11)
    # multi_cell so a long "हिंदी नाम (English Name)" wraps instead of running off the page
    pdf.multi_cell(w, 6, f"  {customer_display_name(c.name, getattr(c, 'name_hi', None))}", fill=True,
                   new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    details = " | ".join(x for x in [c.phone, c.address] if x)
    if details:
        pdf.set_font("Noto", "", 8.5)
        pdf.multi_cell(w, 4.5, f"  {details}", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(3)

    # ---------------- items table
    cols = (7, 51, 22, 20, 28)  # sums to 128 = A5 epw
    pdf.set_font("Noto", "B", 8.5)
    pdf.set_fill_color(*GREEN)
    pdf.set_text_color(255, 255, 255)
    for label, cw, al in zip(("#", "Product / सामान", "Qty / मात्रा", "Rate / भाव", "Amount / रकम"), cols,
                             ("C", "L", "R", "R", "R")):
        pdf.cell(cw, 7, label, border=0, align=al, fill=True)
    pdf.ln(7)
    pdf.set_text_color(0, 0, 0)
    for i, it in enumerate(inv.items):
        name = it.name_en + (f" / {it.name_hi}" if it.name_hi else "")
        fill = i % 2 == 1
        pdf.set_fill_color(*LIGHT)
        pdf.set_font("Noto", "", 9)
        # name may wrap: measure its height first
        lines = pdf.multi_cell(cols[1], 6, name, dry_run=True, output="LINES")
        h = 6 * max(1, len(lines))
        if pdf.will_page_break(h):
            pdf.add_page()
        x, y = pdf.get_x(), pdf.get_y()
        pdf.cell(cols[0], h, str(i + 1), align="C", fill=fill)
        pdf.multi_cell(cols[1], 6, name, fill=fill, new_x=XPos.RIGHT, new_y=YPos.TOP, max_line_height=6)
        pdf.set_xy(x + cols[0] + cols[1], y)
        pdf.cell(cols[2], h, f"{format_qty(it.quantity)} {_unit_label(it.unit)}", align="R", fill=fill)
        pdf.cell(cols[3], h, format_inr(it.rate), align="R", fill=fill)
        pdf.set_font("Noto", "B", 9)
        pdf.cell(cols[4], h, format_inr(it.amount), align="R", fill=fill, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_draw_color(*GREEN)
    pdf.set_line_width(0.3)
    pdf.line(pdf.l_margin, pdf.get_y(), pdf.l_margin + w, pdf.get_y())
    pdf.ln(2)

    # ---------------- returned goods (credit notes); the ordered items above are never changed
    active_returns = [r for r in getattr(inv, "returns", []) if r.status == "active"] if figures else []
    if active_returns:
        _returns_table(pdf, active_returns, cols, w)

    # ---------------- totals
    if figures:
        net, jama, bal = money(figures["net_total"]), money(figures["total_jama"]), money(figures["final_balance"])
    else:
        net, jama, bal = money(inv.subtotal), money(inv.payment_received), money(inv.balance_after)
    rows = [("Subtotal / कुल बिल", format_inr(inv.subtotal), False)]
    if active_returns:
        rows += [("Returned / वापसी", "- " + format_inr(figures["returns_total"]), False),
                 ("Net Bill / शुद्ध बिल", format_inr(net), True)]
    rows += [
        ("Previous Balance / पिछला बाकी", format_inr(inv.previous_balance), False),
        ("Total / कुल देय", format_inr(money(inv.previous_balance) + net), True),
        ("Jama / जमा", format_inr(jama), False),
    ]
    label_w, val_w = 62, 34
    x0 = pdf.l_margin + w - label_w - val_w
    if pdf.will_page_break(52):
        pdf.add_page()
    for label, val, bold in rows:
        pdf.set_x(x0)
        pdf.set_font("Noto", "B" if bold else "", 9.5)
        pdf.cell(label_w, 6, label, align="R")
        pdf.cell(val_w, 6, val, align="R", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.ln(1)
    pdf.set_x(x0)
    pdf.set_fill_color(*GREEN)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Noto", "B", 11)
    if bal >= 0:
        pdf.cell(label_w, 9, "Balance Due / बाकी  ", align="R", fill=True)
        pdf.cell(val_w, 9, format_inr(bal) + " ", align="R", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    else:
        pdf.cell(label_w, 9, "Advance / अग्रिम  ", align="R", fill=True)
        pdf.cell(val_w, 9, format_inr(-bal) + " ", align="R", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_text_color(0, 0, 0)

    if inv.notes:
        pdf.ln(3)
        pdf.set_font("Noto", "", 8.5)
        pdf.multi_cell(w, 4.5, f"Note: {inv.notes}", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    if bs.invoice_footer:
        pdf.ln(4)
        pdf.set_font("Noto", "B", 10)
        pdf.set_text_color(*GREEN)
        pdf.multi_cell(w, 5, bs.invoice_footer, align="C", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    bottom = pdf.get_y()
    if inv.status == "cancelled":
        _cancel_stamp(pdf, pdf.h / 2 if page_format == "A5" else bottom / 2)

    return pdf, bottom


def _returns_table(pdf: FPDF, rets, cols, w) -> None:
    if pdf.will_page_break(20):
        pdf.add_page()
    pdf.set_font("Noto", "B", 8.5)
    pdf.set_fill_color(*RED)
    pdf.set_text_color(255, 255, 255)
    pdf.cell(w, 6.5, "  Returned / वापसी", fill=True, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
    pdf.set_text_color(0, 0, 0)
    n = 0
    for r in rets:
        for ri in r.items:
            n += 1
            name = ri.name_en + (f" / {ri.name_hi}" if ri.name_hi else "") + f" ({r.return_date.strftime('%d-%m')})"
            pdf.set_fill_color(*LIGHT_RED)
            pdf.set_font("Noto", "", 9)
            lines = pdf.multi_cell(cols[1], 6, name, dry_run=True, output="LINES")
            h = 6 * max(1, len(lines))
            if pdf.will_page_break(h):
                pdf.add_page()
            x, y = pdf.get_x(), pdf.get_y()
            pdf.cell(cols[0], h, str(n), align="C", fill=True)
            pdf.multi_cell(cols[1], 6, name, fill=True, new_x=XPos.RIGHT, new_y=YPos.TOP, max_line_height=6)
            pdf.set_xy(x + cols[0] + cols[1], y)
            pdf.cell(cols[2], h, f"{format_qty(ri.quantity)} {_unit_label(ri.unit)}", align="R", fill=True)
            pdf.cell(cols[3], h, format_inr(ri.rate), align="R", fill=True)
            pdf.set_font("Noto", "B", 9)
            pdf.set_text_color(*RED)
            pdf.cell(cols[4], h, "- " + format_inr(ri.amount), align="R", fill=True,
                     new_x=XPos.LMARGIN, new_y=YPos.NEXT)
            pdf.set_text_color(0, 0, 0)
        if r.reason:
            pdf.set_font("Noto", "", 7.5)
            pdf.set_text_color(*GREY)
            pdf.multi_cell(w, 4, f"   Reason: {r.reason}", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
            pdf.set_text_color(0, 0, 0)
    pdf.set_draw_color(*RED)
    pdf.line(pdf.l_margin, pdf.get_y(), pdf.l_margin + w, pdf.get_y())
    pdf.ln(2)


def _cancel_stamp(pdf: FPDF, mid: float) -> None:
    """mid: height (mm) of the middle of the stamp."""
    for page in range(1, pdf.pages_count + 1):
        pdf.page = page
        with pdf.rotation(30, x=pdf.w / 2, y=mid):
            pdf.set_font("Noto", "B", 44)
            pdf.set_text_color(200, 30, 30)
            pdf.set_xy(0, mid - 12)
            pdf.cell(pdf.w, 14, "CANCELLED", align="C")
            pdf.set_font("Noto", "B", 20)
            pdf.set_xy(0, mid + 3)
            pdf.cell(pdf.w, 10, "रद्द", align="C")
    pdf.page = pdf.pages_count
