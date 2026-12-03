# Hotfix & Migration Sequencing Guide

1. Branch from `main`: `git checkout -b hotfix/<short-slug>`.
2. Reproduce with a failing unit/integration test first.
3. Never edit merged files in `db/migrations/`; add a new forward-only migration and update `db/migrations/CHECKSUMS`.
4. Run `test.bat` and `check.bat` locally.
5. Open PR with `CODEOWNERS` review -> CI passes -> merge -> `deploy.yml` runs backup -> migrate -> staging -> manual approval -> prod.
