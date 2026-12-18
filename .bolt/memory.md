# Project memory

## Product intent & audience

- Project is a static HTML site; goal so far is only to get a dev server and live preview running.
- Owner enforces strict constraints: only build/config files may change; existing source files must remain untouched.

## Brand personality & voice

- No brand or content context inferred yet.

## Visual design & UX direction

- No visual design context inferred yet; entry page content not inspected.

## Decisions, constraints & rationale

- User constraint: dev tooling may only touch `package.json` / `package-lock.json`; no edits to HTML/CSS/JS, no renames of variables, IDs, paths, or logic.
- Entry file is `original.html.html` — no `index.html` exists. Rather than rename or copy it, the dev script serves it at the site root.
- Chosen approach: dependency-free static server using Node's built-in `http` module in the `dev` script, avoiding `npm install` and lockfile churn.
- Server verified: serves the page with correct content type at `/`, returns 404 for unknown paths.
- Renaming to `index.html` was offered as a separate explicit change; not yet approved.

## Open questions & assumptions

- Assume the site is fully static (no build step); confirm if a bundler is later needed.
- Whether the user wants the entry file renamed to `index.html` for convention.
- Nothing is known yet about the site's actual content, purpose, or audience.