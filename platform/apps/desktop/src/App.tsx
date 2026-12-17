import { useEffect, useRef } from "react";
import type { Screen } from "@voice/shared-types";
import { connectionLabel, cssVars, micLabel, stateLabel } from "@voice/shared-utils";
import { MicMark, StopMark } from "./icons";
import { usePreviewSession } from "./session";

const screens: Screen[] = ["assistant", "history", "settings", "profile"];

function OrbitOrb() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const size = 148;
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
    const draw = (now: number) => {
      const t = now / 1000;
      const cx = size / 2;
      const cy = size / 2;
      const r = size * 0.42;
      ctx.clearRect(0, 0, size, size);
      const floor = ctx.createRadialGradient(cx, cy + r * 1.05, r * 0.05, cx, cy + r * 1.3, r * 1.15);
      floor.addColorStop(0, "rgba(155,95,255,0.34)");
      floor.addColorStop(1, "rgba(155,95,255,0)");
      ctx.fillStyle = floor;
      ctx.fillRect(0, cy, size, size - cy);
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
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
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
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="orb-canvas" aria-hidden="true" />;
}

export function App() {
  const session = usePreviewSession();
  const threadRef = useRef<HTMLDivElement>(null);
  const busy = session.state === "listening" || session.state === "processing" || session.state === "speaking";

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

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">Voice</div>
        <nav className="navs" aria-label="Sections">
          {screens.map((item) => (
            <button
              key={item}
              type="button"
              className={session.screen === item ? "nav active" : "nav"}
              onClick={() => session.setScreen(item)}
            >
              {item[0].toUpperCase() + item.slice(1)}
            </button>
          ))}
        </nav>
      </aside>
      <section className="main">
        <header className="bar">
          <div className="status" aria-live="polite">
            <span className={session.connection === "connected" ? "pill on" : "pill"}>{connectionLabel(session.connection)}</span>
            <span className={session.mic === "live" ? "pill on" : session.mic === "denied" ? "pill bad" : "pill"}>{micLabel(session.mic)}</span>
          </div>
          <div className="window">
            <button type="button" onClick={() => window.desktop?.minimize()} aria-label="Minimize">–</button>
            <button type="button" onClick={() => window.desktop?.close()} aria-label="Close">×</button>
          </div>
        </header>

        {session.screen === "assistant" && (
          <div className="stage">
            <div className="hero">
              <OrbitOrb />
              <div className={`wave state-${session.state}`} aria-hidden="true">
                {Array.from({ length: 12 }, (_, index) => <i key={index} />)}
              </div>
              <p className="state">{stateLabel[session.state]}</p>
              <button className={busy ? "mic stop" : "mic"} type="button" onClick={session.onMic} aria-label={busy ? "Stop" : "Microphone"}>
                {busy ? <StopMark /> : <MicMark />}
              </button>
              {session.notice ? <p className={session.state === "error" ? "banner" : "hint"}>{session.notice}</p> : <p className="hint">{window.desktop ? (session.listeningEnabled ? "Say Hey Nova, then speak English and pause. The mic button still works." : "Listening is off.") : "Commands run in the desktop window."}</p>}
              {session.confirm ? (
                <div className="segment">
                  <button className="seg on" type="button" onClick={() => void session.allowPending()}>Allow</button>
                  <button className="seg" type="button" onClick={() => void session.cancelPending()}>Cancel</button>
                </div>
              ) : null}
            </div>
            <div className="thread" aria-live="polite" ref={threadRef}>
              {session.messages.length === 0 ? <p className="empty">No messages yet.</p> : session.messages.slice(-4).map((item) => (
                <p key={item.id} className={item.role === "user" ? "bubble user" : "bubble"}>
                  <span>{item.text}</span>
                  <time>{item.at}</time>
                </p>
              ))}
            </div>
            <form className="composer" onSubmit={(event) => { event.preventDefault(); session.onSend(); }}>
              <input
                value={session.draft}
                onChange={(event) => session.onDraft(event.target.value)}
                placeholder="Type a message"
                aria-label="Message"
              />
              <button className="send" type="submit">Send</button>
            </form>
          </div>
        )}

        {session.screen === "history" && (
          <div className="page">
            <h1>History</h1>
            <p className="muted">Saved by the local backend.</p>
            <form className="composer" onSubmit={(event) => { event.preventDefault(); void session.searchHistory(); }}>
              <input aria-label="Search history" value={session.historyQuery} onChange={(event) => session.setHistoryQuery(event.target.value)} placeholder="Search conversations" />
              <button className="ghost" type="submit">Search</button>
            </form>
            {session.messages.length === 0 ? <p className="empty">No saved conversation yet.</p> : (
              <ul className="list">
                {session.messages.map((item) => (
                  <li key={item.id}>
                    <span className="who">{item.role}</span>
                    <time>{item.at}</time>
                    <p>{item.text}</p>
                  </li>
                ))}
              </ul>
            )}
            <button className="ghost" type="button" onClick={() => void session.refresh()}>Refresh</button>
            <button className="ghost" type="button" onClick={() => void session.clearHistory()}>Clear history</button>
          </div>
        )}

        {session.screen === "settings" && (
          <div className="page">
            <h1>Settings</h1>
            <p className="muted">Listening, startup, and reminders stay on this computer. Version 0.1.0. A newer Windows build is installed by running the new installer on this computer. The app does not download updates.</p>
            <div className="row">
              <div>
                <strong>Theme</strong>
                <p className="muted">Applies to this window.</p>
              </div>
              <div className="segment" role="group" aria-label="Theme">
                <button type="button" className={session.theme === "light" ? "seg on" : "seg"} onClick={() => session.setTheme("light")}>Light</button>
                <button type="button" className={session.theme === "dark" ? "seg on" : "seg"} onClick={() => session.setTheme("dark")}>Dark</button>
              </div>
            </div>
            <div className="row">
              <div>
                <strong>Connection</strong>
                <p className="muted">{connectionLabel(session.connection)} · local backend</p>
              </div>
            </div>
            <div className="row">
              <div>
                <strong>Listening</strong>
                <p className="muted">{session.listeningEnabled ? micLabel(session.mic) : "Off"}</p>
              </div>
              <button className="ghost" type="button" onClick={() => void session.setListening(!session.listeningEnabled)}>
                {session.listeningEnabled ? "Stop listening" : "Start listening"}
              </button>
            </div>
            <div className="row">
              <div>
                <strong>Wake word</strong>
                <p className="muted">{session.wake}</p>
              </div>
            </div>
            <div className="row">
              <div>
                <strong>Start with Windows</strong>
                <p className="muted">{session.startup ? "On" : "Off"}</p>
              </div>
              <button className="ghost" type="button" onClick={() => void session.setStartup(!session.startup)}>
                {session.startup ? "Disable startup" : "Enable startup"}
              </button>
            </div>
            <div className="row">
              <div>
                <strong>Voice</strong>
                <p className="muted">{session.voiceNote}</p>
              </div>
            </div>
            <div className="row">
              <div>
                <strong>Data sharing</strong>
                <p className="muted">Free-tier Gemini may let Google use prompts and replies to improve its products. No paid model is used. Sharing is off until you turn it on.</p>
              </div>
              <button className="ghost" type="button" onClick={() => void session.setSharing(!session.sharePrompts)}>
                {session.sharePrompts ? "Stop sharing" : "Share questions"}
              </button>
            </div>
            <div className="row">
              <div>
                <strong>Language</strong>
                <p className="muted">English, Urdu, or Hindi for replies.</p>
              </div>
              <div className="segment" role="group" aria-label="Language">
                {(["en", "ur", "hi"] as const).map((item) => (
                  <button key={item} type="button" className={session.language === item ? "seg on" : "seg"} onClick={() => void session.setLanguage(item)}>{item}</button>
                ))}
              </div>
            </div>
            <div className="row">
              <div>
                <strong>Memory</strong>
                <p className="muted">Saved only after you allow it. Passwords are refused.</p>
                {session.memories.length === 0 ? <p className="muted">None yet.</p> : session.memories.map((row) => (
                  <p key={row.id}>
                    <button className="ghost" type="button" onClick={() => session.beginEditMemory(row.id, row.note)}>Edit</button>
                    {" "}
                    <button className="ghost" type="button" onClick={() => void session.deleteMemory(row.id)}>Delete</button>
                    {" "}{row.note}
                  </p>
                ))}
              </div>
              <form onSubmit={(event) => { event.preventDefault(); void session.addMemory(); }}>
                <input aria-label="Memory" value={session.memoryDraft} onChange={(event) => session.setMemoryDraft(event.target.value)} placeholder="A personal fact" />
                <button className="ghost" type="submit">Save</button>
              </form>
            </div>
            <div className="row">
              <div>
                <strong>Notes</strong>
                {session.notes.length === 0 ? <p className="muted">None yet.</p> : session.notes.map((row) => (
                  <p key={row.id}>
                    <button className="ghost" type="button" onClick={() => void session.deleteNote(row.id)}>Delete</button>
                    {" "}{row.title}
                  </p>
                ))}
              </div>
              <form onSubmit={(event) => { event.preventDefault(); void session.addNote(); }}>
                <input aria-label="Note" value={session.noteDraft} onChange={(event) => session.setNoteDraft(event.target.value)} placeholder="Write a note" />
                <button className="ghost" type="submit">Add</button>
              </form>
            </div>
            <div className="row">
              <div>
                <strong>Reminders</strong>
                {session.reminders.length === 0 ? <p className="muted">None yet.</p> : session.reminders.map((row) => (
                  <p key={row.id}>
                    <button className="ghost" type="button" onClick={() => void session.toggleReminder(row)}>
                      {row.done ? "Done" : "Open"}
                    </button>
                    {" "}{row.title}
                  </p>
                ))}
              </div>
              <form onSubmit={(event) => { event.preventDefault(); void session.addReminder(); }}>
                <input aria-label="Reminder" value={session.reminderTitle} onChange={(event) => session.setReminderTitle(event.target.value)} placeholder="Call the client" />
                <button className="ghost" type="submit">Add</button>
              </form>
            </div>
          </div>
        )}

        {session.screen === "profile" && (
          <div className="page">
            <h1>Profile</h1>
            <div className="card">
              <div className="avatar" aria-hidden="true">{session.profile ? session.profile.name.slice(0, 1) : "?"}</div>
              <div>
                <strong>{session.profile ? session.profile.name : "Not signed in"}</strong>
                <p className="muted">{session.profile ? session.profile.email : "The desktop app loads this account from the local backend."}</p>
                <p className="muted">Local account on this computer.</p>
                <form onSubmit={(event) => { event.preventDefault(); void session.deleteAccount(); }}>
                  <input aria-label="Password" type="password" value={session.accountPassword} onChange={(event) => session.setAccountPassword(event.target.value)} placeholder="Password to delete account" />
                  <button className="ghost" type="submit">Delete account</button>
                </form>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
