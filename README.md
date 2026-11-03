# Prompt2App frontend

Run the Spring backend on port 8080 and start the frontend in this directory.

```sh
npm ci
npm run dev
```

Vite serves the app on port 5173 and proxies /api to Spring. Set PROMPT2APP_BACKEND before starting Vite to change the proxy destination. For a production build, route /api to Spring on the same origin and disable response buffering for /api/chat/stream. A separate API origin can be set with VITE_API_BASE_URL at build time if the server allows the frontend origin.

## Verification

- Run `npm run test:contracts` with Node 22.18 or later. The contract tests need no installed dependencies.
- Run `npm test` after installation for React hook tests covering delayed persistence, duplicate submissions, viewer access and Stop.
- Run `npx tsc -p tsconfig.app.json --noEmit` and `npm run build` for the full frontend.

## Chat and project files

The UI loads the current user's history from GET /api/projects/{id}/chat. A new prompt sends only message and projectId to POST /api/chat/stream. Spring sends raw tagged text in SSE data records. After EOF the UI checks history for the new pair up to five times, with a ten-second deadline. A timeout displays a warning and never automatically resubmits a prompt.

Stop aborts the browser request. The server decides whether a cancelled turn is persisted. The send guard is local to the open project view.

The files endpoint returns a flat array. File contents come from GET /api/projects/{id}/files/{path}. Spring's wildcard captures a leading slash while stored paths are relative. The backend must strip the leading slash before lookup. Until then, the code panel labels any fallback from a previous FILE_EDIT event. Files never generated in this user's chat have no fallback.

## Preview and repair

Run Preview calls POST /api/projects/{id}/deploy. Each project and account has its own saved preview URL and tabs. The preview must use a separate origin. To relay runtime errors, the deployed starter template must load the supplied public/error-catcher.js in its own page. A parent app cannot inject this into a cross-origin iframe.

Fix issues sends the displayed error as a regular prompt after a click. The UI renders stored BUILD_ERROR, RUNTIME_ERROR and REPAIR events when present. Automatic repair requires backend orchestration. The UI does not query token analytics or send previous messages to the model.
