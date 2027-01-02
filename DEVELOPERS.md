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

- For Windows x64 builds, run `go run github.com/akavel/rsrc@v0.10.2 -arch amd64 -ico favicon.ico -o icon_windows_amd64.syso` before building to include the application icon.
- Build a standalone executable with `go build -ldflags="-s -w" .`.
- Run the CLI with `go run .` to discover XML files in the current working directory. Pass files in order with `go run . first.xml second.xml`. Add `-d /path/to/orders` to include all XML files in that directory after the named files, in filename order.
- Interactive mode is the default. Use `-i` or `--interactive` to request it explicitly. Supplying a browser, site, auto-save or image post-processing flag skips that question.
- For unattended guest projects, run `go run . --non-interactive --no-auto-save orders.xml`. Supply files or `-d`. Oversized orders split automatically at 612 cards. The tool prints editable review links without opening a browser. Keep these links private.
- Use `--mode new`, `--mode append` or `--mode continue` for every resulting project. Append and continue require interactive sign-in and selection of a saved project.
- Use `--split-size 400` to cap every project at 400 cards, or `--splits 600,400` for exact sizes in order. Exact sizes must total the card count of a single group after combining. Each size must be between 1 and 612.
- Add `--json` to write a single JSON object to stdout. For example, `go run . --non-interactive --no-auto-save --json orders.xml | jq -r '.projects[].review_url'` extracts the editable links. Prompts and logs use stderr. JSON output does not change interactivity.
- The `projects` array follows execution order. Each entry contains `name`, `mode`, `quantity` (including existing cards when appending), `stock`, `foil`, `review_url` and `skipped_images`. Check for skipped images even on successful runs. Run errors add a top-level `error` and preserve any projects that reached review. Flag parsing errors go directly to stderr.
- Run offline tests with `go test -race ./...`.
- Run the local browser session test with `MPC_TEST_BROWSER=chrome go test -count=1 -run TestBrowserSession ./internal/site/printing`. Use `firefox`, `edge`, `brave` or [`safari` on macOS](desktop-tool/readme.md#safari-on-macos) to test another installed browser. The Safari test uses a local sign-in form and dummy credentials.
- Run `MPC_TEST_CDN=1 go test -count=1 -run TestLiveCDN ./internal/images` to check the public Simple Cube original and its 300 DPI JPEG.
- Run `MPC_TEST_PRINTING=1 go test -count=1 -timeout 40m -run TestLiveGuestProjects ./internal/site/printing` to create **12 live guest projects** with the repository test images. This opens Chrome by default (override with `MPC_TEST_BROWSER`), checks the review pages and reads back both faces. It does not place orders. To limit the run to one case, use e.g. `-run 'TestLiveGuestProjects/MakePlayingCards/shared'`. Keep review URLs private because anyone with the link can edit the project.

`/image-cdn`:

- The image CDN is a TypeScript-based Cloudflare Worker:
  - Run the dev server: `pnpm run dev`
  - Run the tests: `pnpm run test`
