import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ApiError, api, buildFileTree, canEdit, canDelete, projectKey } from "../src/lib/api.ts";
import { parseEvents, readSpringStream, formatHistory, generatedFiles, savedTurn } from "../src/lib/chat.ts";

let calls, response, store;
beforeEach(() => {
  calls = [];
  store = new Map([
    ["auth_token", "test"],
    ["user_info", '{"id":7}'],
  ]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => store.get(k),
      removeItem: (k) => store.delete(k),
    },
  });
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return response instanceof Response ? response : Response.json(response);
  };
});

test("Spring strings, multiline files and whitespace-only tokens survive streaming", async () => {
  const wire =
    'data:<message phase="start">hello\n\ndata: \n\ndata:world</message>\n\ndata:<file path="src/App.tsx">\ndata:  const x = 1;\ndata:</file>\n\n';
  response = new Response(wire, { headers: { "Content-Type": "text/event-stream;charset=UTF-8" } });
  let buffer = "";
  await api.streamChat("18", "edit", new AbortController().signal, (chunk) => (buffer += chunk));
  assert.equal(calls[0].url, "/api/chat/stream");
  assert.equal(calls[0].init.headers.get("Authorization"), "Bearer test");
  assert.deepEqual(JSON.parse(calls[0].init.body), { projectId: 18, message: "edit" });
  const events = parseEvents(buffer);
  assert.equal(events[0].content, "hello world");
  assert.equal(events[0].metadata, "start");
  assert.equal(generatedFiles(events).get("src/App.tsx"), "  const x = 1;");
});

test("a network read may split a CRLF, tag or UTF-8 character at any byte", async () => {
  const bytes = new TextEncoder().encode(":keepalive\r\ndata:😀\r\ndata:\r\ndata:  x\r\n\r\ndata:!");
  const body = new ReadableStream({
    start(c) {
      for (const b of bytes) c.enqueue(Uint8Array.of(b));
      c.close();
    },
  });
  const result = [];
  await readSpringStream(body, (value) => result.push(value));
  assert.deepEqual(result, ["😀\n\n  x", "!"]);
});

test("partial file blocks keep indentation and do not swallow embedded JSX", () => {
  const events = parseEvents(
    '<tool args="a,b">reading</tool><file path="src/Page.tsx">\n  <div>Hello</div>\n    ',
  );
  assert.equal(events[0].metadata, "a,b");
  assert.equal(events[1].content, "  <div>Hello</div>\n    ");
});

test("project lists and project creation expose the same display field", async () => {
  response = [{ id: 2, projectName: "Demo" }];
  assert.deepEqual(await api.getProjects(), [{ id: 2, name: "Demo" }]);
  response = { id: 2, name: "Demo" };
  assert.equal((await api.createProject("Demo")).name, "Demo");
  assert.equal(calls[1].init.method, "POST");
});

test("member identity, access checks and PATCH use the backend id", async () => {
  response = [
    { id: 9, role: "OWNER" },
    { id: 7, role: "VIEWER" },
  ];
  assert.equal(await api.getMyRole("2"), "VIEWER");
  assert.equal(canEdit("VIEWER"), false);
  assert.equal(canEdit(undefined), false);
  assert.equal(canEdit("EDITOR"), true);
  await api.updateMemberRole("2", 9, "EDITOR");
  assert.equal(calls[1].url, "/api/projects/2/members/9");
  assert.equal(calls[1].init.method, "PATCH");
  await api.removeMember("2", 9);
  assert.equal(calls[2].init.method, "DELETE");
});

test("file tree consumes a flat list and file reads encode each segment", async () => {
  response = [{ path: "readme.md" }, { path: "src/A #1.tsx" }];
  const paths = await api.getFiles("3");
  const tree = buildFileTree([...paths, ...paths]);
  assert.equal(tree[0].children.length, 1);
  response = { content: "ok" };
  assert.equal(await api.getFileContent("3", paths[1]), "ok");
  assert.equal(calls[1].url, "/api/projects/3/files/src/A%20%231.tsx");
  await assert.rejects(api.getFileContent("3", "../outside"));
  assert.equal(calls.length, 2);
});

