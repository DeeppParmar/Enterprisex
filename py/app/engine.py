from __future__ import annotations

import hashlib
import json
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

Q2 = Decimal("0.01")


def round2(val: Decimal) -> Decimal:
    return val.quantize(Q2, rounding=ROUND_HALF_UP)


def fmt2(val: Decimal) -> str:
    return f"{round2(val):.2f}"


def compute_input_hash(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def validate_journal(payload: dict[str, Any]) -> dict[str, Any]:
    as_of = payload["as_of"]
    period_status = payload["period_status"]
    accounts = {a["id"]: a for a in payload["accounts"]}
    lines = payload["lines"]
    errors: list[dict[str, Any]] = []

    if period_status == "CLOSED":
        errors.append({"line_no": None, "code": "CLOSED_PERIOD", "message": "Fiscal period is closed"})

    total_debit = Decimal("0")
    total_credit = Decimal("0")
    for idx, line in enumerate(lines, start=1):
        line_no = line.get("line_no", idx)
        d = Decimal(str(line.get("debit", "0")))
        c = Decimal(str(line.get("credit", "0")))
        acct_id = line["account_id"]

        if d == 0 and c == 0:
            errors.append({"line_no": line_no, "code": "ZERO_LINE", "message": "Line has zero debit and credit"})
        elif d > 0 and c > 0:
            errors.append({"line_no": line_no, "code": "BOTH_SIDES_NONZERO", "message": "Line cannot have both debit and credit > 0"})

        acct = accounts.get(acct_id)
        if not acct:
            errors.append({"line_no": line_no, "code": "UNKNOWN_ACCOUNT", "message": f"Unknown account {acct_id}"})
        elif not acct.get("is_postable", True):
            errors.append({"line_no": line_no, "code": "NON_POSTABLE_ACCOUNT", "message": f"Account {acct_id} is not postable"})

        total_debit += d
        total_credit += c

    if total_debit != total_credit or total_debit == 0:
        errors.append({
            "line_no": None,
            "code": "UNBALANCED",
            "message": f"Debit {fmt2(total_debit)} != Credit {fmt2(total_credit)}",
        })

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "total_debit": fmt2(total_debit),
        "total_credit": fmt2(total_credit),
        "as_of": as_of,
        "assumptions": {"rounding": "ROUND_HALF_UP", "currency": payload.get("currency", "USD")},
        "input_hash": compute_input_hash(payload),
    }


def calculate_tax(payload: dict[str, Any]) -> dict[str, Any]:
    """Accumulates line taxes unrounded and rounds ONCE per document (ROUND_HALF_UP)."""
    as_of = payload["as_of"]
    tax_codes = {t["id"]: t for t in payload["tax_codes"]}
    unrounded_subtotal = Decimal("0")
    unrounded_tax = Decimal("0")
    out_lines: list[dict[str, str]] = []

    for line in payload["lines"]:
        qty = Decimal(str(line["qty"]))
        unit_price = Decimal(str(line["unit_price"]))
        tc = tax_codes[line["tax_code_id"]]
        rate = Decimal(str(tc["rate"]))
        gross = qty * unit_price

        if tc.get("is_inclusive", False):
            net = gross / (Decimal("1") + rate)
            tax = gross - net
        else:
            net = gross
            tax = net * rate

        unrounded_subtotal += net
        unrounded_tax += tax
        out_lines.append({
            "line_total": fmt2(net),
            "tax_estimate": fmt2(tax),
        })

    subtotal = round2(unrounded_subtotal)
    tax_total = round2(unrounded_tax)
    total_amount = subtotal + tax_total

    return {
        "subtotal": fmt2(subtotal),
        "tax_total": fmt2(tax_total),
        "total_amount": fmt2(total_amount),
        "lines": out_lines,
        "as_of": as_of,
        "assumptions": {"rounding": "ROUND_HALF_UP_ONCE_PER_DOCUMENT"},
        "input_hash": compute_input_hash(payload),
    }


def reconcile_bank(payload: dict[str, Any]) -> dict[str, Any]:
    as_of = payload["as_of"]
    date_window_days = int(payload.get("date_window_days", 3))
    stmt_lines = list(payload["statement_lines"])
    payments = list(payload["payments"])
    used_payments: set[str] = set()
    matches: list[dict[str, Any]] = []
    unmatched_statement: list[dict[str, Any]] = []

    for sl in stmt_lines:
        s_amt = Decimal(str(sl["amount"]))
        s_ref = str(sl["reference"]).strip().lower()
        s_date = date.fromisoformat(sl["txn_date"])

        best_match: dict[str, Any] | None = None
        for p in payments:
            if p["id"] in used_payments:
                continue
            p_amt = Decimal(str(p["amount"]))
            p_ref = str(p.get("reference") or p.get("payment_number", "")).strip().lower()
            p_date = date.fromisoformat(p["payment_date"])
            days_diff = abs((s_date - p_date).days)

            if s_amt == p_amt and s_ref and s_ref == p_ref:
                best_match = {"payment_id": p["id"], "status": "MATCHED", "confidence": "1.00", "reason": "Exact reference and amount"}
                break
            if s_amt == p_amt and days_diff <= date_window_days:
                best_match = {"payment_id": p["id"], "status": "REVIEW", "confidence": "0.80", "reason": f"Amount match within {days_diff}d window"}
            elif best_match is None and s_amt == p_amt and s_ref and p_ref and (s_ref in p_ref or p_ref in s_ref):
                best_match = {"payment_id": p["id"], "status": "REVIEW", "confidence": "0.70", "reason": "Fuzzy reference + exact amount"}

        if best_match:
            used_payments.add(best_match["payment_id"])
            matches.append({"statement_line_id": sl["id"], **best_match})
        else:
            unmatched_statement.append(sl)

    unmatched_payments = [p for p in payments if p["id"] not in used_payments]

    return {
        "matches": matches,
        "unmatched_statement": unmatched_statement,
        "unmatched_payments": unmatched_payments,
        "as_of": as_of,
        "assumptions": {"auto_post": False, "date_window_days": date_window_days},
        "input_hash": compute_input_hash(payload),
    }


