import json
from pathlib import Path
from fastapi.testclient import TestClient

from app.engine import (
    build_financial_reports,
    calculate_tax,
    compute_business_metrics,
    reconcile_bank,
    validate_journal,
)
from app.main import app

GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "golden.json").read_text(encoding="utf-8"))
client = TestClient(app)


def test_tax_single_rounding_golden():
    res = calculate_tax(GOLDEN["tax_case"])
    assert res["subtotal"] == GOLDEN["tax_case"]["expected"]["subtotal"]
    assert res["tax_total"] == GOLDEN["tax_case"]["expected"]["tax_total"]
    assert res["total_amount"] == GOLDEN["tax_case"]["expected"]["total_amount"]
    assert "input_hash" in res


def test_journal_validation_rules():
    bad = validate_journal({
        "as_of": "2026-12-02",
        "period_status": "CLOSED",
        "accounts": [{"id": "a1", "is_postable": False}],
        "lines": [
            {"line_no": 1, "account_id": "a1", "debit": "100.00", "credit": "50.00"},
            {"line_no": 2, "account_id": "missing", "debit": "0.00", "credit": "0.00"},
        ],
    })
    assert bad["valid"] is False
    codes = {e["code"] for e in bad["errors"]}
    assert {"CLOSED_PERIOD", "BOTH_SIDES_NONZERO", "NON_POSTABLE_ACCOUNT", "ZERO_LINE", "UNKNOWN_ACCOUNT", "UNBALANCED"} <= codes


def test_reconcile_bank_golden():
    res = reconcile_bank(GOLDEN["reconcile_case"])
    assert len(res["matches"]) == 2
    assert res["matches"][0]["status"] == "MATCHED"
    assert res["matches"][1]["status"] == "REVIEW"
    assert len(res["unmatched_statement"]) == 1
    assert len(res["unmatched_payments"]) == 0


def test_trial_balance_and_metrics_zero_denominator():
    rep = build_financial_reports(GOLDEN["trial_balance_case"])
    assert rep["trial_balance"]["balanced"] is True
    assert rep["trial_balance"]["total_debit"] == "1000.00"
    assert rep["trial_balance"]["total_credit"] == "1000.00"

    metrics = compute_business_metrics({"as_of": "2026-12-02", "revenue": "0", "cogs": "0"})
    assert metrics["finance"]["dso_days"] == "insufficient_data"
    assert metrics["finance"]["dpo_days"] == "insufficient_data"
    assert metrics["inventory"]["turnover"] == "insufficient_data"


def test_http_service_token_required_and_valid():
    r_unauth = client.post("/v1/tax/calculate", json=GOLDEN["tax_case"])
    assert r_unauth.status_code == 401

    r_ok = client.post(
        "/v1/tax/calculate",
        json=GOLDEN["tax_case"],
        headers={"X-Service-Token": "dev-finance-token"},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["total_amount"] == "66.33"
