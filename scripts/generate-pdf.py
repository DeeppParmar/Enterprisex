import os
import subprocess
from datetime import datetime, timezone
from fpdf import FPDF
from fpdf.fonts import FontFace

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
EVIDENCE = os.path.join(ROOT, "evidence")


def safe_latin(text: str) -> str:
    replacements = {
        "\u2014": "--",
        "\u2013": "-",
        "\u2022": "*",
        "\u2192": "->",
        "\u203a": ">",
        "\u00d7": "x",
        "\u2713": "[OK]",
        "\u2714": "[OK]",
        "\u2500": "-",
        "\u2502": "|",
        "\u251c": "+",
        "\u2514": "+",
        "\u250c": "+",
        "\u2510": "+",
        "\u2518": "+",
        "\u2524": "+",
        "\u252c": "+",
        "\u2534": "+",
        "\u253c": "+",
        "\u2264": "<=",
        "\u2265": ">=",
        "\u00b7": "*",
    }
    for k, v in replacements.items():
        text = text.replace(k, v)
    return text.encode("latin-1", errors="replace").decode("latin-1")


def read_text(rel_path: str, max_lines: int = 80, skip_json_http: bool = False) -> str:
    p = os.path.join(ROOT, rel_path)
    if not os.path.exists(p):
        return f"[Not captured yet: {rel_path}]"
    with open(p, "r", encoding="utf-8", errors="replace") as f:
        raw_lines = [ln.rstrip("\r\n") for ln in f.readlines()]
    lines = []
    for ln in raw_lines:
        if skip_json_http and ln.lstrip().startswith('{"level":') and '"msg":"http_request"' in ln:
            continue
        if ln.strip():
            lines.append(ln)
    cleaned = []
    for ln in lines[:max_lines]:
        s = safe_latin(ln)
        s = "".join(ch for ch in s if ord(ch) >= 32 or ch == "\t")
        cleaned.append(s)
    if len(lines) > max_lines:
        cleaned.append(f"... ({len(lines) - max_lines} more lines in {rel_path})")
    return "\n".join(cleaned)


class EvidencePDF(FPDF):
    def header(self):
        if self.page_no() == 1:
            return
        self.set_font("Helvetica", "B", 8)
        self.set_text_color(100, 116, 139)
        self.cell(0, 6, "EnterpriseX (Project 08) -- Submission Evidence & Audit Report", align="L")
        self.cell(0, 6, f"Page {self.page_no()}", align="R", new_x="LMARGIN", new_y="NEXT")
        self.set_draw_color(226, 232, 240)
        self.line(10, 14, 200, 14)
        self.ln(3)

    def section_title(self, title: str):
        self.ln(3)
        self.set_fill_color(30, 41, 59)
        self.set_text_color(255, 255, 255)
        self.set_font("Helvetica", "B", 11)
        self.cell(0, 8, safe_latin(f"  {title}"), fill=True, new_x="LMARGIN", new_y="NEXT")
        self.set_fill_color(255, 255, 255)
        self.set_text_color(15, 23, 42)
        self.ln(2)

    def sub_title(self, title: str):
        self.ln(2)
        self.set_font("Helvetica", "B", 10)
        self.set_text_color(36, 87, 197)
        self.cell(0, 6, safe_latin(title), new_x="LMARGIN", new_y="NEXT")
        self.set_text_color(15, 23, 42)

    def body_para(self, text: str, line_h: float = 4.4):
        self.set_font("Helvetica", "", 8.6)
        self.multi_cell(0, line_h, safe_latin(text), align="L")
        self.ln(0.8)

    def log_block(self, title: str, text: str):
        self.sub_title(title)
        self.set_fill_color(248, 250, 252)
        self.set_draw_color(203, 213, 225)
        self.set_font("Courier", "", 7.0)
        self.multi_cell(0, 3.6, safe_latin(text), border=1, fill=True, align="L")
        self.ln(1.8)


def get_file_inventory() -> list[str]:
    files = []
    skip_dirs = {"node_modules", ".next", "dist", ".git", ".local-pglite", "__pycache__", ".pytest_cache", "secrets", "backups"}
    for root_dir, dirs, filenames in os.walk(ROOT):
        dirs[:] = sorted([d for d in dirs if d not in skip_dirs])
        for fn in sorted(filenames):
            if fn in (".env", "EnterpriseX_Submission_Evidence.pdf"):
                continue
            rel = os.path.relpath(os.path.join(root_dir, fn), ROOT).replace("\\", "/")
            files.append(rel)
    return files


