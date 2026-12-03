# Manual Steps Checklist (External / Host Actions)

The following items require external accounts, GitHub UI, or host infrastructure outside this repository:

1. Create the GitHub repository and push the `main` branch using `git-push.bat "chore: initial EnterpriseX release"`.
2. Enable GitHub Branch Protection on `main`: require PR reviews, require `CODEOWNERS` review, and require CI status checks (`api-and-migrations`, `finance-py`, `web`, `security-scan`) to pass.
3. Create GitHub Environments (`staging` and `production`) and configure required reviewers on `production` for `deploy.yml` manual approval.
4. Provision a Linux VM with Docker Engine + Docker Compose v2 (for `api`, `finance`, `postgres`, `redis`), point DNS (`api.DOMAIN`), and let Caddy issue Let's Encrypt TLS certificates.
5. Deploy the frontend (`web/`) to **Vercel** with Root Directory `web` and `NEXT_PUBLIC_API_URL` pointing to your live API URL; set `WEB_ORIGIN` on the API to your `https://<project>.vercel.app` URL.
6. Capture CI run evidence, screenshots of the 6 role dashboards, and a short screen-recording demo video for the final submission package.
