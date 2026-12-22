export type ApiMode = "development" | "production";
export type PhonePlatform = "android" | "ios";

export interface ApiUser {
  id: string;
  name: string;
  email: string;
}

export interface ApiDevice {
  id: string;
  platform: string;
  name: string;
}

export interface ApiTurn {
  conversationId: string;
  text: string;
  source: "command" | "gemini" | "local" | "unavailable";
  confirm?: { id: string; label: string };
  clientAction?: { type: "open-app"; name: string } | { type: "open-url"; url: string };
}

export interface ApiReminder {
  id: string;
  title: string;
  dueAt: string;
  done: boolean;
}

export interface ApiHistoryItem {
  id: string;
  title: string;
  messages: { id: string; role: string; text: string }[];
}

export interface ApiSettings {
  theme: "light" | "dark";
  voiceName: string;
  language: string;
  model: string;
  sharePrompts?: boolean;
  geminiNotice?: string;
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "10.0.2.2"]);

export function assertApiBase(url: string, mode: ApiMode): string {
  const parsed = new URL(url);
  if (parsed.username || parsed.password) throw new Error("The API address cannot contain a password.");
  if (parsed.search || /gemini|AIza|api[_-]?key/i.test(url)) throw new Error("The Gemini key stays on the server. The phone app does not send one.");
  const local = LOCAL_HOSTS.has(parsed.hostname);
  if (mode === "production") {
    if (parsed.protocol !== "https:") throw new Error("The phone app uses HTTPS outside local development.");
    if (local) throw new Error("Production cannot use the local development address.");
    return parsed.origin;
  }
  if (parsed.protocol === "https:") return parsed.origin;
  if (parsed.protocol === "http:" && local) return parsed.origin;
  throw new Error("Development can use http://127.0.0.1:3040 or the Android emulator address http://10.0.2.2:3040.");
}

/**
 * An error from the backend. `status` is the HTTP status, or 0 when the backend could not be reached.
 * `sessionEnded` is true only when the access token was refused and no refresh could replace it,
 * so a 401 for a wrong password (for example when deleting the account) does not sign the user out.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly sessionEnded: boolean;

  constructor(message: string, status: number, sessionEnded = false) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.sessionEnded = sessionEnded;
  }
}

/** The session is no longer valid: the access token was refused and could not be refreshed. */
export function isAuthError(error: unknown): boolean {
  return error instanceof ApiError && error.sessionEnded;
}

/** The backend could not be reached at all (no network, or it is not running). */
export function isOfflineError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

function errorMessage(body: { message?: unknown }, fallback: string): string {
  if (typeof body.message === "string" && body.message.trim()) return body.message;
  if (Array.isArray(body.message)) return body.message.map(String).join(" ");
  return fallback;
}

