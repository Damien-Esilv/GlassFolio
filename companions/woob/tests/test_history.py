"""Bank operations of checking and savings accounts (TGLA-254), then of securities accounts and PEA (TGLA-360): read in
the session of the balances, stable ids, the start day honoured, the coming ones kept apart, and a refused history never
breaking the balances or the positions."""

from __future__ import annotations

from decimal import Decimal

from woob.capabilities.bank import Account, Transaction
from woob.capabilities.base import NotAvailable
from woob.exceptions import BrowserUnavailable

from glassfolio_woob.normalize import normalize_market_operation, normalize_transaction, TRANSACTION_TYPES

from .conftest import account, investment, operation, PEA_ACCOUNTS, request

HISTORY = {
    "cc-1": [
        operation("2026-03-12", "-42.80", "CARTE 11/03 CARREFOUR CITY", category="Alimentation", rday="2026-03-11"),
        operation("2026-03-10", "3250", "VIR SEPA RECU ACME SALAIRE", type=Transaction.TYPE_TRANSFER, id="bank-77"),
        operation("2026-03-05", "-3.20", "CARTE CAFE", rday="2026-03-04"),
        operation("2026-03-05", "-3.20", "CARTE CAFE", rday="2026-03-04"),
        operation("2025-01-02", "-950", "PRLV LOYER"),
    ],
    "la-1": [operation("2026-01-02", "68.40", "INTERETS CREDITEURS", type=Transaction.TYPE_BANK)],
}
COMING = {"cc-1": [operation("2026-03-30", "-79", "PRLV SEPA EDF", type=Transaction.TYPE_ORDER)]}


def test_normalize_transaction_keeps_the_operation_day_and_a_stable_id():
    seen: dict[str, int] = {}
    first = normalize_transaction(HISTORY["cc-1"][0], seen)
    assert first == {
        "id": first["id"], "date": "2026-03-11", "bookingDate": "2026-03-12", "valueDate": None, "amount": "-42.8",
        "label": "Carte 11/03 Carrefour City", "raw": "CARTE 11/03 CARREFOUR CITY", "type": "card", "category": "Alimentation",
    }
    assert first["id"].startswith("h")
    # Same operation read again later: same id; two identical coffees: two ids
    assert normalize_transaction(HISTORY["cc-1"][0], {})["id"] == first["id"]
    coffees = [normalize_transaction(op, seen)["id"] for op in HISTORY["cc-1"][2:4]]
    assert coffees[1] == f"{coffees[0]}-1"
    assert normalize_transaction(HISTORY["cc-1"][1], seen)["id"] == "bank-77"
    assert TRANSACTION_TYPES[Transaction.TYPE_LOAN_PAYMENT] == "loan_payment"


def test_holdings_with_history_reads_the_operations_of_cash_accounts(make_service):
    service, fake = make_service(history=HISTORY, coming=COMING)
    result = service.holdings(request(history={"since": "2025-06-01"}))
    by_id = {a["id"]: a for a in result["accounts"]}
    assert [op["raw"] for op in by_id["cc-1"]["transactions"]] == [
        "CARTE 11/03 CARREFOUR CITY", "VIR SEPA RECU ACME SALAIRE", "CARTE CAFE", "CARTE CAFE",
    ]
    assert [op["raw"] for op in by_id["cc-1"]["coming"]] == ["PRLV SEPA EDF"]
    assert by_id["la-1"]["transactions"][0]["amount"] == "68.4"
    assert "iter_history:cc-1" in fake.backends[0].calls
    # One bank session for balances, positions and operations
    assert len(fake.backends) == 1


def test_a_cached_read_without_history_does_not_answer_a_history_request(make_service):
    service, fake = make_service(history=HISTORY)
    service.holdings(request())
    assert service.holdings(request(history={"since": "2026-01-01"}))["cached"] is False
    # Now cached with operations since 2026-01-01: a later start day is covered, an earlier one is not
    assert service.holdings(request(history={"since": "2026-02-01"}))["cached"] is True
    assert service.holdings(request(history={"since": "2025-01-01"}))["cached"] is False
    assert len(fake.backends) == 3


