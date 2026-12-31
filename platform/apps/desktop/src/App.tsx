import { useEffect, useRef } from "react";
import type { Screen } from "@voice/shared-types";
import { connectionLabel, cssVars, micLabel, stateLabel } from "@voice/shared-utils";
import {
  AssistantMark,
  CheckMark,
  CloseMark,
  EditMark,
  HistoryMark,
  MicMark,
  MinimizeMark,
  SearchMark,
  SendMark,
  SettingsMark,
  StopMark,
  TrashMark,
} from "./icons";
import { usePreviewSession } from "./session";

const screens: Screen[] = ["assistant", "history", "settings"];
const screenMark: Partial<Record<Screen, typeof AssistantMark>> = {
  assistant: AssistantMark,
  history: HistoryMark,
  settings: SettingsMark,
};
const screenTitle: Partial<Record<Screen, { eyebrow: string; title: string }>> = {
  assistant: { eyebrow: "Assistant", title: "Conversation" },
  history: { eyebrow: "Saved chats", title: "History" },
  settings: { eyebrow: "Preferences", title: "Settings" },
};
const languageLabel = { auto: "Auto", en: "English", ur: "Urdu", hi: "Hindi" } as const;
const suggestions = ["What time is it?", "Open YouTube", "Play a song on YouTube", "Remind me to call the client"];

