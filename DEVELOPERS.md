## MPC Autofill Dev Guide

JavaScript and TypeScript projects:

- Use Node.js 22.15 or later in the 22.x series and run `corepack enable pnpm` once. Each project pins its pnpm version in `package.json`.
- Run `pnpm install --frozen-lockfile` in each project you work on (`frontend`, `image-cdn`, `github-release-reverse-proxy`, `cloudflare-static-site`, or `schemas`).
- After editing dependencies, run `pnpm install` in that directory and commit its updated `pnpm-lock.yaml`.

Pre-commit hooks:

- We use pre-commit hooks for enforcing type checks and code styling: https://pre-commit.com/
- Run `pnpm install --frozen-lockfile` at the repository root for Oxlint and Oxfmt. Run `pnpm lint` and `pnpm exec oxfmt --check` there to check the whole repository.
- Install [uv](https://docs.astral.sh/uv/getting-started/installation/) for Python development and hooks.
- Install hooks with `uv tool install --python 3.13 pre-commit` then `pre-commit install`.
- The hooks are configured to write changes to files which fail the hooks. The standard workflow is:
  - Attempt to commit some staged changes
  - Styling hooks fail and write the fixes to some files
  - Stage the styling fixes and attempt to commit again

`/schemas`:

- MPC Autofill defines cross-domain data structures in JSON schemas and uses Quicktype to generate Python and TypeScript code for them.
- The JSON schema files are the authority on these data structures, and generated code must not be modified by hand.
- Generate code for JSON schemas: `pnpm run build`

`/frontend`:

- The frontend is a standard Next.js application (statically generated):
  - Run the dev server: `pnpm run dev`
  - Run the tests:
    - Unit tests: `pnpm run test`
    - Playwright (end-to-end) tests: `pnpm run test-e2e`
    - Update snapshots for each of the above: `test-update-snapshot`, `test-e2e-update-snapshot`
  - Build frontend assets: `pnpm run build`

`/MPCAutofill`:

- Sync dependencies: `uv sync --locked`
- Check types: `uv run --locked ty check`
- Run the dev server: `uv run --locked python manage.py runserver`
- Run migrations: `uv run --locked python manage.py migrate`
- Generate a migration: `uv run --locked python manage.py makemigrations`
- Run tests: `uv run --locked python -m pytest` (requires Docker for PostgreSQL test containers)

`/desktop-tool`:

- Sync dependencies: `uv sync --locked`
- Check types: `uv run --locked ty check`
- Run the CLI: `uv run --locked python autofill.py`
- Run tests: `uv run --locked python -m pytest`
- Build a standalone executable: `uv run --locked --no-dev --group build python -m nuitka autofill.py`

`/image-cdn`:

- The image CDN is a TypeScript-based Cloudflare Worker:
  - Run the dev server: `pnpm run dev`
  - Run the tests: `pnpm run test`