export function createApi(base: string, mode: ApiMode) {
  const origin = assertApiBase(base, mode);
  let token = "";
  let refreshToken = "";
  let persist: (access: string, refresh: string) => void = () => undefined;

  function remember() {
    persist(token, refreshToken);
  }

  /**
   * Trades the refresh token for a new access token. Tokens are cleared only when the backend
   * says the refresh token is invalid (400, 401 or 403). A network failure or a server error keeps them.
   */
  async function refreshSession(): Promise<boolean> {
    if (!refreshToken) return false;
    let response: Response;
    try {
      response = await fetch(`${origin}/auth/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      throw new ApiError("The local backend is not reachable.", 0);
    }
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      token = "";
      refreshToken = "";
      remember();
      return false;
    }
    if (!response.ok) throw new ApiError("The local backend could not refresh the session.", response.status);
    const body = await response.json() as { token?: string; refreshToken?: string };
    if (!body.token) return false;
    token = body.token;
    refreshToken = body.refreshToken || refreshToken;
    remember();
    return true;
  }

  async function request(path: string, options: RequestInit = {}, fallback = "The local backend could not complete that request.", retry = true) {
    const headers = new Headers(options.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    let response: Response;
    try {
      response = await fetch(`${origin}${path}`, { ...options, headers });
    } catch {
      throw new ApiError("The local backend is not reachable.", 0);
    }
    let sessionEnded = false;
    if (response.status === 401 && retry && !path.startsWith("/auth/")) {
      if (await refreshSession()) return request(path, options, fallback, false);
      sessionEnded = true;
    }
    const text = await response.text();
    const isJson = (response.headers.get("content-type") || "").includes("json") || text.startsWith("{") || text.startsWith("[");
    let body: unknown = text;
    if (text && isJson) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    if (!response.ok) {
      const detail = body && typeof body === "object" ? body as { message?: unknown } : {};
      throw new ApiError(errorMessage(detail, fallback), response.status, sessionEnded);
    }
    return body;
  }

  return {
    origin,
    setToken(value: string) {
      token = value;
    },
    token() {
      return token;
    },
    setRefreshToken(value: string) {
      refreshToken = value;
    },
    refreshToken() {
      return refreshToken;
    },
    onSession(save: (access: string, refresh: string) => void) {
      persist = save;
    },
    async login(email: string, password: string) {
      const body = await request("/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      }, "Email or password is wrong.") as { token: string; refreshToken?: string; user: ApiUser };
      token = body.token;
      refreshToken = body.refreshToken || "";
      remember();
      return body.user;
    },
    async register(email: string, name: string, password: string) {
      const body = await request("/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, name, password }),
      }) as { token: string; refreshToken?: string; user: ApiUser };
      token = body.token;
      refreshToken = body.refreshToken || "";
      remember();
      return body.user;
    },
    clearHistory() {
      return request("/history", { method: "DELETE" });
    },
    deleteAccount(password: string) {
      return request("/users/me", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
    },
    me() {
      return request("/users/me") as Promise<ApiUser>;
    },
    devices() {
      return request("/devices") as Promise<ApiDevice[]>;
    },
    async syncDevice(platform: PhonePlatform, name: string) {
      const rows = await request("/devices") as ApiDevice[];
      const existing = rows.find((item) => item.platform === platform && item.name === name);
      if (existing) return rows;
      await request("/devices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ platform, name }),
      });
      return request("/devices") as Promise<ApiDevice[]>;
    },
    chat(text: string, conversationId?: string) {
      return request("/ai/turn", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, conversationId }),
      }) as Promise<ApiTurn>;
    },
    history(query = "") {
      const q = query.trim();
      return request(q ? `/history?q=${encodeURIComponent(q.slice(0, 80))}` : "/history") as Promise<ApiHistoryItem[]>;
    },
    memories() {
      return request("/memory") as Promise<Array<{ id: string; note: string }>>;
    },
    addMemory(note: string) {
      return request("/memory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note }) });
    },
    updateMemory(id: string, note: string) {
      return request(`/memory/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ note }) });
    },
    deleteMemory(id: string) {
      return request(`/memory/${id}`, { method: "DELETE" });
    },
    notes() {
      return request("/notes") as Promise<Array<{ id: string; title: string; body: string }>>;
    },
    addNote(body: string) {
      return request("/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) });
    },
    deleteNote(id: string) {
      return request(`/notes/${id}`, { method: "DELETE" });
    },
    conversation(id: string) {
      return request(`/history/${id}`) as Promise<ApiHistoryItem | null>;
    },
    deleteConversation(id: string) {
      return request(`/history/${id}`, { method: "DELETE" }) as Promise<{ ok: boolean }>;
    },
    reminders() {
      return request("/reminders") as Promise<ApiReminder[]>;
    },
    addReminder(title: string, dueAt: string) {
      return request("/reminders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, dueAt }),
      }) as Promise<ApiReminder>;
    },
    setReminderDone(id: string, done: boolean) {
      return request(`/reminders/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ done }),
      }) as Promise<ApiReminder>;
    },
    settings() {
      return request("/settings") as Promise<ApiSettings>;
    },
    saveSettings(patch: Partial<Pick<ApiSettings, "theme" | "language" | "voiceName" | "sharePrompts">>) {
      return request("/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      }) as Promise<ApiSettings>;
    },
    voiceStatus() {
      return request("/voice/status") as Promise<{ whisper: boolean; piper: boolean; mic: string }>;
    },
    setMic(state: "granted" | "denied" | "prompt") {
      return request("/voice/microphone", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state }),
      }) as Promise<{ mic: string }>;
    },
    async transcribe(audio: ArrayBuffer) {
      const form = new FormData();
      form.set("audio", new Blob([audio], { type: "audio/wav" }), "speech.wav");
      return request("/voice/transcribe?language=en", { method: "POST", body: form }, "Speech could not be transcribed.") as Promise<{ text: string }>;
    },
    async transcribeUri(uri: string) {
      const form = new FormData();
      form.append("audio", { uri, name: "speech.wav", type: "audio/wav" } as unknown as Blob);
      return request("/voice/transcribe?language=en", { method: "POST", body: form }, "Speech could not be transcribed.") as Promise<{ text: string }>;
    },
    async speak(text: string): Promise<{ engine: "piper"; audio: ArrayBuffer } | { engine: "device"; text: string; detail: string }> {
      const headers = new Headers({ authorization: `Bearer ${token}`, "content-type": "application/json" });
      let response: Response;
      try {
        response = await fetch(`${origin}/voice/speak`, { method: "POST", headers, body: JSON.stringify({ text }) });
      } catch {
        throw new ApiError("The local backend is not reachable.", 0);
      }
      if (response.status === 503) {
        const body = await response.json() as { message?: string };
        return { engine: "device", text, detail: body.message || "Piper is not installed. This phone will speak the reply." };
      }
      if (!response.ok) throw new ApiError("Piper could not speak that reply.", response.status);
      return { engine: "piper", audio: await response.arrayBuffer() };
    },
    interrupt() {
      return request("/voice/interrupt", { method: "POST" }) as Promise<{ state: string }>;
    },
  };
}
