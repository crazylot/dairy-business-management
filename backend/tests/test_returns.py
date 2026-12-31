"""Goods returned against a bill: credit at the billed rate, the bill itself never edited."""
import datetime as dt
import io
from decimal import Decimal

from pypdf import PdfReader
from sqlalchemy import select

from app.models import Invoice, InvoiceItem, LedgerEntry
from app.money import today


def D(v) -> Decimal:
    return Decimal(str(v))


def bal(client, cid) -> Decimal:
    return D(client.get(f"/api/customers/{cid}").json()["balance"])


def make_bill(client, key, products, cid, lines, payment="0"):
    items = [{"product_id": products[n]["id"], "name_en": n, "quantity": q, "unit": products[n]["unit"], "rate": r}
             for n, q, r in lines]
    r = client.post("/api/invoices", json={"idempotency_key": key(), "customer_id": cid, "items": items,
                                           "payment_amount": payment})
    assert r.status_code == 201, r.text
    return r.json()


def item_id(inv, name):
    return next(i["id"] for i in inv["items"] if i["name_en"] == name)


def ret(client, key, inv, lines, k=None, **extra):
    return client.post(f"/api/invoices/{inv['id']}/returns", json={
        "idempotency_key": k or key(), "items": [{"invoice_item_id": item_id(inv, n), "quantity": q} for n, q in lines],
        **extra})


def customer(client, name="Rahul Sharma"):
    return client.post("/api/customers", json={"name": name, "phone": "9812345678"}).json()


# The scenario from the owner: bill, no jama, some items come back, final bill, jama of the net amount.
def test_return_then_jama_settles_the_final_bill(client, products, key, db):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Mava", "20", "250"), ("Paneer", "10", "320")])
    assert D(inv["subtotal"]) == 8200 and bal(client, c["id"]) == 8200

    r = ret(client, key, inv, [("Paneer", "3")], reason="extra")
    assert r.status_code == 201, r.text
    out = r.json()
    # the original bill is untouched
    assert D(out["subtotal"]) == 8200 and [D(i["quantity"]) for i in out["items"]] == [20, 10]
    paneer = next(i for i in out["items"] if i["name_en"] == "Paneer")
    assert D(paneer["returned_quantity"]) == 3
    assert D(out["returns_total"]) == 960 and D(out["net_total"]) == 7240
    assert D(out["final_balance"]) == 7240 and D(out["total_jama"]) == 0
    assert out["returns"][0]["reason"] == "extra" and D(out["returns"][0]["items"][0]["rate"]) == 320
    assert bal(client, c["id"]) == 7240

    # khata: debit 8200, credit 960 (type "return", linked to the bill)
    rows = client.get(f"/api/customers/{c['id']}/ledger").json()["entries"]
    assert [(r["entry_type"], D(r["debit"]), D(r["credit"])) for r in rows] == [
        ("invoice", 8200, 0), ("return", 0, 960)]
    assert rows[1]["invoice_id"] == inv["id"] and rows[1]["return_id"] == out["returns"][0]["id"]
    assert D(client.get(f"/api/customers/{c['id']}").json()["total_purchases"]) == 7240

    # jama of the net amount, taken against this bill
    p = client.post("/api/payments", json={"idempotency_key": key(), "customer_id": c["id"], "invoice_id": inv["id"],
                                           "amount": "7240"})
    assert p.status_code == 201, p.text
    final = client.get(f"/api/invoices/{inv['id']}").json()
    assert D(final["later_jama"]) == 7240 and D(final["total_jama"]) == 7240 and D(final["final_balance"]) == 0
    assert bal(client, c["id"]) == 0

    msg = final["whatsapp_message"]
    assert "Total Bill: ₹8,200" in msg and "Paneer 3 kg × ₹320 = -₹960" in msg
    assert "Net Bill: ₹7,240" in msg and "Jama: ₹7,240" in msg and "Baaki: ₹0" in msg

    pdf = client.get(f"/api/invoices/{inv['id']}/pdf")
    assert pdf.status_code == 200
    text = "".join(pg.extract_text() for pg in PdfReader(io.BytesIO(pdf.content)).pages)
    for s in ("Mava", "₹5,000", "₹3,200", "Returned", "- ₹960", "Net Bill", "₹7,240", "₹0"):
        assert s in text, s

    # nothing on the bill rows was edited in place
    assert D(db.get(Invoice, inv["id"]).subtotal) == 8200
    assert sorted(D(i.quantity) for i in db.execute(select(InvoiceItem).where(
        InvoiceItem.invoice_id == inv["id"])).scalars()) == [10, 20]


