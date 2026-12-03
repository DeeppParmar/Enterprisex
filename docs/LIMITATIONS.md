# Known Limitations & Mocked Services

Per PDF Section 6, all mocked or sandboxed components are explicitly labeled `MOCK`:

1. **MOCK Vendor EDI / API (`mock_vendor_api`)**: Outbound PO transmissions (`POST /api/v1/integrations/purchase-orders/:id/transmit`) and worker delivery (`vendor.po.transmit`) sign payloads with HMAC-SHA256 and log/simulate transmission instead of calling an external partner endpoint. Inbound webhooks (`/api/v1/webhooks/vendor`) are real HMAC-verified endpoints driven by test scripts.
2. **MOCK Document Storage (`StorageProvider`)**: Uploaded documents (<=5 MB) are stored as `BYTEA` in PostgreSQL `documents` with SHA-256 verification and a stubbed virus scan (`scan_status = 'MOCK_CLEAN'`), rather than an external S3/ClamAV pipeline.
3. **Email Sandbox (`Mailpit`)**: Outbound approval and PO emails are delivered to the local Mailpit SMTP container (`mailpit:1025`, UI at `:8025`), not a production SMTP relay.
4. **Admin Configuration Scope**: Chart of accounts import, tax codes, and field policies are configured via API and seed data rather than dedicated bulk-import UI screens.
5. **Synthetic Data Only**: All seeded vendors, customers, tax IDs, and bank accounts are synthetic; no real payment rails or PII are used.
