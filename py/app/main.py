import os
from pathlib import Path
from typing import Any
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, ConfigDict

from app.engine import (
    build_financial_reports,
    calculate_tax,
    compute_business_metrics,
    reconcile_bank,
    validate_journal,
)

app = FastAPI(title="EnterpriseX Finance Service", version="1.0.0")


def _load_service_token() -> str:
    token_file = os.getenv("FINANCE_SERVICE_TOKEN_FILE")
    if token_file and Path(token_file).exists():
        return Path(token_file).read_text(encoding="utf-8").strip()
    return os.getenv("FINANCE_SERVICE_TOKEN", "dev-finance-token")


def verify_service_token(x_service_token: str | None = Header(default=None)) -> None:
    expected = _load_service_token()
    if not x_service_token or x_service_token != expected:
        raise HTTPException(status_code=401, detail="Invalid service token")


class StrictPayload(BaseModel):
    model_config = ConfigDict(extra="allow")
    as_of: str


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/ready")
def ready() -> dict[str, str]:
    return {"status": "ready"}


@app.post("/v1/journals/validate", dependencies=[Depends(verify_service_token)])
def api_validate_journal(payload: StrictPayload) -> dict[str, Any]:
    return validate_journal(payload.model_dump())


@app.post("/v1/tax/calculate", dependencies=[Depends(verify_service_token)])
def api_calculate_tax(payload: StrictPayload) -> dict[str, Any]:
    return calculate_tax(payload.model_dump())


@app.post("/v1/reconcile/bank", dependencies=[Depends(verify_service_token)])
def api_reconcile_bank(payload: StrictPayload) -> dict[str, Any]:
    return reconcile_bank(payload.model_dump())


@app.post("/v1/reports/financial", dependencies=[Depends(verify_service_token)])
def api_financial_reports(payload: StrictPayload) -> dict[str, Any]:
    return build_financial_reports(payload.model_dump())


@app.post("/v1/reports/metrics", dependencies=[Depends(verify_service_token)])
def api_business_metrics(payload: StrictPayload) -> dict[str, Any]:
    return compute_business_metrics(payload.model_dump())