function OrbitOrb({ size = 148 }: { size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const paths = [
      { rx: 0.55, ry: 0.18, tilt: 0.1, c: "80,235,255" },
      { rx: 0.38, ry: 0.42, tilt: -0.22, c: "190,140,255" },
      { rx: 0.22, ry: 0.5, tilt: 0.05, c: "140,210,255" },
    ];
    let raf = 0;
    let last = -1000;
    // About 25 frames a second, and none while the window is hidden, so speech
    // recognition keeps the CPU on slower laptops.
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || now - last < 40) return;
      last = now;
      const t = now / 1000;
      const cx = size / 2;
      const cy = size / 2;
      const r = size * 0.42;
      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      const glass = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.42, r * 0.04, cx, cy, r);
      glass.addColorStop(0, "rgba(255,255,255,0.12)");
      glass.addColorStop(0.5, "rgba(18,10,40,0.2)");
      glass.addColorStop(1, "rgba(130,80,200,0.28)");
      ctx.fillStyle = glass;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      paths.forEach((path) => {
        ctx.beginPath();
        for (let i = 0; i <= 80; i += 1) {
          const a = (i / 80) * Math.PI * 2;
          const x = cx + Math.cos(a) * r * path.rx;
          const y = cy + Math.sin(a) * r * path.ry + Math.cos(a) * r * path.tilt;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(${path.c},0.7)`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      });
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 0.16);
      core.addColorStop(0, "rgba(235,250,255,0.95)");
      core.addColorStop(1, "rgba(160,220,255,0)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.16, 0, Math.PI * 2);
      ctx.fill();
      for (let n = 0; n < 9; n += 1) {
        const path = paths[n % 3];
        const a = t * 0.9 + n * 0.7;
        const x = cx + Math.cos(a) * r * path.rx;
        const y = cy + Math.sin(a) * r * path.ry + Math.cos(a) * r * path.tilt;
        ctx.fillStyle = `rgba(${path.c},0.95)`;
        ctx.beginPath();
        ctx.arc(x, y, size > 160 ? 2.8 : 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      ctx.beginPath();
      ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(220,210,255,0.85)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx - r * 0.08, cy - r * 0.12, r * 0.72, Math.PI * 1.18, Math.PI * 1.5);
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size]);
  return <canvas ref={ref} className="orb-canvas" style={{ width: size, height: size }} aria-hidden="true" />;
}

function Switch({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={on ? "switch on" : "switch"} onClick={onToggle}>
      <i />
    </button>
  );
}

export function App() {
  const session = usePreviewSession();
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = session.state === "listening" || session.state === "processing" || session.state === "speaking";
  const heading = screenTitle[session.screen] ?? screenTitle.assistant!;
  const online = session.connection === "connected";
  const hint = session.notice
    ? session.notice
    : window.desktop
      ? session.listeningEnabled
        ? "Say Hey Nova, then speak and pause."
        : "Listening is off. Turn it on in Settings."
      : "Commands run in the desktop window.";

  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [session.messages, session.screen]);

  useEffect(() => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(cssVars(session.theme))) {
      root.style.setProperty(name, value);
    }
    root.dataset.theme = session.theme;
  }, [session.theme]);

  const suggest = (text: string) => {
    session.onDraft(text);
    inputRef.current?.focus();
  };

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <span className="mark" aria-hidden="true" />
          <div>
            <strong>Voice</strong>
            <span>Hey Nova</span>
          </div>
        </div>

        <nav className="navs" aria-label="Sections">
          <p className="nav-label">Menu</p>
          {screens.map((item) => {
            const Mark = screenMark[item] ?? AssistantMark;
            return (
              <button
                key={item}
                type="button"
                className={session.screen === item ? "nav active" : "nav"}
                aria-current={session.screen === item ? "page" : undefined}
                onClick={() => session.setScreen(item)}
              >
                <Mark />
                <span>{screenTitle[item]?.title}</span>
              </button>
            );
          })}
        </nav>

        <div className="side-card">
          <div className="side-card-head">
            <span className={session.listeningEnabled ? "live-dot on" : "live-dot"} aria-hidden="true" />
            <strong>{session.listeningEnabled ? "Listening for Hey Nova" : "Listening is off"}</strong>
          </div>
          <p>{session.wake}</p>
          <div className="side-meta">
            <span className={online ? "tag on" : "tag"}>{connectionLabel(session.connection)}</span>
            <span className="tag">{languageLabel[session.language]}</span>
          </div>
        </div>
      </aside>

      <section className="main">
        <header className="bar">
          <div className="bar-title">
            <p className="eyebrow">{heading.eyebrow}</p>
            <h1 className="title">{heading.title}</h1>
          </div>
          <div className="status" aria-live="polite">
            <span className={online ? "pill on" : "pill"}>{connectionLabel(session.connection)}</span>
            <span className={session.mic === "live" ? "pill on" : session.mic === "denied" ? "pill bad" : "pill"}>{micLabel(session.mic)}</span>
          </div>
          <div className="window">
            <button type="button" onClick={() => window.desktop?.minimize()} aria-label="Minimize"><MinimizeMark /></button>
            <button type="button" className="close" onClick={() => window.desktop?.close()} aria-label="Close"><CloseMark /></button>
          </div>
        </header>

        {session.screen === "assistant" && (
          <div className="stage">
            <div className="chat">
              <div className="thread" aria-live="polite" ref={threadRef}>
                {session.messages.length === 0 ? (
                  <div className="welcome">
                    <span className="mark big" aria-hidden="true" />
                    <h2>How can I help?</h2>
                    <p>Say Hey Nova or type below. Try one of these:</p>
                    <div className="chips">
                      {suggestions.map((item) => (
                        <button key={item} type="button" className="chip" onClick={() => suggest(item)}>{item}</button>
                      ))}
                    </div>
                  </div>
                ) : session.messages.map((item) => (
                  <div key={item.id} className={item.role === "user" ? "msg user" : "msg"}>
                    {item.role === "user" ? null : <span className="avatar" aria-hidden="true" />}
                    <div className="bubble">
                      <span>{item.text}</span>
                      <time>{item.at}</time>
                    </div>
                  </div>
                ))}
              </div>
              <form className="composer" onSubmit={(event) => { event.preventDefault(); session.onSend(); }}>
                <input
                  ref={inputRef}
                  value={session.draft}
                  onChange={(event) => session.onDraft(event.target.value)}
                  placeholder="Ask Nova anything, or type a command"
                  aria-label="Message"
                />
                <button className={busy ? "icon-btn stop" : "icon-btn"} type="button" onClick={session.onMic} aria-label={busy ? "Stop" : "Speak"}>
                  {busy ? <StopMark /> : <MicMark />}
                </button>
                <button className="send" type="submit" aria-label="Send" disabled={!session.draft.trim()}>
                  <SendMark />
                </button>
              </form>
            </div>

            <aside className={`voice state-${session.state}`}>
              <div className="orb-wrap">
                <span className="halo" aria-hidden="true" />
                <OrbitOrb size={184} />
              </div>
              <p className="state">{stateLabel[session.state]}</p>
              <div className="wave" aria-hidden="true">
                {Array.from({ length: 14 }, (_, index) => <i key={index} />)}
              </div>
              <p className={session.state === "error" ? "banner" : "hint"}>{hint}</p>
              {session.confirm ? (
                <div className="confirm">
                  <p>{session.confirm.label}</p>
                  <div className="segment">
                    <button className="seg on" type="button" onClick={() => void session.allowPending()}>Allow</button>
                    <button className="seg" type="button" onClick={() => void session.cancelPending()}>Cancel</button>
                  </div>
                </div>
              ) : null}
              <button className={busy ? "mic stop" : "mic"} type="button" onClick={session.onMic} aria-label={busy ? "Stop" : "Microphone"}>
                {busy ? <StopMark /> : <MicMark />}
              </button>
              <p className="mic-note">{busy ? "Tap to stop" : "Tap to talk"}</p>
            </aside>
          </div>
        )}

        {session.screen === "history" && (
          <div className="page">
            <form className="searchbar" onSubmit={(event) => { event.preventDefault(); void session.searchHistory(); }}>
              <SearchMark />
              <input aria-label="Search history" value={session.historyQuery} onChange={(event) => session.setHistoryQuery(event.target.value)} placeholder="Search conversations" />
              <button className="ghost" type="submit">Search</button>
            </form>
            <div className="page-head">
              <p className="muted">Saved by the local backend on this computer.</p>
              <div className="actions">
                <button className="ghost" type="button" onClick={() => void session.refresh()}>Refresh</button>
                <button className="ghost danger" type="button" onClick={() => void session.clearHistory()}>Clear history</button>
              </div>
            </div>
            {session.messages.length === 0 ? <p className="empty">No saved conversation yet.</p> : (
              <ul className="list">
                {session.messages.map((item) => (
                  <li key={item.id} className={item.role === "user" ? "user" : ""}>
                    <div className="list-meta">
                      <span className="who">{item.role === "user" ? "You" : "Nova"}</span>
                      <time>{item.at}</time>
                    </div>
                    <p>{item.text}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {session.screen === "settings" && (
          <div className="page">
            <section className="group">
              <h2>General</h2>
              <div className="card">
                <div className="row">
                  <div><strong>Theme</strong><p className="muted">Applies to this window.</p></div>
                  <div className="segment" role="group" aria-label="Theme">
                    <button type="button" className={session.theme === "light" ? "seg on" : "seg"} onClick={() => session.setTheme("light")}>Light</button>
                    <button type="button" className={session.theme === "dark" ? "seg on" : "seg"} onClick={() => session.setTheme("dark")}>Dark</button>
                  </div>
                </div>
                <div className="row">
                  <div><strong>Start with Windows</strong><p className="muted">Open Voice in the tray when you sign in.</p></div>
                  <Switch on={session.startup} label="Start with Windows" onToggle={() => void session.setStartup(!session.startup)} />
                </div>
                <div className="row">
                  <div><strong>Connection</strong><p className="muted">Local backend on this computer.</p></div>
                  <span className={online ? "tag on" : "tag"}>{connectionLabel(session.connection)}</span>
                </div>
              </div>
            </section>

            <section className="group">
              <h2>Voice and listening</h2>
              <div className="card">
                <div className="row">
                  <div><strong>Listen for Hey Nova</strong><p className="muted">{session.listeningEnabled ? micLabel(session.mic) : "Off"} · {session.wake}</p></div>
                  <Switch on={session.listeningEnabled} label="Listen for Hey Nova" onToggle={() => void session.setListening(!session.listeningEnabled)} />
                </div>
                <div className="row">
                  <div><strong>Language</strong><p className="muted">Auto follows the language you speak. The spoken voice is English.</p></div>
                  <div className="segment" role="group" aria-label="Language">
                    {(["auto", "en", "ur", "hi"] as const).map((item) => (
                      <button key={item} type="button" className={session.language === item ? "seg on" : "seg"} onClick={() => void session.setLanguage(item)}>{languageLabel[item]}</button>
                    ))}
                  </div>
                </div>
                <div className="row">
                  <div><strong>Spoken voice</strong><p className="muted">{session.voiceNote}</p></div>
                </div>
              </div>
            </section>

            <section className="group">
              <h2>Privacy</h2>
              <div className="card">
                <div className="row">
                  <div>
                    <strong>Share questions with Gemini</strong>
                    <p className="muted">Free-tier Gemini may let Google use prompts and replies to improve its products. No paid model is used. Off until you turn it on.</p>
                  </div>
                  <Switch on={session.sharePrompts} label="Share questions with Gemini" onToggle={() => void session.setSharing(!session.sharePrompts)} />
                </div>
              </div>
            </section>

            <section className="group">
              <h2>Personal</h2>
              <div className="card">
                <div className="row stack">
                  <div><strong>Memory</strong><p className="muted">Saved only after you allow it. Passwords are refused.</p></div>
                  {session.memories.length === 0 ? <p className="muted none">None yet.</p> : (
                    <ul className="items">
                      {session.memories.map((row) => (
                        <li key={row.id}>
                          <span>{row.note}</span>
                          <button className="icon-mini" type="button" aria-label="Edit" onClick={() => session.beginEditMemory(row.id, row.note)}><EditMark /></button>
                          <button className="icon-mini" type="button" aria-label="Delete" onClick={() => void session.deleteMemory(row.id)}><TrashMark /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form className="inline" onSubmit={(event) => { event.preventDefault(); void session.addMemory(); }}>
                    <input aria-label="Memory" value={session.memoryDraft} onChange={(event) => session.setMemoryDraft(event.target.value)} placeholder="A personal fact" />
                    <button className="ghost" type="submit">Save</button>
                  </form>
                </div>
                <div className="row stack">
                  <div><strong>Notes</strong></div>
                  {session.notes.length === 0 ? <p className="muted none">None yet.</p> : (
                    <ul className="items">
                      {session.notes.map((row) => (
                        <li key={row.id}>
                          <span>{row.title}</span>
                          <button className="icon-mini" type="button" aria-label="Delete" onClick={() => void session.deleteNote(row.id)}><TrashMark /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form className="inline" onSubmit={(event) => { event.preventDefault(); void session.addNote(); }}>
                    <input aria-label="Note" value={session.noteDraft} onChange={(event) => session.setNoteDraft(event.target.value)} placeholder="Write a note" />
                    <button className="ghost" type="submit">Add</button>
                  </form>
                </div>
                <div className="row stack">
                  <div><strong>Reminders</strong></div>
                  {session.reminders.length === 0 ? <p className="muted none">None yet.</p> : (
                    <ul className="items">
                      {session.reminders.map((row) => (
                        <li key={row.id} className={row.done ? "done" : ""}>
                          <button className={row.done ? "tick on" : "tick"} type="button" aria-label={row.done ? "Mark open" : "Mark done"} onClick={() => void session.toggleReminder(row)}>
                            {row.done ? <CheckMark /> : null}
                          </button>
                          <span>{row.title}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form className="inline" onSubmit={(event) => { event.preventDefault(); void session.addReminder(); }}>
                    <input aria-label="Reminder" value={session.reminderTitle} onChange={(event) => session.setReminderTitle(event.target.value)} placeholder="Call the client" />
                    <button className="ghost" type="submit">Add</button>
                  </form>
                </div>
              </div>
            </section>

            <p className="muted foot">Version {__APP_VERSION__}. Listening, startup and reminders stay on this computer. To update, run the newer installer; the app does not download updates.</p>
          </div>
        )}
      </section>
    </div>
  );
}