def test_a_refused_history_never_breaks_the_balances(make_service):
    service, _ = make_service(history={"cc-1": BrowserUnavailable("down")}, coming={"cc-1": NotImplementedError()})
    by_id = {a["id"]: a for a in service.holdings(request(history={"since": "2025-06-01"}))["accounts"]}
    assert by_id["cc-1"]["transactions"] is None
    assert by_id["cc-1"]["historyWarnings"] == ["history_failed"]
    assert by_id["cc-1"]["coming"] == []
    assert by_id["cc-1"]["holdings"][0]["quantity"] == "1543.2"


def test_a_malformed_start_day_is_refused(make_service):
    service, _ = make_service()
    try:
        service.holdings(request(history={"since": "next week"}))
    except Exception as error:  # noqa: BLE001
        assert getattr(error, "code", "") == "invalid_request"
    else:
        raise AssertionError("expected invalid_request")


def test_deferred_card_payments_go_to_their_checking_account(make_service):
    card = account("card-1", Account.TYPE_CARD, "Visa différée")
    card.parent = PEA_ACCOUNTS[1]
    history = {
        **HISTORY,
        "card-1": [operation("2026-03-10", "-42.00", "CARTE 08/03 FNAC", type=Transaction.TYPE_DEFERRED_CARD, rday="2026-03-08"),
                   operation("2026-03-10", "-9.90", "CARTE 09/03 CINEMA", type=Transaction.TYPE_DEFERRED_CARD, rday="2026-03-09")],
    }
    service, _ = make_service(history=history, accounts=[*PEA_ACCOUNTS, card])
    by_id = {a["id"]: a for a in service.holdings(request(history={"since": "2025-06-01"}))["accounts"]}
    assert "card-1" not in by_id
    payments = by_id["cc-1"]["cardTransactions"]
    assert [(p["date"], p["amount"], p["type"]) for p in payments] == [("2026-03-08", "-42", "deferred_card"), ("2026-03-09", "-9.9", "deferred_card")]
    assert all(p["id"].startswith("card-card-1-") for p in payments)


def test_a_card_that_cannot_be_read_only_warns(make_service):
    card = account("card-1", Account.TYPE_CARD, "Visa différée")
    card.parent = PEA_ACCOUNTS[1]
    service, _ = make_service(history={**HISTORY, "card-1": BrowserUnavailable("down")}, accounts=[*PEA_ACCOUNTS, card])
    by_id = {a["id"]: a for a in service.holdings(request(history={"since": "2025-06-01"}))["accounts"]}
    assert "cardTransactions" not in by_id["cc-1"]
    assert by_id["cc-1"]["historyWarnings"] == ["card_history_failed"]
    assert len(by_id["cc-1"]["transactions"]) == 4


def trade(day: str, amount: str | None, raw: str, *lines, commission: str | None = None, **more):
    """An operation of a securities account, with the securities it moved."""
    item = operation(day, amount or "0", raw, type=Transaction.TYPE_BANK, **more)
    if amount is None:
        item.amount = NotAvailable
    item.investments = list(lines)
    if commission is not None:
        item.commission = Decimal(commission)
    return item


MARKET_HISTORY = {
    "pea-1": [
        trade("2026-03-12", "-452.45", "ACHAT COMPTANT", investment("FR0011869353", "Amundi PEA Monde", quantity="10", unitvalue="45"), commission="2.45"),
        trade("2026-03-12", "-452.45", "ACHAT COMPTANT", investment("FR0010315770", "Lyxor World", quantity="2", unitvalue="225")),
        trade("2026-02-02", "1000", "VERSEMENT"),
        trade("2025-01-02", "-99", "ACHAT COMPTANT", investment("FR0011869353", "Amundi PEA Monde", quantity="2", unitvalue="49.5")),
    ],
}


