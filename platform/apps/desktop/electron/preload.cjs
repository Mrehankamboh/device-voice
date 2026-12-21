const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  minimize: () => ipcRenderer.send("window:minimize"),
  close: () => ipcRenderer.send("window:close"),
  turn: (text) => ipcRenderer.invoke("assistant:turn", text),
  history: (query) => ipcRenderer.invoke("assistant:history", query),
  conversation: (id) => ipcRenderer.invoke("assistant:conversation", id),
  memories: () => ipcRenderer.invoke("assistant:memories"),
  addMemory: (note) => ipcRenderer.invoke("assistant:memory-add", note),
  updateMemory: (id, note) => ipcRenderer.invoke("assistant:memory-update", { id, note }),
  deleteMemory: (id) => ipcRenderer.invoke("assistant:memory-delete", id),
  notes: () => ipcRenderer.invoke("assistant:notes"),
  addNote: (body) => ipcRenderer.invoke("assistant:note-add", body),
  deleteNote: (id) => ipcRenderer.invoke("assistant:note-delete", id),
  setLanguage: (language) => ipcRenderer.invoke("assistant:language", language),
  settings: () => ipcRenderer.invoke("assistant:settings"),
  setSharing: (enabled) => ipcRenderer.invoke("assistant:sharing", enabled),
  clearHistory: () => ipcRenderer.invoke("assistant:clear-history"),
  deleteAccount: (password) => ipcRenderer.invoke("assistant:delete-account", password),
  reminders: () => ipcRenderer.invoke("assistant:reminders"),
  setReminderDone: (id, done) => ipcRenderer.invoke("assistant:reminder-done", { id, done }),
  status: () => ipcRenderer.invoke("assistant:status"),
  setListening: (enabled) => ipcRenderer.invoke("assistant:listening", enabled),
  setStartup: (enabled) => ipcRenderer.invoke("assistant:startup", enabled),
  interrupt: () => ipcRenderer.invoke("assistant:interrupt"),
  transcribe: (bytes) => ipcRenderer.invoke("assistant:transcribe", bytes),
  listen: () => ipcRenderer.invoke("assistant:listen"),
  hear: (bytes) => ipcRenderer.invoke("assistant:hear", bytes),
  hearWake: (bytes) => ipcRenderer.invoke("assistant:hear-wake", bytes),
  speak: (text) => ipcRenderer.invoke("assistant:speak", text),
  wakeHit: () => ipcRenderer.invoke("assistant:wake-hit"),
  holdWake: () => ipcRenderer.invoke("assistant:wake-hold"),
  wakeAck: () => ipcRenderer.invoke("assistant:wake-ack"),
  releaseWake: () => ipcRenderer.invoke("assistant:wake-release"),
  onWake: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on("assistant:wake", wrapped);
    return () => ipcRenderer.removeListener("assistant:wake", wrapped);
  },
});
