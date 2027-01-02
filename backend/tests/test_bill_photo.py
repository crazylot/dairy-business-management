"""The bill as a photo (PNG) for WhatsApp, and the short message sent with it."""
import io
import os
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path

from PIL import Image

from app.models import BusinessSettings, Customer, Invoice, InvoiceItem
from app.services.pdf import PHOTO_WIDTH_PX, render_invoice_image


def make_bill(client, key, products, cid, lines, payment="0"):
    r = client.post("/api/invoices", json={
        "idempotency_key": key(), "customer_id": cid, "payment_amount": payment,
        "items": [{"product_id": products[n]["id"], "name_en": n, "quantity": q, "unit": "kg", "rate": rate}
                  for n, q, rate in lines]})
    assert r.status_code == 201, r.text
    return r.json()


def photo(client, inv, name) -> Image.Image:
    r = client.get(f"/api/invoices/{inv['id']}/image")
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "image/png"
    if os.environ.get("SAVE_PHOTOS"):  # to look at the pictures by hand
        (Path(os.environ["SAVE_PHOTOS"]) / f"{name}.png").write_bytes(r.content)
    img = Image.open(io.BytesIO(r.content))
    img.load()
    return img


def blank_rows_at_bottom(img) -> int:
    ink = img.convert("L").point(lambda v: 255 if v < 200 else 0).getbbox()
    return img.height - ink[3]


def customer(client):
    return client.post("/api/customers", json={"name": "Rahul Sharma", "name_hi": "राहुल शर्मा"}).json()


def test_photo_is_full_width_and_trimmed(client, products, key):
    inv = make_bill(client, key, products, customer(client)["id"], [("Mava", "20", "250"), ("Paneer", "10", "320")])
    img = photo(client, inv, "short")
    assert abs(img.width - PHOTO_WIDTH_PX) <= 2
    assert img.height < img.width * 210 / 148      # shorter than the A5 page: empty space is gone
    assert 0 < blank_rows_at_bottom(img) < 120     # small margin, nothing cut off


def test_long_bill_is_one_tall_photo(client, products, key):
    inv = make_bill(client, key, products, customer(client)["id"], [("Paneer", "1", "320")] * 60)
    img = photo(client, inv, "long")
    assert abs(img.width - PHOTO_WIDTH_PX) <= 2 and img.height > 3 * img.width
    assert 0 < blank_rows_at_bottom(img) < 120


def test_photo_shows_returns_and_cancelled_stamp(client, products, key):
    inv = make_bill(client, key, products, customer(client)["id"], [("Mava", "20", "250"), ("Paneer", "10", "320")])
    before = photo(client, inv, "before")
    paneer = next(i["id"] for i in inv["items"] if i["name_en"] == "Paneer")
    r = client.post(f"/api/invoices/{inv['id']}/returns", json={
        "idempotency_key": key(), "items": [{"invoice_item_id": paneer, "quantity": "3"}]})
    assert r.status_code == 201
    after = photo(client, inv, "returned")
    assert after.height > before.height            # the "Returned" section was added
    client.post(f"/api/invoices/{inv['id']}/cancel", json={"reason": "wrong customer"})
    stamped = photo(client, inv, "cancelled")
    assert stamped.size == after.size and stamped.tobytes() != after.tobytes()


def test_short_message_has_totals_but_no_items(client, products, key):
    c = customer(client)
    make_bill(client, key, products, c["id"], [("Dahi", "10", "70")])
    inv = make_bill(client, key, products, c["id"], [("Mava", "20", "250"), ("Paneer", "10", "320")], payment="1000")
    paneer = next(i["id"] for i in inv["items"] if i["name_en"] == "Paneer")
    out = client.post(f"/api/invoices/{inv['id']}/returns", json={
        "idempotency_key": key(), "items": [{"invoice_item_id": paneer, "quantity": "3"}]}).json()
    msg = out["whatsapp_message_short"]
    for s in ("Namaste Rahul Sharma ji", inv["invoice_number"], "Total Bill: ₹8,200", "Total Wapas: -₹960",
              "Net Bill: ₹7,240", "Pichhla Baaki: ₹700", "Jama: ₹1,000", "Baaki: ₹6,940"):
        assert s in msg, s
    assert "Mava" not in msg and "Paneer" not in msg and "\n\n\n" not in msg
    assert "Mava 20 kg" in out["whatsapp_message"]  # the PDF still goes with the full list


def test_photo_errors(client):
    assert client.get("/api/invoices/99999/image").status_code == 404
    token = client.headers.pop("Authorization")
    assert client.get("/api/invoices/1/image").status_code == 401
    client.headers["Authorization"] = token


def test_photos_can_be_made_at_the_same_time():
    import datetime as dt
    m = Decimal("100")
    inv = Invoice(invoice_number="INV/1", invoice_date=dt.date(2026, 12, 1), status="final", subtotal=m,
                  previous_balance=Decimal("0"), payment_received=Decimal("0"), balance_after=m,
                  customer=Customer(name="A"),
                  items=[InvoiceItem(line_no=1, name_en="Mava", quantity=Decimal("1"), unit="kg", rate=m, amount=m)])
    bs = BusinessSettings(business_name="My Dairy")
    with ThreadPoolExecutor(6) as ex:
        out = list(ex.map(lambda _: render_invoice_image(inv, bs), range(12)))
    assert len(set(out)) == 1
