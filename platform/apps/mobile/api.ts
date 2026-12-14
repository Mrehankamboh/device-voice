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

  async function refreshSession(): Promise<boolean> {
    if (!refreshToken) return false;
    const response = await fetch(`${origin}/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    if (!response.ok) {
      token = "";
      refreshToken = "";
      remember();
      return false;
    }
    const body = await response.json() as { token?: string; refreshToken?: string };
    token = body.token || "";
    refreshToken = body.refreshToken || "";
    remember();
    return Boolean(token);
  }

  async function request(path: string, options: RequestInit = {}, fallback = "The local backend could not complete that request.", retry = true) {
    const headers = new Headers(options.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    let response: Response;
    try {
      response = await fetch(`${origin}${path}`, { ...options, headers });
    } catch {
      throw new Error("The local backend is not reachable.");
    }
    if (response.status === 401 && retry && path !== "/auth/refresh" && await refreshSession()) return request(path, options, fallback, false);
    const text = await response.text();
    const isJson = (response.headers.get("content-type") || "").includes("json") || text.startsWith("{") || text.startsWith("[");
    const body = text && isJson ? JSON.parse(text) as { message?: unknown } : text;
    if (!response.ok) throw new Error(errorMessage(typeof body === "string" ? {} : body, fallback));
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
      const response = await fetch(`${origin}/voice/speak`, { method: "POST", headers, body: JSON.stringify({ text }) });
      if (response.status === 503) {
        const body = await response.json() as { message?: string };
        return { engine: "device", text, detail: body.message || "Piper is not installed. This phone will speak the reply." };
      }
      if (!response.ok) throw new Error("Piper could not speak that reply.");
      return { engine: "piper", audio: await response.arrayBuffer() };
    },
    interrupt() {
      return request("/voice/interrupt", { method: "POST" }) as Promise<{ state: string }>;
    },
  };
}