def test_a_securities_account_gives_its_operations_with_what_they_moved(make_service):
    service, fake = make_service(history=MARKET_HISTORY)
    by_id = {a["id"]: a for a in service.holdings(request(history={"since": "2025-06-01"}))["accounts"]}
    pea = by_id["pea-1"]
    bought, other, paid_in = pea["transactions"]
    assert (bought["date"], bought["amount"], bought["raw"], bought["commission"]) == ("2026-03-12", "-452.45", "ACHAT COMPTANT", "2.45")
    assert bought["securities"] == [
        {"isin": "FR0011869353", "code": "FR0011869353", "name": "Amundi PEA Monde", "quantity": "10", "unitValue": "45", "marketValue": None},
    ]
    # Same day, amount and label, another security: two operations, two ids that do not depend on the order of the page
    assert other["id"] != bought["id"] and not other["id"].endswith("-1")
    assert paid_in["securities"] == [] and "commission" not in paid_in
    # The bank announces nothing to come there, and the positions are read as before
    assert "coming" not in pea and "historyWarnings" not in pea
    assert "iter_coming:pea-1" not in fake.backends[0].calls
    assert [line["kind"] for line in pea["holdings"]] == ["security", "cash"]
    assert len(fake.backends) == 1


def test_a_securities_account_is_read_without_its_operations_unless_asked(make_service):
    service, fake = make_service(history=MARKET_HISTORY)
    by_id = {a["id"]: a for a in service.holdings(request())["accounts"]}
    assert "transactions" not in by_id["pea-1"]
    assert "iter_history:pea-1" not in fake.backends[0].calls


def test_a_refused_history_never_breaks_the_positions(make_service):
    service, _ = make_service(history={"pea-1": BrowserUnavailable("down")})
    by_id = {a["id"]: a for a in service.holdings(request(history={"since": "2025-06-01"}))["accounts"]}
    assert by_id["pea-1"]["transactions"] is None
    assert by_id["pea-1"]["historyWarnings"] == ["history_failed"]
    assert by_id["pea-1"]["holdings"][0]["quantity"] == "10"


def test_life_insurance_and_retirement_plans_keep_their_positions_only(make_service):
    # Their operations take one page each on the bank's site, and their tax is the insurer's business
    accounts = [*PEA_ACCOUNTS, account("av-1", Account.TYPE_LIFE_INSURANCE, "Vie", "100"), account("per-1", Account.TYPE_PER, "PER", "100")]
    service, fake = make_service(history=MARKET_HISTORY, accounts=accounts)
    by_id = {a["id"]: a for a in service.holdings(request(history={"since": "2025-06-01"}))["accounts"]}
    assert "transactions" not in by_id["av-1"] and "transactions" not in by_id["per-1"]
    assert not {"iter_history:av-1", "iter_history:per-1"} & set(fake.backends[0].calls)


def test_an_operation_in_another_currency_keeps_its_own_amount():
    item = trade("2026-03-12", None, "Achat 3 Apple Inc@200 USD (US0378331005)", investment("US0378331005", "Apple Inc", quantity="3"))
    item.original_amount = Decimal("-600")
    item.original_currency = "usd"
    result = normalize_market_operation(item, {})
    assert (result["amount"], result["originalAmount"], result["originalCurrency"]) == (None, "-600", "USD")


def test_the_isin_written_in_the_label_names_the_security():
    # Linebourse (Caisse d'Epargne, Banque Populaire, La Banque Postale) gives no list of securities
    item = trade("2026-03-12", "14.40", "ENCAISSEMENT COUPON AIR LIQUIDE (FR0000120073)")
    result = normalize_market_operation(item, {})
    assert result["securities"] == [{"isin": "FR0000120073", "code": None, "name": None, "quantity": None, "unitValue": None, "marketValue": None}]


def test_zeros_the_bank_writes_for_nothing_are_nothing():
    # Fortuneo: a coupon has a quantity and a price of 0, and a commission of 0
    item = trade("2026-03-12", "14.40", "ENCAISSEMENT COUPONS", investment(None, "AIR LIQUIDE", quantity="0", unitvalue="0"), commission="0")
    result = normalize_market_operation(item, {})
    assert "commission" not in result
    assert result["securities"] == [{"isin": None, "code": None, "name": "AIR LIQUIDE", "quantity": None, "unitValue": None, "marketValue": None}]


def test_an_operation_that_moved_nothing_is_left_out():
    assert normalize_market_operation(trade("2026-03-12", None, "INFORMATION"), {}) is None
    # Shares given by a split come with no money
    split = normalize_market_operation(trade("2026-03-12", None, "DIVISION DU NOMINAL", investment("FR0000120073", "AIR LIQUIDE", quantity="9")), {})
    assert split["amount"] is None and split["securities"][0]["quantity"] == "9"
