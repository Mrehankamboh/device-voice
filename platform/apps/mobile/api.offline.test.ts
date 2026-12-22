import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { ApiError, createApi, isAuthError, isOfflineError } from "./api.ts";

// These tests run without the real backend: a tiny local server plays its part.

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

async function fakeBackend(handler: Handler): Promise<{ base: string; close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

test("an unreachable backend is reported as offline and keeps the tokens", async () => {
  const server = await fakeBackend(() => undefined);
  const base = server.base;
  await server.close();
  const api = createApi(base, "development");
  api.setToken("access");
  api.setRefreshToken("refresh");
  const error = await api.me().catch((caught: unknown) => caught);
  assert.ok(error instanceof ApiError);
  assert.equal(isOfflineError(error), true);
  assert.equal(isAuthError(error), false);
  assert.equal(api.token(), "access");
  assert.equal(api.refreshToken(), "refresh");
});

test("a server error during refresh keeps the tokens", async () => {
  const server = await fakeBackend((req, res) => {
    if (req.url === "/auth/refresh") return json(res, 500, { message: "Database is busy." });
    return json(res, 401, { message: "Sign in again." });
  });
  try {
    const api = createApi(server.base, "development");
    let saved: [string, string] | null = null;
    api.onSession((access, refresh) => {
      saved = [access, refresh];
    });
    api.setToken("old-access");
    api.setRefreshToken("refresh");
    const error = await api.me().catch((caught: unknown) => caught);
    assert.ok(error instanceof ApiError);
    assert.equal(isAuthError(error), false);
    assert.equal(api.refreshToken(), "refresh");
    assert.equal(saved, null);
  } finally {
    await server.close();
  }
});

test("a refused refresh token ends the session and clears the tokens", async () => {
  const server = await fakeBackend((req, res) => json(res, 401, { message: "Sign in again." }));
  try {
    const api = createApi(server.base, "development");
    let saved: [string, string] | null = null;
    api.onSession((access, refresh) => {
      saved = [access, refresh];
    });
    api.setToken("old-access");
    api.setRefreshToken("bad-refresh");
    const error = await api.me().catch((caught: unknown) => caught);
    assert.equal(isAuthError(error), true);
    assert.equal(api.token(), "");
    assert.equal(api.refreshToken(), "");
    assert.deepEqual(saved, ["", ""]);
  } finally {
    await server.close();
  }
});

test("a refreshed session retries once, and a later 401 (wrong password) does not end the session", async () => {
  let refreshed = 0;
  const server = await fakeBackend((req, res) => {
    if (req.url === "/auth/refresh") {
      refreshed += 1;
      return json(res, 200, { token: "new-access", refreshToken: "new-refresh" });
    }
    if (req.url === "/users/me" && req.method === "GET") {
      if (req.headers.authorization === "Bearer new-access") return json(res, 200, { id: "1", name: "Ali", email: "a@b.c" });
      return json(res, 401, { message: "Sign in again." });
    }
    return json(res, 401, { message: "Email or password is wrong." });
  });
  try {
    const api = createApi(server.base, "development");
    api.setToken("expired");
    api.setRefreshToken("refresh");
    const me = await api.me();
    assert.equal(me.name, "Ali");
    assert.equal(api.token(), "new-access");
    const error = await api.deleteAccount("wrong").catch((caught: unknown) => caught);
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 401);
    assert.equal(isAuthError(error), false);
    assert.match(error.message, /password is wrong/);
    assert.notEqual(api.refreshToken(), "");
    assert.ok(refreshed >= 1);
  } finally {
    await server.close();
  }
});
