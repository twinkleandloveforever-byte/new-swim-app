# Project memory

## Product intent & audience

- Single-file static web app: `index.html` (~410–430 KB, ~5 files total, ~22 MB incl. node_modules) at project root; plain HTML/CSS/vanilla JS, served/built as-is by Vite.
- External integrations referenced in page code: Supabase (data/auth), a weather service, and an email-sending service.
- User/audience preferences come from `.bolt/prompt` (global instructions apply).

## Brand personality & voice

- Not yet inferred.

## Visual design & UX direction

- Page loads Tailwind CSS, lucide icons, and Supabase client from CDN `<script>` tags in `<head>` — avoid adding local equivalents or npm packages for these.
- All visual identity lives inside `index.html`; treat as existing design context, not something to restyle.

## Decisions, constraints & rationale

- **`index.html` is strictly READ-ONLY.** Never open, rewrite, reformat, shorten, split, convert (e.g. to React), or "fix" it. Report anything requiring modification to the user instead.
- Minimal `package.json` exists: `"type": "module"`, `vite` devDependency, scripts `dev: vite --host`, `build: vite build`, `preview: vite preview`. Only dependency is Vite (~5 packages); clean install is reproducible and lockfile matches manifest.
- No `vite.config` unless the dev server cannot start without one; if required, keep minimal with no plugins. Do not create `src/`, React, TypeScript, Tailwind, or PostCSS files.
- If preview is blank/broken: do NOT edit `index.html`; report the first browser-console error verbatim to the user.
- Build verified passing (zero errors, ~200 ms). App startup is clean: renders immediately without network waits, no blocking loops, all network calls (Supabase, weather, email) have error handling and offline fallbacks.
- CDN scripts are render-blocking — if preview can't reach them, page sits blank with zero console errors; retry/reload is the fix (environmental, not a code defect).
- **Secrets exposure (reported to user, unresolved):** Supabase URL, a weather service key, and an email-sending key are hardcoded in `index.html`. Recommended fix: move keys to secure server-side storage (e.g. Supabase edge functions). Never record these values in memory; keep references to secure storage only.

## Open questions & assumptions

- Live rendering of "/" not visually confirmed; user expected to check preview pane and report console errors if blank.
- Assumed no vite config is needed (clean build supports this).
- Whether Supabase auth is actively used is unconfirmed.
- Whether user will approve moving hardcoded keys into server-side functions is pending.