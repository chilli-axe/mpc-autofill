## MPC Autofill Dev Guide

Pre-commit hooks:

- We use pre-commit hooks for enforcing type checks and code styling: https://pre-commit.com/
- Ruff lints Python, sorts imports and formats code. Run `pre-commit run ruff --all-files` followed by `pre-commit run ruff-format --all-files`.
- Each TypeScript project has its own ESLint hook. Run `npm ci` in each project you edit (`frontend`, `github-release-reverse-proxy`, `image-cdn`, or `schemas`).
- CI runs ESLint across each changed project and the other hooks across the entire codebase.
- Install [uv](https://docs.astral.sh/uv/getting-started/installation/) for Python development and hooks.
- Install hooks with `uv tool install --python 3.13 pre-commit` then `pre-commit install`.
- The hooks are configured to write changes to files which fail the hooks. The standard workflow is:
  - Attempt to commit some staged changes
  - Styling hooks fail and write the fixes to some files
  - Stage the styling fixes and attempt to commit again

`/schemas`:

- MPC Autofill defines cross-domain data structures in JSON schemas and uses Quicktype to generate Python and TypeScript code for them.
- The JSON schema files are the authority on these data structures, and generated code must not be modified by hand.
- Generate code for JSON schemas: `npm run build`

`/frontend`:

- The frontend is a standard Next.js application (statically generated):
  - Requires Node `22.15` as of August 2026 - authority is frontend GitHub Actions
  - Install dependencies: `npm install`
  - Run the dev server: `npm run dev`
  - Run the tests:
    - Unit tests: `npm run test`
    - Playwright (end-to-end) tests: `npm run test-e2e`
    - Update snapshots for each of the above: `test-update-snapshot`, `test-e2e-update-snapshot`
  - Build frontend assets: `npm run build`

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
  - Install dependencies: `npm install`
  - Run the dev server: `npm run dev`
  - Run the tests: `npm run test`
