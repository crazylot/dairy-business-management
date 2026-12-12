"""Hindi customer names, the manual (dropdown) billing flow, and Devanagari rendering in the PDF."""
import io
from decimal import Decimal

import pypdfium2 as pdfium
from fontTools.ttLib import TTFont
from pypdf import PdfReader

from app.services.pdf import FONT_DIR, customer_display_name


def bal(client, cid) -> Decimal:
    return Decimal(client.get(f"/api/customers/{cid}").json()["balance"])


def pdf_text(content: bytes) -> str:
    return "".join(p.extract_text() for p in PdfReader(io.BytesIO(content)).pages)


# 1. Customer with English + Hindi names
def test_customer_with_hindi_name(client):
    r = client.post("/api/customers", json={"name": "Rahul Sharma", "name_hi": "राहुल शर्मा", "phone": "9812345678",
                                            "address": "Gandhi Nagar"})
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["name"] == "Rahul Sharma" and c["name_hi"] == "राहुल शर्मा"
    # searchable by either name
    assert [x["id"] for x in client.get("/api/customers?q=rahul").json()] == [c["id"]]
    assert [x["id"] for x in client.get("/api/customers?q=राहुल").json()] == [c["id"]]
    # Hindi name can be edited later
    r = client.put(f"/api/customers/{c['id']}", json={"name": "Rahul Sharma", "name_hi": "राहुल शर्मा जी",
                                                      "phone": "9812345678"})
    assert r.status_code == 200 and r.json()["name_hi"] == "राहुल शर्मा जी"
    # ...and cleared again (empty string is stored as "not set")
    r = client.put(f"/api/customers/{c['id']}", json={"name": "Rahul Sharma", "name_hi": "  "})
    assert r.json()["name_hi"] is None


# 2. Customer with only an English name
def test_customer_english_only(client):
    r = client.post("/api/customers", json={"name": "Mohan Lal"})
    assert r.status_code == 201 and r.json()["name_hi"] is None


def test_display_name_helper():
    assert customer_display_name("Rahul Sharma", "राहुल शर्मा") == "राहुल शर्मा (Rahul Sharma)"
    assert customer_display_name("Rahul Sharma", None) == "Rahul Sharma"
    assert customer_display_name("Rahul Sharma", "") == "Rahul Sharma"


# 3 + 12. PDF with Hindi customer and product names; glyphs really exist (no tofu boxes)
def test_pdf_hindi_customer_and_products(client, products, key):
    c = client.post("/api/customers", json={"name": "Rahul Sharma", "name_hi": "राहुल शर्मा"}).json()
    items = [
        {"product_id": products["Mava"]["id"], "name_en": "Mava", "name_hi": "मावा", "quantity": "20", "unit": "kg", "rate": "250"},
        {"product_id": products["Paneer"]["id"], "name_en": "Paneer", "name_hi": "पनीर", "quantity": "10", "unit": "kg", "rate": "100"},
        {"product_id": products["Butter"]["id"], "name_en": "Butter", "name_hi": "मक्खन", "quantity": "1", "unit": "kg", "rate": "500"},
    ]
    inv = client.post("/api/invoices", json={"idempotency_key": key(), "customer_id": c["id"], "items": items}).json()
    assert inv["customer_name_hi"] == "राहुल शर्मा"
    r = client.get(f"/api/invoices/{inv['id']}/pdf")
    assert r.status_code == 200
    text = pdf_text(r.content)
    for needle in ("Customer Name", "Rahul Sharma", "Mava", "Paneer", "6,500"):
        assert needle in text, needle

    # Every Devanagari code point we print must exist in the embedded Devanagari font.
    font = TTFont(str(FONT_DIR / "NotoSansDevanagari-Regular.ttf"))
    cmap = font.getBestCmap()
    for s in ("राहुल शर्मा", "ग्राहक का नाम", "मावा", "पनीर", "मक्खन", "बाकी", "जमा"):
        missing = [ch for ch in s if ch != " " and ord(ch) not in cmap]
        assert not missing, (s, missing)

    # The page renders (pdfium) without errors.
    doc = pdfium.PdfDocument(r.content)
    img = doc[0].render(scale=1).to_pil()
    assert img.width > 300 and img.height > 400


