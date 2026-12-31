# Prompt2App Frontend

The React workspace for [Prompt2App](https://github.com/shubhgaur37/Prompt2App), an AI-assisted application builder with live Kubernetes previews.

Users can generate and edit React applications through chat, inspect the generated files, collaborate on projects and preview the running app.

[Backend repository](https://github.com/shubhgaur37/Prompt2App) · [Interactive system architecture](https://shubhgaur37.github.io/Prompt2App/)

## Features

- **Real-time AI streaming** — Server-Sent Events (SSE) deliver model responses, tool activity and generated file changes incrementally. The UI renders code as it arrives and shows generation, saving, building and repair progress.
- **Live code workspace** — Navigate the project file tree, inspect generated code with syntax highlighting and download the complete source as a ZIP.
- **Interactive application preview** — Run generated apps in separate Kubernetes preview environments. Vite uses WebSockets for Hot Module Replacement (HMR), so compatible source changes appear without a full page reload.
- **Automatic build recovery** — Surface compiler diagnostics and automatic repair attempts within the same chat interaction. Browser runtime errors appear in a draggable issues panel with occurrence counts, stack traces and a **Fix issues** action.
- **Preview lifecycle management** — Discover active previews through status polling, display inactivity expiry and redeploy projects from saved files.
- **Reliable chat state** — Reconcile streamed responses with persisted chat history, guard against duplicate submissions and support cancellation during generation.
- **Project collaboration** — Authenticate with JWT, manage project membership and roles, and disable editing and preview controls when access is revoked.

## Tech stack

| Technology | Purpose |
| --- | --- |
| React 18 and TypeScript | Workspace UI and typed frontend logic |
| Vite | Local development and production builds |
| Tailwind CSS, shadcn/ui and Radix UI | Styling and accessible UI primitives |
| React Router | Client-side navigation |
| CodeMirror | Source code viewing |
| Vitest and Testing Library | Regression tests |
| Nginx | Serving the production frontend bundle |

## Getting started

### Run the complete application

The backend startup script starts the supporting services, builds this frontend and configures the preview infrastructure.

- Install the prerequisites from the [backend setup guide](https://github.com/shubhgaur37/Prompt2App/blob/dev/README.md#run-locally).
- Clone both repositories into the same parent directory.

```bash
git clone -b dev https://github.com/shubhgaur37/Prompt2App.git
git clone -b dev https://github.com/shubhgaur37/Prompt2AppFrontend.git
cd Prompt2App
./scripts/start-local.sh
```

Open [localhost:5173](http://localhost:5173) once the backend is healthy.

### Frontend development with Vite

Use Vite for frontend changes and hot reloading.

- Install Node.js 22 (22.18 or later for the contract tests) and npm.
- Start the backend and its required infrastructure. The default API address is `http://localhost:8080`.
- Ensure port 5173 is free before starting Vite.
- From the frontend repository, run:

```bash
npm ci
npm run dev
```

Vite serves the workspace at [localhost:5173](http://localhost:5173) and proxies requests under `/api` to Spring Boot.

To override the development backend address:

```bash
PROMPT2APP_BACKEND=http://localhost:8080 npm run dev
```

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PROMPT2APP_BACKEND` | `http://localhost:8080` | Vite development proxy destination |
| `VITE_API_BASE_URL` | Empty (same origin) | API origin embedded in the frontend bundle |
| `VITE_PREVIEW_DOMAIN` | `localhost` | Domain used to validate project preview URLs |

Only public configuration belongs in `VITE_*` variables. Model-provider keys and other credentials belong in the backend configuration.

## Build and run with Docker

The frontend Dockerfile packages the compiled Vite output into an Nginx image.

```bash
npm ci
VITE_API_BASE_URL=http://localhost:8080 VITE_PREVIEW_DOMAIN=localhost npm run build
docker build -t prompt2app-frontend:local .
docker run --rm -p 5173:80 prompt2app-frontend:local
```

- Set the production API origin and preview domain when building the bundle.
- For a separate API origin, configure Spring Boot CORS to allow the frontend origin.
- For same-origin production routing, configure the hosting proxy to forward `/api` to Spring Boot and disable response buffering for the streaming chat endpoint.
- The supplied Nginx configuration serves static files and falls back to `index.html` for React Router routes.

## Project structure

```text
src/
├── components/              # Workspace, chat, preview and reusable UI
│   ├── ui/                  # Shared shadcn/ui components
│   ├── ChatPanel.tsx
│   ├── ChatEventRenderer.tsx
│   ├── CodePanel.tsx
│   ├── PreviewPanel.tsx
│   └── RuntimeErrorAlert.tsx
├── hooks/                   # Chat lifecycle and reusable hooks
│   └── use-project-chat.ts
├── lib/                     # API client, stream parser and shared types
│   ├── api.ts
│   ├── chat.ts
│   └── types.ts
├── pages/                   # Authentication, dashboard and project workspace
├── assets/                  # Bundled static assets
├── test/                    # Frontend regression tests
└── App.tsx                  # Routes and application providers
public/                      # Static assets and preview error relay
tests/                       # API and stream contract tests
Dockerfile                   # Nginx runtime image
vite.config.ts               # Development proxy and build configuration
```

## Frontend architecture

The editor uses distinct communication paths for chat generation, interactive previews and lifecycle updates.

```mermaid
flowchart LR
    UI["React workspace"]
    API["Spring Boot API"]
    PROXY["Preview reverse proxy"]
    VITE["Vite in project pod"]
    FRAME["Preview iframe"]

    UI -->|"REST requests and status polling"| API
    UI -->|"POST /api/chat/stream"| API
    API -->|"SSE · text, files, build status"| UI
    FRAME <-->|"HTTP and HMR WebSocket"| PROXY
    PROXY <-->|"HTTP and WebSocket"| VITE
    FRAME -->|"postMessage · runtime errors"| UI
```

| Design concept | Implementation |
| --- | --- |
| Server-Sent Events (SSE) | Incremental response parsing over a streaming POST request, with React updates batched using animation frames. |
| WebSocket forwarding | The reverse proxy forwards Vite's HMR connection to the assigned preview pod. |
| State reconciliation | The saved chat history is fetched after streaming completes to confirm persistence. |
| Periodic polling | Preview status is checked independently of the chat stream, including when a viewer first opens a project. |
| Request cancellation | AbortController cancels in-flight browser requests during generation or workspace navigation. |
| Cross-origin communication | Runtime errors cross the iframe boundary using postMessage. The editor verifies the sender and origin. |
| Access control | Role-based UI controls and API authorization checks work together. Revoked access clears the preview and disables project actions. |

## Workspace behavior

### Streaming chat

- The workspace sends the project ID and prompt to `POST /api/chat/stream` and parses incoming Server-Sent Events (SSE) incrementally.
- Generation, saving, building and repair stages are reflected in the chat and preview UI.
- Stop cancels the browser request during generation. The control is disabled once saving, building or repair begins.
- Once the stream completes, the frontend fetches the saved chat history once to confirm persistence. If that confirmation fails, it reports the uncertainty and preserves the visible response instead of resubmitting the prompt.

### Preview lifecycle

- A successful generation supplies the preview URL over SSE. **Run Preview** can also request deployment explicitly.
- When files are synchronized into a running pod, Vite detects the changes and sends HMR updates to the preview iframe through the reverse proxy. Dependency changes may require a full reload.
- The workspace checks preview status on project open and every ten seconds. This allows authorized collaborators to discover active previews and lets the UI detect expiry or revoked access.
- Preview status polling does not extend the inactivity timer. Actual interaction is reported through the preview proxy.
- Generated apps run in a separate origin. The error relay uses browser messages, and the editor checks the message origin and iframe source before accepting them.
- Selecting **Fix issues** sends collected runtime error details in a new chat request. Automatic build repair is orchestrated by the backend.

## Verification

Run these commands from the frontend repository.

| Command | Purpose |
| --- | --- |
| `npm run test:contracts` | Validate API and chat stream contracts |
| `npm test` | Run frontend regression tests |
| `npx tsc -p tsconfig.app.json --noEmit` | Type-check application code |
| `npm run lint` | Run ESLint |
| `npm run build` | Generate the production bundle |

For deployment flows, integration testing and the observability setup, refer to the [backend implementation guide](https://github.com/shubhgaur37/Prompt2App/blob/dev/learnings/README.md).
