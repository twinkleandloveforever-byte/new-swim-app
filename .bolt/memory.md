# Project memory

## Product intent & audience

- Single-file static web app: `index.html` (~410 KB) at project root containing plain HTML, CSS, and vanilla JavaScript.
- No framework, no build-time transformation of the app code; Vite serves/builds it as-is.
- Audience/user preferences come from `.bolt/prompt` (global instructions apply).

## Brand personality & voice

- Not yet inferred.

## Visual design & UX direction

- Page loads Tailwind CSS, lucide icons, and Supabase client from CDN `<script>` tags — avoid adding local equivalents or npm packages for these.
- Visual identity lives entirely inside `index.html`; treat it as existing design context, not something to restyle.

## Decisions, constraints & rationale

- **`index.html` is strictly READ-ONLY.** Never open, rewrite, reformat, shorten, split, convert (e.g. to React), or "fix" it. Any step that appears to require modifying it must be stopped and reported to the user instead.
- Minimal `package.json` created (was missing): `"type": "module"`, `vite` as devDependency, scripts `dev: vite --host`, `build: vite build`, `preview: vite preview`.
- No `vite.config` unless the dev server cannot start without one; if required, keep it minimal with no plugins.
- Do not create `src/`, React, TypeScript, Tailwind, or PostCSS files.
- If the preview is blank/broken: do NOT edit `index.html`; report the first browser-console error verbatim to the user.
- Supabase is used via CDN — implies backend/auth integration may exist in the page; preserve any such references. Never record tokens, keys, or credentials in this memory.
- Build was verified passing with zero errors; missing-`package.json` startup error was resolved by step 2 above.

## Open questions & assumptions

- Live rendering of "/" has not been visually confirmed (no browser access in that turn); user is expected to check the preview pane and report console errors if blank.
- Assumed no vite config is needed (build passed cleanly, supporting this assumption).
- Purpose/audience of the app and whether Supabase auth is actively used remain unconfirmed.