def test_pdf_english_only_customer_does_not_break(client, products, key):
    c = client.post("/api/customers", json={"name": "Mohan Lal"}).json()
    inv = client.post("/api/invoices", json={"idempotency_key": key(), "customer_id": c["id"], "items": [
        {"product_id": products["Dahi"]["id"], "name_en": "Dahi", "quantity": "2", "unit": "kg", "rate": "70"}]}).json()
    r = client.get(f"/api/invoices/{inv['id']}/pdf")
    assert r.status_code == 200
    text = pdf_text(r.content)
    assert "Mohan Lal" in text and "()" not in text


# 5-11. The manual bill: default rates, customer rates, one-off override, multiple rows, partial Jama
def test_manual_bill_flow(client, products, key):
    c = client.post("/api/customers", json={"name": "Rahul Sharma", "name_hi": "राहुल शर्मा",
                                            "opening_balance": "2000"}).json()
    mava, paneer, dahi = products["Mava"], products["Paneer"], products["Dahi"]
    # customer-specific Mava rate
    client.put(f"/api/customers/{c['id']}/rates", json=[{"product_id": mava["id"], "rate": "250"}])
    rates = {r["product_id"]: r for r in client.get(f"/api/customers/{c['id']}/rates").json()}
    assert rates[mava["id"]]["customer_rate"] == "250.00"            # customer rate wins
    assert rates[paneer["id"]]["customer_rate"] is None               # falls back to default
    assert rates[paneer["id"]]["default_rate"] == paneer["default_rate"]

    # Paneer rate manually overridden to 100 for this bill only
    items = [
        {"product_id": mava["id"], "name_en": "Mava", "name_hi": "मावा", "quantity": "20", "unit": "kg", "rate": "250"},
        {"product_id": paneer["id"], "name_en": "Paneer", "name_hi": "पनीर", "quantity": "10", "unit": "kg", "rate": "100"},
        {"product_id": dahi["id"], "name_en": "Dahi", "name_hi": "दही", "quantity": "30", "unit": "kg", "rate": "100"},
    ]
    r = client.post("/api/invoices", json={"idempotency_key": key(), "customer_id": c["id"], "items": items,
                                           "payment_amount": "9000"})
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["subtotal"] == "9000.00"
    assert [i["amount"] for i in inv["items"]] == ["5000.00", "1000.00", "3000.00"]
    assert inv["previous_balance"] == "2000.00"
    assert inv["payment_received"] == "9000.00"
    assert inv["balance_after"] == "2000.00"                          # 2000 + 9000 - 9000
    assert bal(client, c["id"]) == Decimal("2000")

    # the one-off override did NOT change the customer's permanent rates (remember_rates is opt-in)
    rates = {r["product_id"]: r for r in client.get(f"/api/customers/{c['id']}/rates").json()}
    assert rates[paneer["id"]]["customer_rate"] is None
    assert rates[mava["id"]]["customer_rate"] == "250.00"

    # ledger: opening debit, bill debit, payment credit
    entries = client.get(f"/api/customers/{c['id']}/ledger").json()["entries"]
    assert [(e["entry_type"], e["debit"], e["credit"]) for e in entries] == [
        ("opening_balance", "2000.00", "0.00"), ("invoice", "9000.00", "0.00"), ("payment", "0.00", "9000.00")]

    # zero payment is allowed; outstanding grows
    r = client.post("/api/invoices", json={"idempotency_key": key(), "customer_id": c["id"], "items": items[:1],
                                           "payment_amount": "0"})
    assert r.status_code == 201 and r.json()["balance_after"] == "7000.00"
    assert bal(client, c["id"]) == Decimal("7000")


def test_hindi_name_in_lists(client, products, key):
    c = client.post("/api/customers", json={"name": "Rahul Sharma", "name_hi": "राहुल शर्मा"}).json()
    client.post("/api/invoices", json={"idempotency_key": key(), "customer_id": c["id"], "payment_amount": "100",
                                       "items": [{"product_id": products["Dahi"]["id"], "name_en": "Dahi",
                                                  "quantity": "1", "unit": "kg", "rate": "70"}]})
    assert client.get("/api/invoices").json()[0]["customer_name_hi"] == "राहुल शर्मा"
    assert client.get("/api/payments").json()[0]["customer_name_hi"] == "राहुल शर्मा"
    act = client.get("/api/activity").json()
    assert {e["customer_name_hi"] for d in act["days"] for e in d["items"]} == {"राहुल शर्मा"}
