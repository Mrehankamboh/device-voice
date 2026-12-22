import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { AssistantState, Screen } from "@voice/shared-types";
import { barHeights, connectionLabel, micLabel, palette, stateLabel, type } from "@voice/shared-utils";
import { usePhoneSession } from "./session";

const screens: Screen[] = ["assistant", "history", "settings", "profile"];

/**
 * The sound meter animates on its own timer, and only while Voice is listening, thinking or speaking,
 * so the rest of the app does not re-render every frame.
 */
function Wave({ state, color }: { state: AssistantState; color: string }) {
  const [tick, setTick] = useState(0);
  const moving = state === "listening" || state === "processing" || state === "speaking";
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => setTick((value) => value + 1), 140);
    return () => clearInterval(timer);
  }, [moving]);
  return (
    <View style={styles.wave}>
      {barHeights(state, tick).map((height, index) => (
        <View key={index} style={[styles.bar, { backgroundColor: color, height: 6 + height * 22 }]} />
      ))}
    </View>
  );
}

export function App() {
  const session = usePhoneSession();
  const colors = palette[session.theme];
  const openShortcut = useRef(session.openFromShortcut);
  openShortcut.current = session.openFromShortcut;
  const busy = session.state === "listening" || session.state === "processing" || session.state === "speaking";
  const core = session.state === "error" ? colors.danger : session.state === "interrupted" ? colors.warn : colors.accent;

  useEffect(() => {
    const open = (url: string | null) => {
      if (url?.startsWith("voice://listen")) openShortcut.current();
    };
    void Linking.getInitialURL().then(open);
    const subscription = Linking.addEventListener("url", (event) => open(event.url));
    return () => subscription.remove();
  }, []);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}>
      <View style={styles.statusRow}>
        <Text style={[styles.pill, { color: colors.text, borderColor: colors.line }]}>{connectionLabel(session.connection)}</Text>
        <Text style={[styles.pill, { color: session.mic === "denied" ? colors.danger : colors.text, borderColor: colors.line }]}>{micLabel(session.mic)}</Text>
        {session.recording ? <Text style={[styles.pill, { color: colors.danger, borderColor: colors.danger }]}>Recording</Text> : null}
      </View>
      <ScrollView contentContainerStyle={styles.page}>
        {!session.user ? (
          <View style={styles.stack}>
            <Text style={[styles.title, { color: colors.text }]}>Sign in</Text>
            <Text style={{ color: colors.muted }}>The account stays on this computer. The Gemini key never comes to the phone.</Text>
            {session.creating ? (
              <TextInput value={session.name} onChangeText={session.setName} placeholder="Name" placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.line, backgroundColor: colors.surface }]} />
            ) : null}
            <TextInput value={session.email} onChangeText={session.setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="Email" placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.line, backgroundColor: colors.surface }]} />
            <TextInput value={session.password} onChangeText={session.setPassword} secureTextEntry placeholder="Password" placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.line, backgroundColor: colors.surface }]} />
            {session.notice ? <Text style={{ color: colors.danger }}>{session.notice}</Text> : null}
            <Pressable style={[styles.send, { backgroundColor: colors.accent }]} onPress={() => void session.submitAuth()}>
              <Text style={{ color: colors.accentText }}>{session.creating ? "Create account" : "Sign in"}</Text>
            </Pressable>
            <Pressable onPress={() => session.setCreating(!session.creating)}>
              <Text style={{ color: colors.muted }}>{session.creating ? "I already have an account" : "Create an account"}</Text>
            </Pressable>
          </View>
        ) : null}
        {session.user && session.screen === "assistant" && (
          <View style={styles.stack}>
            <View style={[styles.orb, { borderColor: colors.line }]}>
              <View style={[styles.core, { backgroundColor: core, transform: [{ scale: busy ? 0.92 : 1 }] }]} />
            </View>
            <Wave state={session.state} color={colors.text} />
            <Text style={[styles.state, { color: colors.muted }]}>{stateLabel[session.state]}</Text>
            {session.recording ? <Text style={{ color: colors.danger, textAlign: "center" }}>Microphone is recording</Text> : null}
            <Pressable accessibilityLabel={busy ? "Stop" : "Microphone"} style={[styles.mic, { backgroundColor: busy ? colors.surface : colors.accent, borderColor: colors.line }]} onPress={() => void session.onMic()}>
              <Text style={{ color: busy ? colors.text : colors.accentText }}>{busy ? "Stop" : "Mic"}</Text>
            </Pressable>
            <Text style={{ color: session.state === "error" ? colors.danger : colors.muted, textAlign: "center" }}>{session.notice || session.decision.reason}</Text>
            {session.confirm ? (
              <View style={styles.row}>
                <Pressable style={[styles.send, { backgroundColor: colors.accent, flex: 1 }]} onPress={() => void session.allowPending()}><Text style={{ color: colors.accentText }}>Allow</Text></Pressable>
                <Pressable style={[styles.send, { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1, flex: 1 }]} onPress={() => void session.cancelPending()}><Text style={{ color: colors.text }}>Cancel</Text></Pressable>
              </View>
            ) : null}
            {session.messages.length === 0 ? <Text style={{ color: colors.muted }}>No messages yet.</Text> : session.messages.slice(-6).map((item) => (
              <View key={item.id} style={[styles.bubble, item.role === "user" ? styles.user : null, { borderColor: colors.line, backgroundColor: item.role === "user" ? "transparent" : colors.surface }]}>
                <Text style={{ color: colors.text }}>{item.text}</Text>
                <Text style={{ color: colors.muted, fontSize: type.caption }}>{item.at}</Text>
              </View>
            ))}
            <TextInput value={session.draft} onChangeText={session.onDraft} placeholder="Type a message" placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.line, backgroundColor: colors.surface }]} />
            <Pressable style={[styles.send, { backgroundColor: colors.accent }]} onPress={session.onSend}>
              <Text style={{ color: colors.accentText }}>Send</Text>
            </Pressable>
          </View>
        )}
        {session.user && session.screen === "history" && (
          <View style={styles.stack}>
            <Text style={[styles.title, { color: colors.text }]}>History</Text>
            <Text style={{ color: colors.muted }}>Saved by the local backend for this account.</Text>
            <Pressable style={[styles.send, { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1 }]} onPress={() => void session.clearHistory()}>
              <Text style={{ color: colors.text }}>Clear history</Text>
            </Pressable>
            {session.history.length === 0 ? <Text style={{ color: colors.muted }}>No conversations yet.</Text> : session.history.map((item) => (
              <View key={item.id} style={[styles.history, { borderColor: colors.line }]}>
                <Text style={{ color: colors.text }}>{item.title}</Text>
                <Text style={{ color: colors.muted }}>{item.messages[0]?.text}</Text>
                <View style={styles.row}>
                  <Pressable onPress={() => void session.openHistory(item.id)}><Text style={{ color: colors.text }}>Open</Text></Pressable>
                  <Pressable onPress={() => void session.deleteHistory(item.id)}><Text style={{ color: colors.danger }}>Delete</Text></Pressable>
                </View>
              </View>
            ))}
            {session.opened ? session.opened.messages.map((message) => (
              <Text key={message.id} style={{ color: colors.text }}>{message.role}: {message.text}</Text>
            )) : null}
            {session.notice ? <Text style={{ color: colors.danger }}>{session.notice}</Text> : null}
          </View>
        )}
        {session.user && session.screen === "settings" && (
          <View style={styles.stack}>
            <Text style={[styles.title, { color: colors.text }]}>Settings</Text>
            <View style={styles.row}>
              <Pressable style={[styles.choice, session.theme === "light" ? { backgroundColor: colors.surface } : null, { borderColor: colors.line }]} onPress={() => void session.setTheme("light")}><Text style={{ color: colors.text }}>Light</Text></Pressable>
              <Pressable style={[styles.choice, session.theme === "dark" ? { backgroundColor: colors.surface } : null, { borderColor: colors.line }]} onPress={() => void session.setTheme("dark")}><Text style={{ color: colors.text }}>Dark</Text></Pressable>
            </View>
            <Text style={{ color: colors.text }}>{session.listeningEnabled ? "Listening is on" : "Listening is off"}</Text>
            <Pressable style={[styles.send, { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1 }]} onPress={() => session.setListeningEnabled(!session.listeningEnabled)}>
              <Text style={{ color: colors.text }}>{session.listeningEnabled ? "Stop listening" : "Start listening"}</Text>
            </Pressable>
            {session.platform === "android" && session.wakeModelInstalled ? (
              <Pressable style={[styles.send, { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1 }]} onPress={() => void session.setBackground(!session.foregroundService)}>
                <Text style={{ color: colors.text }}>{session.foregroundService ? "Stop background listening" : "Allow background listening"}</Text>
              </Pressable>
            ) : null}
            {session.platform === "android" && !session.wakeModelInstalled ? (
              <Text style={{ color: colors.muted }}>Background listening is off in this build: it needs a local wake-word model, and none is installed. The Mic button works while Voice is open.</Text>
            ) : null}
            {session.platform === "ios" ? <Text style={{ color: colors.muted }}>iOS uses the microphone only while Voice is open. A Shortcut named Ask Voice can open the app. It cannot listen in the background.</Text> : null}
            {session.platform === "web" ? <Text style={{ color: colors.muted }}>This browser is a preview. Android can listen with a visible notification. iOS listens only while the app is open.</Text> : null}
            <Text style={{ color: colors.muted }}>{session.decision.reason}</Text>
            <Text style={{ color: colors.muted }}>{session.voiceNote}</Text>
            <Text style={[styles.title, { color: colors.text, fontSize: type.title }]}>Data sharing</Text>
            <Text style={{ color: colors.muted }}>Free-tier Gemini may let Google use prompts and replies to improve its products. This app does not switch to a paid model. Sharing stays off until you turn it on.</Text>
            <Pressable style={[styles.send, { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1 }]} onPress={() => void session.setSharing(!session.sharePrompts)}>
              <Text style={{ color: colors.text }}>{session.sharePrompts ? "Stop sharing" : "Share questions"}</Text>
            </Pressable>
            <Text style={[styles.title, { color: colors.text, fontSize: type.title }]}>Language</Text>
            <View style={styles.row}>
              {(["en", "ur", "hi"] as const).map((item) => (
                <Pressable key={item} style={[styles.choice, session.language === item ? { backgroundColor: colors.surface } : null, { borderColor: colors.line }]} onPress={() => void session.setLanguage(item)}>
                  <Text style={{ color: colors.text }}>{item}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.title, { color: colors.text, fontSize: type.title }]}>Memory</Text>
            <Text style={{ color: colors.muted }}>Saved only when you allow it. Passwords are refused.</Text>
            {session.memories.map((item) => (
              <Pressable key={item.id} onPress={() => void session.deleteMemory(item.id)}><Text style={{ color: colors.text }}>Delete · {item.note}</Text></Pressable>
            ))}
            <TextInput value={session.memoryDraft} onChangeText={session.setMemoryDraft} placeholder="A personal fact" placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.line, backgroundColor: colors.surface }]} />
            <Pressable style={[styles.send, { backgroundColor: colors.accent }]} onPress={() => void session.addMemory()}><Text style={{ color: colors.accentText }}>Save memory</Text></Pressable>
            <Text style={[styles.title, { color: colors.text, fontSize: type.title }]}>Notes</Text>
            {session.notes.map((item) => (
              <Pressable key={item.id} onPress={() => void session.deleteNote(item.id)}><Text style={{ color: colors.text }}>{item.title}</Text></Pressable>
            ))}
            <TextInput value={session.noteDraft} onChangeText={session.setNoteDraft} placeholder="Write a note" placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.line, backgroundColor: colors.surface }]} />
            <Pressable style={[styles.send, { backgroundColor: colors.accent }]} onPress={() => void session.addNote()}><Text style={{ color: colors.accentText }}>Add note</Text></Pressable>
            <Text style={[styles.title, { color: colors.text, fontSize: type.title }]}>Reminders</Text>
            {session.reminders.length === 0 ? <Text style={{ color: colors.muted }}>None yet.</Text> : session.reminders.map((item) => (
              <Pressable key={item.id} onPress={() => void session.toggleReminder(item)}>
                <Text style={{ color: item.done ? colors.muted : colors.text }}>{item.done ? "Done" : "Open"} · {item.title}</Text>
              </Pressable>
            ))}
            <TextInput value={session.reminderTitle} onChangeText={session.setReminderTitle} placeholder="Remind me" placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.line, backgroundColor: colors.surface }]} />
            <Pressable style={[styles.send, { backgroundColor: colors.accent }]} onPress={() => void session.addReminder()}><Text style={{ color: colors.accentText }}>Add reminder</Text></Pressable>
            {session.notice ? <Text style={{ color: colors.danger }}>{session.notice}</Text> : null}
          </View>
        )}
        {session.user && session.screen === "profile" && (
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.line }]}>
            <View style={[styles.avatar, { backgroundColor: colors.accent }]}>
              <Text style={{ color: colors.accentText, fontSize: 20 }}>{session.user.name.slice(0, 1)}</Text>
            </View>
            <Text style={[styles.title, { color: colors.text }]}>{session.user.name}</Text>
            <Text style={{ color: colors.muted }}>{session.user.email}</Text>
            <Text style={{ color: colors.muted }}>Devices on this account</Text>
            {session.devices.map((item) => (
              <Text key={item.id} style={{ color: colors.text }}>{item.platform} · {item.name}</Text>
            ))}
            <TextInput value={session.accountPassword} onChangeText={session.setAccountPassword} secureTextEntry placeholder="Password to delete account" placeholderTextColor={colors.muted} style={[styles.input, { color: colors.text, borderColor: colors.line, backgroundColor: colors.bg }]} />
            <Pressable style={[styles.send, { backgroundColor: colors.bg, borderColor: colors.line, borderWidth: 1 }]} onPress={() => void session.deleteAccount()}>
              <Text style={{ color: colors.danger }}>Delete account</Text>
            </Pressable>
            <Pressable style={[styles.send, { backgroundColor: colors.bg, borderColor: colors.line, borderWidth: 1 }]} onPress={() => void session.signOut()}>
              <Text style={{ color: colors.text }}>Sign out</Text>
            </Pressable>
            {session.notice ? <Text style={{ color: colors.danger }}>{session.notice}</Text> : null}
          </View>
        )}
      </ScrollView>
      {session.user ? (
        <View style={[styles.tabs, { borderColor: colors.line, backgroundColor: colors.bg }]}>
          {screens.map((item) => (
            <Pressable key={item} style={styles.tab} onPress={() => session.setScreen(item)}>
              <Text style={{ color: session.screen === item ? colors.text : colors.muted }}>{item[0].toUpperCase() + item.slice(1)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  page: { padding: 20, gap: 16, flexGrow: 1 },
  stack: { gap: 12 },
  statusRow: { flexDirection: "row", gap: 8, paddingHorizontal: 20, paddingTop: 8, flexWrap: "wrap" },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, fontSize: 12, overflow: "hidden" },
  title: { fontSize: type.display, fontWeight: "600" },
  state: { letterSpacing: 2, textTransform: "uppercase", fontSize: type.caption, textAlign: "center" },
  orb: { width: 148, height: 148, borderRadius: 74, borderWidth: 1, alignSelf: "center", alignItems: "center", justifyContent: "center" },
  core: { width: 96, height: 96, borderRadius: 48 },
  wave: { height: 32, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 },
  bar: { width: 3, borderRadius: 99, opacity: 0.85 },
  mic: { width: 64, height: 64, borderRadius: 32, alignSelf: "center", alignItems: "center", justifyContent: "center", borderWidth: 1 },
  bubble: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 4, maxWidth: "86%" },
  user: { alignSelf: "flex-end" },
  input: { borderWidth: 1, borderRadius: 14, padding: 12 },
  send: { borderRadius: 14, paddingVertical: 12, alignItems: "center" },
  history: { borderTopWidth: 1, paddingTop: 10, gap: 4 },
  row: { flexDirection: "row", gap: 16 },
  choice: { borderWidth: 1, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
  card: { borderWidth: 1, borderRadius: 18, padding: 18, gap: 8 },
  avatar: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
  tabs: { flexDirection: "row", borderTopWidth: 1, paddingVertical: 10, paddingHorizontal: 8 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 8 },
});