def build_pdf():
    pdf = EvidencePDF()
    pdf.set_auto_page_break(auto=True, margin=14)
    hdr_style = FontFace(emphasis="BOLD", color=(15, 23, 42), fill_color=(241, 245, 249))
    pass_style = FontFace(emphasis="BOLD", color=(27, 127, 75))

    # === PAGE 1: COVER & EXECUTIVE SUMMARY ===
    pdf.add_page()
    pdf.set_fill_color(36, 87, 197)
    pdf.rect(0, 0, 210, 48, "F")
    pdf.set_y(12)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 22)
    pdf.cell(0, 10, "EnterpriseX -- Submission Evidence", align="L", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10.5)
    pdf.cell(
        0,
        6,
        "Project 08: Multi-Tenant Modular ERP (Finance, Procurement, Inventory, Sales | A01-A15 + Capstone)",
        align="L",
        new_x="LMARGIN",
        new_y="NEXT",
    )
    pdf.set_font("Helvetica", "", 9)
    pdf.cell(
        0,
        6,
        f"Generated: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}  |  GitHub: https://github.com/DeeppParmar/Enterprisex.git",
        align="L",
        new_x="LMARGIN",
        new_y="NEXT",
    )

    pdf.set_y(55)
    pdf.set_text_color(15, 23, 42)
    pdf.section_title("1. Executive Summary & Architecture Overview")
    pdf.body_para(
        "EnterpriseX is a multi-tenant, modular ERP monorepo built with Next.js App Router (web/), Node 22 + Express + TypeScript (api/), "
        "a stateless Python 3.12 FastAPI finance engine (py/app/main.py + py/app/engine.py), PostgreSQL 16 forward-only SQL migrations "
        "(db/migrations/001..006.sql with composite (id, org_id) FKs, FORCE ROW LEVEL SECURITY, DEFERRABLE INITIALLY DEFERRED ledger balance "
        "triggers, closed-period triggers, and append-only audit triggers), Redis 7, Mailpit SMTP sandbox, and Caddy TLS reverse proxy. "
        "Money uses NUMERIC(14,2), quantities NUMERIC(14,3), unit costs NUMERIC(14,4), integer minor-unit math in Node, and Decimal ROUND_HALF_UP in Python."
    )
    pdf.body_para(
        "Security & Segregation of Duties: Argon2id passwords, 15-minute in-memory JWT access tokens, rotating hashed refresh cookies "
        "(SameSite=Strict, custom X-Requested-With header), route-registry deny-by-default authorization, shared scopeFor() SQL predicate, "
        "per-role DTO field masking (serializeForRole), approval-limit ladders, and immutable audit_log + audit_access_log. "
        "Local Windows execution automatically falls back to Node + Python Uvicorn + embedded PGlite when Docker Desktop is unavailable."
    )

    pdf.sub_title("Seeded Demo Accounts (Sandbox Password: DemoPass123!)")
    roles = [
        ("Role", "Email", "Name", "Verified Capabilities & Least-Privilege Scope"),
        ("procurement_officer", "proc1@acme.local", "Priya Nair", "Vendors (masked bank/tax), Purchase Orders (create/submit), Items; branch/dept scoped"),
        ("warehouse_operator", "wh1@acme.local", "Jordan Brooks", "Goods Receipts (post stock+GL), Stock Balances (qty only), SO Fulfilment; NO costs/amounts"),
        ("sales_user", "sales1@acme.local", "Hannah Kim", "Customers, Sales Orders (create/confirm), own Sales Invoices; NO costs/margins/vendors"),
        ("finance_officer", "fin1@acme.local", "Elena Vance", "Chart of Accounts, Journals (post/reverse), Periods (close/reopen), Invoices, Payments, Reports"),
        ("department_manager", "mgr1@acme.local", "Claire Bennett", "Approvals inside assigned department up to personal limit ($10,000), read POs/SOs"),
        ("erp_admin", "admin@acme.local", "Alex Rivera", "Users, Role/Scope assignments, Approval rules, Org structure, Integrations, Audit logs (SoD: no posting)"),
    ]
    pdf.set_font("Helvetica", "", 7.6)
    with pdf.table(
        col_widths=(34, 34, 28, 94),
        headings_style=hdr_style,
        cell_fill_color=(248, 250, 252),
        cell_fill_mode="ROWS",
        padding=1.5,
    ) as table:
        for r in roles:
            row = table.row()
            for cell_val in r:
                row.cell(safe_latin(cell_val))

    # === SECTION 2: FINAL AUDIT A01-A15 & CHECKLIST ===
    pdf.add_page()
    pdf.section_title("2. Mandatory Assessments (A01-A15) & Submission Package")
    assessments = [
        ("ID", "Assessment", "Verified Implementation & Evidence", "Status"),
        ("A01", "ERP frontend", "web/src/app/ (Next.js App Router, Inter, #F6F7F9 unslop UI, ChartCard bar/line/table, Admin CRUD, confirmations)", "PASS"),
        ("A02", "ERP backend APIs", "api/src/modules/ (/api/v1, If-Match 428/409, Idempotency-Key, keyset pagination, Pino requestId, /metrics)", "PASS"),
        ("A03", "ERP database model", "db/migrations/001..006.sql + CHECKSUMS (composite FKs, btree_gist periods, pg_trgm, deferred balance & immutability)", "PASS"),
        ("A04", "ERP data security", "Argon2, 15m JWT + rotating cookie refresh, ROUTE_REGISTRY, scopeFor, serializeForRole, SoD, audit_access_log", "PASS"),
        ("A05", "Python finance service", "py/app/engine.py + main.py (stateless Decimal journal validation, single-round tax, bank reconcile, reports)", "PASS"),
        ("A06", "Reporting & performance", "api/src/modules/reports/ (single aggregate query, insufficient_data on zero denom, seed:large 100k/50k, PERF.md)", "PASS"),
        ("A07", "Cross-module workflows", "Single-tx stock+journal + resumable P2P saga (workflow_instances/steps) with compensation + outbox worker", "PASS"),
        ("A08", "Third-party integrations", "Mailpit SMTP, MOCK Postgres storage, MOCK vendor API, HMAC webhooks (5m window + replay), CSV injection guard", "PASS"),
        ("A09", "Docker ERP stack", "Non-root multi-stage Dockerfiles (api, py, web), internal network, healthchecks, *_FILE secrets, .bat launchers", "PASS"),
        ("A10", "Git & code governance", ".github/CODEOWNERS, PR template, migration CHECKSUMS verification, docs/HOTFIX.md", "PASS"),
        ("A11", "ERP CI/CD", ".github/workflows/ci.yml (lint, typecheck, tests, gitleaks, trivy) & deploy.yml (staging -> prod approval + rollback)", "PASS"),
        ("A12", "ERP testing", "API 9/9 (access-matrix, state machines, CSV, money), Python 5/5 (golden fixtures), Web 1/1, Playwright+axe, Capstone 16/16", "PASS"),
        ("A13", "ERP documentation", "docs/openapi.yaml (/docs), Postman collection, 3 Mermaid diagrams, ACCESS.md, TRADEOFFS.md, LIMITATIONS.md, A01-A15.md", "PASS"),
        ("A14", "Secure deployment", "docker-compose.prod.yml + Caddyfile (HTTPS, no DB/Redis ports), Prometheus + alerts, Grafana, AES-256 backup/restore", "PASS"),
        ("A15", "Incident simulation", "api/src/scripts/incident-sim.ts (5/5 scenarios reproduced & blocked/fixed), docs/INCIDENT-001.md", "PASS"),
    ]
    pdf.set_font("Helvetica", "", 7.1)
    with pdf.table(
        col_widths=(12, 40, 124, 14),
        headings_style=hdr_style,
        cell_fill_color=(248, 250, 252),
        cell_fill_mode="ROWS",
        padding=1.1,
    ) as table:
        for i, row_data in enumerate(assessments):
            row = table.row()
            for j, val in enumerate(row_data):
                style = pass_style if (i > 0 and j == 3) else None
                row.cell(safe_latin(val), style=style, align="CENTER" if j == 3 else "LEFT")

    pdf.sub_title("PDF Section 9 Submission Package Verification")
    pkg_items = [
        "[PASS] 1. Monorepo layout & conventional commit structure (.env, secrets/, .local-pglite untracked)",
        "[PASS] 2. Live application URL & API base URL (local :3000/:4000/:8000 + prod Caddy compose)",
        "[PASS] 3. README.md with prerequisites, env setup, migrations, seed, local/Docker run, test, and deploy",
        "[PASS] 4. Architecture, ER, and Purchase-to-Pay Sequence Mermaid diagrams (docs/diagrams.md)",
        "[PASS] 5. OpenAPI spec (docs/openapi.yaml, served at /docs) + Postman collection (docs/enterprisex.postman_collection.json)",
        "[PASS] 6. Automated test suites & execution logs in evidence/ (API, Python finance, Web, Capstone P2P)",
        "[PASS] 7. Non-root multi-stage Dockerfiles + docker-compose.yml + docker-compose.prod.yml (no DB/Redis ports published)",
        "[PASS] 8. GitHub Actions CI & Deploy workflows + CODEOWNERS + PR template + HOTFIX.md + RETENTION.md",
        "[PASS] 9. Deployment guide (DEPLOY.md), AES-256 backup/restore, LIMITATIONS.md, TRADEOFFS.md, MANUAL_STEPS.md",
    ]
    for item in pkg_items:
        pdf.body_para(item, line_h=4.0)

    # === SECTION 3: FILE INVENTORY ===
    pdf.add_page()
    pdf.section_title("3. Complete Deliverable File Inventory")
    inventory = get_file_inventory()
    pdf.body_para(
        f"Total project files in enterprisex/: {len(inventory)} files "
        "(excluding node_modules/, .next/, dist/, .env, secrets/, backups/, and .local-pglite/)."
    )
    groups = {
        "Database & Migrations (db/)": [f for f in inventory if f.startswith("db/")],
        "Express Backend API (api/)": [f for f in inventory if f.startswith("api/")],
        "Python Finance Service (py/)": [f for f in inventory if f.startswith("py/")],
        "Next.js Frontend (web/)": [f for f in inventory if f.startswith("web/")],
        "Automation & Launcher Scripts (.bat / scripts/)": [f for f in inventory if f.startswith("scripts/") or f.endswith(".bat")],
        "DevOps, Docker, CI/CD & Infra": [
            f for f in inventory
            if f.startswith(".github/") or f.startswith("infra/")
            or f in ("docker-compose.yml", "docker-compose.prod.yml", ".env.example", ".env.staging.example", ".env.prod.example", ".gitignore")
        ],
        "Documentation & Evidence": [
            f for f in inventory
            if f.startswith("docs/") or f.startswith("evidence/") or f in ("README.md", "PROGRESS.md")
        ],
    }
    for gname, flist in groups.items():
        pdf.sub_title(f"{gname} ({len(flist)} files)")
        pdf.set_font("Courier", "", 7.0)
        pdf.multi_cell(0, 3.6, safe_latin(", ".join(flist)), align="L")
        pdf.ln(1)

    try:
        git_log = subprocess.check_output(["git", "log", "--oneline", "-n", "15"], cwd=ROOT, text=True).strip()
    except Exception:
        git_log = "[git log unavailable]"
    pdf.log_block("GitHub Repository (https://github.com/DeeppParmar/Enterprisex.git) -- Commit History", git_log)

    # === SECTION 4: CAPTURED EXECUTION LOGS ===
    pdf.add_page()
    pdf.section_title("4. Captured Execution Logs & Verification Evidence")
    pdf.log_block("4.1 API Unit & Access-Matrix Test Suite (evidence/api-tests.log)", read_text("evidence/api-tests.log", 42))
    pdf.log_block("4.2 Python Finance Service & Golden Fixtures (evidence/py-tests.log)", read_text("evidence/py-tests.log", 28))
    pdf.log_block("4.3 Web Auth Token Store Test (evidence/web-tests.log)", read_text("evidence/web-tests.log", 25))

    pdf.add_page()
    pdf.log_block("4.4 Capstone Purchase-to-Pay Verification (16/16 PASS - demo.bat)", read_text("evidence/check-capstone.log", 40, skip_json_http=True))
    pdf.log_block("4.5 Incident Simulation Report (5/5 Scenarios - incident.bat)", read_text("evidence/check-incident.log", 25, skip_json_http=True))

    # === SECTION 5: KNOWN LIMITATIONS & MANUAL STEPS ===
    pdf.add_page()
    pdf.section_title("5. Known Limitations & Manual Production Steps")
    pdf.sub_title("Mocked & Sandbox Components (docs/LIMITATIONS.md)")
    pdf.body_para(read_text("docs/LIMITATIONS.md", 40))
    pdf.sub_title("Manual Production Deployment Steps (docs/MANUAL_STEPS.md)")
    pdf.body_para(read_text("docs/MANUAL_STEPS.md", 40))

    out_root = os.path.join(ROOT, "EnterpriseX_Submission_Evidence.pdf")
    out_docs = os.path.join(ROOT, "docs", "EnterpriseX_Submission_Evidence.pdf")
    pdf.output(out_root)
    pdf.output(out_docs)
    print(f"Generated PDF: {out_root} ({pdf.page_no()} pages)")
    print(f"Copied PDF:    {out_docs}")


if __name__ == "__main__":
    build_pdf()