test("history uses chatEvents and orders the backend's repair diagnostics", async () => {
  response = [
    {
      id: 1,
      role: "ASSISTANT",
      content: "--ASSISTANT MESSAGE--",
      chatEvents: [
        { sequenceOrder: 2, type: "REPAIR" },
        { sequenceOrder: 0, type: "BUILD_ERROR" },
        { sequenceOrder: 1, type: "RUNTIME_ERROR" },
      ],
    },
  ];
  const [m] = formatHistory(await api.getChatHistory("4"));
  assert.equal(calls[0].url, "/api/projects/4/chat");
  assert.equal(m.content, "");
  assert.deepEqual(
    m.events.map((e) => e.type),
    ["BUILD_ERROR", "RUNTIME_ERROR", "REPAIR"],
  );
});

test("a delayed save never mistakes a previous identical prompt for the new turn", () => {
  const prev = [
    { role: "USER", content: "go", id: 1 },
    { role: "ASSISTANT", id: 2 },
  ];
  const known = new Set([1, 2]);
  assert.equal(savedTurn(prev, known, "go"), undefined);
  const fresh = [
    { role: "USER", content: "go", id: 3 },
    { role: "ASSISTANT", id: 4 },
  ];
  assert.equal(savedTurn([...prev, fresh[0]], known, "go"), undefined);
  assert.deepEqual(savedTurn([...prev, ...fresh], known, "go"), fresh);
});

test("preview and tab keys separate projects and accounts", () => {
  const first = projectKey("preview", "1");
  assert.notEqual(first, projectKey("preview", "2"));
  store.set("user_info", '{"id":8}');
  assert.notEqual(first, projectKey("preview", "1"));
});

test("stop aborts the actual fetch and does not generate another request", async () => {
  const controller = new AbortController();
  let count = 0;
  globalThis.fetch = async (_, { signal }) =>
    new Promise((_, reject) => {
      count++;
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  const request = api.streamChat("8", "edit", controller.signal, () => {});
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
  assert.equal(count, 1);
});

test("HTML proxy fallback is reported instead of being treated as a valid stream", async () => {
  response = new Response("<html></html>");
  await assert.rejects(
    api.streamChat("8", "edit", new AbortController().signal, () => {}),
    /proxy/,
  );
});

test("expired sessions clear user info and return to login", async () => {
  let destination;
  globalThis.window = { location: { replace: (path) => (destination = path) } };
  response = Response.json({ message: "Expired" }, { status: 401 });
  await assert.rejects(api.getProjects(), /Session expired/);
  assert.equal(destination, "/login");
  assert.equal(store.size, 0);
});

test("project download uses the authenticated ZIP endpoint and preserves its bytes", async () => {
  const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff]);
  response = new Response(bytes, { headers: { "Content-Type": "application/zip" } });
  const archive = await api.downloadProject("18");
  assert.equal(calls[0].url, "/api/projects/18/download");
  assert.equal(calls[0].init.headers.get("Authorization"), "Bearer test");
  assert.deepEqual(new Uint8Array(await archive.arrayBuffer()), bytes);
  response = new Response("<html>preview</html>", { headers: { "Content-Type": "text/html" } });
  await assert.rejects(api.downloadProject("18"), /Expected a ZIP archive/);
});


test("only owners can delete projects and contention preserves the retry message", async () => {
  assert.equal(canDelete("OWNER"), true);
  assert.equal(canDelete("EDITOR"), false);
  assert.equal(canDelete("VIEWER"), false);
  assert.equal(canDelete(undefined), false);
  const message = "Project is busy with another operation. Please try again shortly.";
  response = Response.json({ message }, { status: 409 });
  await assert.rejects(api.deleteProject("3"), (error) =>
    error instanceof ApiError && error.status === 409 && error.message === message);
});