def test_bill_without_returns_shows_original_figures(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Dahi", "5", "70")], payment="100")
    assert inv["returns"] == [] and D(inv["returns_total"]) == 0
    assert D(inv["net_total"]) == D(inv["subtotal"]) == 350
    assert D(inv["total_jama"]) == D(inv["payment_received"]) == 100   # the bill's own jama is not double counted
    assert D(inv["final_balance"]) == D(inv["balance_after"]) == 250
    text = "".join(pg.extract_text() for pg in PdfReader(io.BytesIO(
        client.get(f"/api/invoices/{inv['id']}/pdf").content)).pages)
    assert "Returned" not in text and "Net Bill" not in text


def test_cannot_return_more_than_billed_across_several_returns(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Paneer", "10", "320")])
    assert ret(client, key, inv, [("Paneer", "3")]).status_code == 201
    r = ret(client, key, inv, [("Paneer", "7.5")])
    assert r.status_code == 400 and "only 7 kg can be returned" in r.json()["detail"]
    # same item twice in one request is added up
    r = ret(client, key, inv, [("Paneer", "4"), ("Paneer", "4")])
    assert r.status_code == 400
    assert ret(client, key, inv, [("Paneer", "7")]).status_code == 201
    out = client.get(f"/api/invoices/{inv['id']}").json()
    assert D(out["returns_total"]) == 3200 and D(out["net_total"]) == 0 and bal(client, c["id"]) == 0
    assert ret(client, key, inv, [("Paneer", "0.001")]).status_code == 400


def test_returning_all_that_is_left_never_drifts_by_a_paisa(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Ghee", "3", "3.33")])   # 9.99
    a = ret(client, key, inv, [("Ghee", "1.5")]).json()      # 4.995 -> 5.00
    assert D(a["returns_total"]) == D("5.00")
    b = ret(client, key, inv, [("Ghee", "1.5")]).json()      # the rest: exactly 4.99, not 5.00
    assert D(b["returns_total"]) == D("9.99") and D(b["net_total"]) == 0
    assert bal(client, c["id"]) == 0


def test_undo_return_puts_it_back(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Mava", "10", "280")])
    out = ret(client, key, inv, [("Mava", "2")]).json()
    rid = out["returns"][0]["id"]
    assert bal(client, c["id"]) == 2240
    r = client.post(f"/api/returns/{rid}/cancel", json={"reason": "entered by mistake"})
    assert r.status_code == 200, r.text
    undone = r.json()
    assert undone["returns"][0]["status"] == "cancelled" and undone["returns"][0]["cancel_reason"] == "entered by mistake"
    assert D(undone["returns_total"]) == 0 and D(undone["items"][0]["returned_quantity"]) == 0
    assert bal(client, c["id"]) == 2800
    types = [e["entry_type"] for e in client.get(f"/api/customers/{c['id']}/ledger").json()["entries"]]
    assert types == ["invoice", "return", "return_reversal"]
    assert client.post(f"/api/returns/{rid}/cancel", json={"reason": "again"}).status_code == 400
    # the full quantity can be returned again after the undo
    assert ret(client, key, inv, [("Mava", "10")]).status_code == 201


def test_cancelling_a_bill_after_a_return_reverses_only_what_is_left(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Paneer", "10", "320")])
    out = ret(client, key, inv, [("Paneer", "4")]).json()
    assert bal(client, c["id"]) == 1920
    r = client.post(f"/api/invoices/{inv['id']}/cancel", json={"reason": "wrong customer"})
    assert r.status_code == 200, r.text
    assert bal(client, c["id"]) == 0          # not -1280: the returned part was already credited
    rows = client.get(f"/api/customers/{c['id']}/ledger").json()["entries"]
    assert D(rows[-1]["credit"]) == 1920 and rows[-1]["entry_type"] == "invoice_reversal"
    # a cancelled bill takes no new returns, and its returns cannot be undone
    assert ret(client, key, inv, [("Paneer", "1")]).status_code == 400
    assert client.post(f"/api/returns/{out['returns'][0]['id']}/cancel", json={"reason": "x y"}).status_code == 400


def test_fully_returned_bill_can_still_be_cancelled(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Dahi", "2", "70")])
    ret(client, key, inv, [("Dahi", "2")])
    assert client.post(f"/api/invoices/{inv['id']}/cancel", json={"reason": "all back"}).status_code == 200
    assert bal(client, c["id"]) == 0


def test_return_after_full_jama_becomes_advance(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Mava", "4", "250")], payment="1000")
    assert bal(client, c["id"]) == 0
    out = ret(client, key, inv, [("Mava", "1")]).json()
    assert D(out["final_balance"]) == -250 and bal(client, c["id"]) == -250   # advance, used on the next bill
    nxt = make_bill(client, key, products, c["id"], [("Dahi", "5", "70")])
    assert D(nxt["previous_balance"]) == -250 and D(nxt["balance_after"]) == 100


def test_return_validation(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Mava", "4", "250")])
    other = make_bill(client, key, products, c["id"], [("Dahi", "1", "70")])
    r = client.post(f"/api/invoices/{inv['id']}/returns", json={
        "idempotency_key": key(), "items": [{"invoice_item_id": item_id(other, "Dahi"), "quantity": "1"}]})
    assert r.status_code == 400 and "not on this bill" in r.json()["detail"]
    assert ret(client, key, inv, [("Mava", "0")]).status_code == 422
    assert client.post(f"/api/invoices/{inv['id']}/returns", json={"idempotency_key": key(), "items": []}).status_code == 422
    before = (dt.date.fromisoformat(inv["invoice_date"]) - dt.timedelta(days=1)).isoformat()
    assert ret(client, key, inv, [("Mava", "1")], return_date=before).status_code == 400
    future = (today() + dt.timedelta(days=1)).isoformat()
    assert ret(client, key, inv, [("Mava", "1")], return_date=future).status_code == 400
    assert client.post("/api/invoices/99999/returns", json={
        "idempotency_key": key(), "items": [{"invoice_item_id": 1, "quantity": "1"}]}).status_code == 400
    zero = make_bill(client, key, products, c["id"], [("Butter", "1", "0")])
    r = ret(client, key, zero, [("Butter", "1")])
    assert r.status_code == 400 and "no value" in r.json()["detail"]
    assert bal(client, c["id"]) == 1070  # nothing above changed the khata


def test_double_tap_records_one_return(client, products, key, db):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Mava", "4", "250")])
    k = key()
    assert ret(client, key, inv, [("Mava", "1")], k=k).status_code == 201
    again = ret(client, key, inv, [("Mava", "1")], k=k)
    assert again.status_code == 200 and len(again.json()["returns"]) == 1
    assert bal(client, c["id"]) == 750
    assert len(db.execute(select(LedgerEntry).where(LedgerEntry.entry_type == "return")).scalars().all()) == 1


def test_jama_against_a_bill_must_be_same_customer(client, products, key):
    a, b = customer(client, "A"), customer(client, "B")
    inv = make_bill(client, key, products, a["id"], [("Dahi", "1", "70")])
    r = client.post("/api/payments", json={"idempotency_key": key(), "customer_id": b["id"], "invoice_id": inv["id"],
                                           "amount": "70"})
    assert r.status_code == 400


def test_reports_are_net_of_returns(client, products, key):
    c = customer(client)
    inv = make_bill(client, key, products, c["id"], [("Mava", "20", "250"), ("Paneer", "10", "320")])
    ret(client, key, inv, [("Paneer", "3")])
    t = today().isoformat()

    dash = client.get("/api/dashboard").json()
    assert D(dash["today_sales"]) == 7240

    sales = client.get(f"/api/reports/sales?date_from={t}&date_to={t}").json()
    assert D(sales["totals"]["sales"]) == 7240

    prod = {r["product"]: r for r in client.get(f"/api/reports/product-sales?date_from={t}&date_to={t}").json()["rows"]}
    assert D(prod["Paneer"]["quantity"]) == 7 and D(prod["Paneer"]["amount"]) == 2240
    assert D(prod["Mava"]["amount"]) == 5000

    cs = client.get(f"/api/reports/customer-sales?date_from={t}&date_to={t}").json()["rows"]
    assert D(cs[0]["sales"]) == 7240

    act = client.get(f"/api/activity?date_from={t}&date_to={t}").json()
    day = act["days"][0]
    assert D(day["sales"]) == 7240 and D(act["totals"]["sales"]) == 7240
    r_ev = [e for e in day["items"] if e["type"] == "return"]
    assert len(r_ev) == 1 and D(r_ev[0]["amount"]) == 960 and r_ev[0]["invoice_id"] == inv["id"]

    summ = client.get(f"/api/reports/summary?date_from={t}&date_to={t}").json()
    assert D(summ["period"]["sales"]) == 7240

    lst = client.get(f"/api/invoices?customer_id={c['id']}").json()
    assert D(lst[0]["returns_total"]) == 960