def build_financial_reports(payload: dict[str, Any]) -> dict[str, Any]:
    as_of = payload["as_of"]
    accounts = payload["accounts"]  # [{code, name, account_type, debit, credit}]
    tb_rows: list[dict[str, str]] = []
    total_debit = Decimal("0")
    total_credit = Decimal("0")
    revenue = Decimal("0")
    expenses = Decimal("0")
    assets = Decimal("0")
    liabilities = Decimal("0")
    equity = Decimal("0")

    for a in sorted(accounts, key=lambda x: x["code"]):
        d = Decimal(str(a["debit"]))
        c = Decimal(str(a["credit"]))
        total_debit += d
        total_credit += c
        net = d - c
        atype = a["account_type"]
        if atype == "REVENUE":
            revenue += (c - d)
        elif atype == "EXPENSE":
            expenses += (d - c)
        elif atype == "ASSET":
            assets += (d - c)
        elif atype == "LIABILITY":
            liabilities += (c - d)
        elif atype == "EQUITY":
            equity += (c - d)
        tb_rows.append({
            "code": a["code"],
            "name": a["name"],
            "account_type": atype,
            "debit": fmt2(d),
            "credit": fmt2(c),
            "net_balance": fmt2(net),
        })

    net_income = revenue - expenses

    # Aging buckets (0-30, 31-60, 61-90, 90+)
    as_of_date = date.fromisoformat(as_of)
    def bucket_aging(invoices: list[dict[str, Any]]) -> dict[str, str]:
        b = {"0_30": Decimal("0"), "31_60": Decimal("0"), "61_90": Decimal("0"), "90_plus": Decimal("0")}
        for inv in invoices:
            open_amt = Decimal(str(inv["total_amount"])) - Decimal(str(inv.get("paid_amount", "0")))
            if open_amt <= 0:
                continue
            age = (as_of_date - date.fromisoformat(inv["due_date"])).days
            if age <= 30:
                b["0_30"] += open_amt
            elif age <= 60:
                b["31_60"] += open_amt
            elif age <= 90:
                b["61_90"] += open_amt
            else:
                b["90_plus"] += open_amt
        return {k: fmt2(v) for k, v in b.items()}

    return {
        "trial_balance": {
            "rows": tb_rows,
            "total_debit": fmt2(total_debit),
            "total_credit": fmt2(total_credit),
            "balanced": total_debit == total_credit,
        },
        "income_statement": {
            "revenue": fmt2(revenue),
            "expenses": fmt2(expenses),
            "net_income": fmt2(net_income),
        },
        "balance_sheet": {
            "assets": fmt2(assets),
            "liabilities": fmt2(liabilities),
            "equity_plus_net_income": fmt2(equity + net_income),
        },
        "ap_aging": bucket_aging(payload.get("ap_invoices", [])),
        "ar_aging": bucket_aging(payload.get("ar_invoices", [])),
        "as_of": as_of,
        "assumptions": {"rounding": "ROUND_HALF_UP", "excludes_void_and_reversed": True},
        "input_hash": compute_input_hash(payload),
    }


def compute_business_metrics(payload: dict[str, Any]) -> dict[str, Any]:
    as_of = payload["as_of"]
    rev = Decimal(str(payload.get("revenue", "0")))
    exp = Decimal(str(payload.get("expenses", "0")))
    ar = Decimal(str(payload.get("ar_open", "0")))
    ap = Decimal(str(payload.get("ap_open", "0")))
    cogs = Decimal(str(payload.get("cogs", "0")))
    inv_val = Decimal(str(payload.get("inventory_value", "0")))
    po_total = int(payload.get("po_total", 0))
    po_on_time = int(payload.get("po_on_time", 0))
    so_total = int(payload.get("so_total", 0))
    so_fulfilled = int(payload.get("so_fulfilled", 0))

    dso = fmt2((ar / rev) * Decimal("365")) if rev > 0 else "insufficient_data"
    dpo = fmt2((ap / cogs) * Decimal("365")) if cogs > 0 else "insufficient_data"
    inv_turnover = fmt2(cogs / inv_val) if inv_val > 0 and cogs > 0 else "insufficient_data"
    on_time_rate = fmt2((Decimal(po_on_time) / Decimal(po_total)) * Decimal("100")) if po_total > 0 else "insufficient_data"
    fulfilment_rate = fmt2((Decimal(so_fulfilled) / Decimal(so_total)) * Decimal("100")) if so_total > 0 else "insufficient_data"

    return {
        "finance": {
            "revenue": fmt2(rev),
            "expenses": fmt2(exp),
            "net_margin": fmt2(rev - exp),
            "dso_days": dso,
            "dpo_days": dpo,
        },
        "inventory": {
            "valuation": fmt2(inv_val),
            "turnover": inv_turnover,
        },
        "procurement": {
            "on_time_receipt_pct": on_time_rate,
        },
        "sales": {
            "fulfilment_pct": fulfilment_rate,
        },
        "as_of": as_of,
        "assumptions": {
            "dso_formula": "(ar_open / revenue) * 365",
            "dpo_formula": "(ap_open / cogs) * 365",
            "zero_denominator": "insufficient_data",
        },
        "input_hash": compute_input_hash(payload),
    }
