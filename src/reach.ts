import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_COUNTRY_CODE } from "./config.js";

export type Contact = { name: string; phone: string };

export function normalizePhone(input: string, country = DEFAULT_COUNTRY_CODE): string | null {
  const plus = /^\s*\+/.test(input);
  let digits = input.replace(/[^\d]/g, "");
  if (plus) {
    // already international
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (/^0\d{10}$/.test(digits)) {
    digits = `${country}${digits.slice(1)}`;
  } else if (/^3\d{9}$/.test(digits)) {
    digits = `${country}${digits}`;
  }
  if (!/^[1-9]\d{10,14}$/.test(digits)) return null;
  return digits;
}

export function isPhoneLike(input: string): boolean {
  return /^\s*\+?\d[\d\s().-]*$/.test(input);
}

export function contactsFromJson(text: string): Contact[] {
  try {
    const data = JSON.parse(text) as unknown;
    if (!Array.isArray(data)) return [];
    const contacts: Contact[] = [];
    for (const item of data) {
      if (!item || typeof item !== "object") continue;
      const name = String((item as { name?: unknown }).name ?? "").trim();
      const phone = normalizePhone(String((item as { phone?: unknown }).phone ?? ""));
      if (!name || !phone) continue;
      contacts.push({ name, phone });
      if (contacts.length >= 500) break;
    }
    return contacts;
  } catch {
    return [];
  }
}

export function contactsFromXml(xml: string): Contact[] {
  const name = /<(?:c:)?FormattedName>([^<]+)<\/(?:c:)?FormattedName>/i.exec(xml)?.[1]?.trim() ?? "";
  const phones = [...xml.matchAll(/<(?:c:)?Number>([^<]+)<\/(?:c:)?Number>/gi)].map((match) => normalizePhone(match[1]));
  const phone = phones.find((item) => item);
  if (!name || !phone) return [];
  return [{ name, phone }];
}

export type ContactMatch =
  | { kind: "number" | "exact" | "word"; name: string; phone: string }
  | { kind: "ambiguous"; names: string[] }
  | { kind: "none" };

// Words that point at a person without naming one. They match only a contact saved under exactly that name.
const NOT_A_NAME = new Set(["me", "him", "her", "them", "us", "you", "it", "mom", "mum", "dad", "someone", "somebody", "anyone", "back", "home", "mujhe", "usko", "isko"]);

function nameKey(text: string): string {
  return text.toLowerCase().replace(/[?.!,،۔؟"']/g, " ").replace(/\s+/g, " ").trim();
}

function uniqueByPhone(hits: Contact[]): Contact[] {
  const seen = new Set<string>();
  return hits.filter((hit) => {
    if (seen.has(hit.phone)) return false;
    seen.add(hit.phone);
    return true;
  });
}

export function matchContact(who: string, contacts: Contact[]): ContactMatch {
  if (isPhoneLike(who)) {
    const direct = normalizePhone(who);
    return direct ? { kind: "number", name: direct, phone: direct } : { kind: "none" };
  }
  const query = nameKey(who);
  if (query.length < 2 || query.length > 80) return { kind: "none" };
  const pick = (hits: Contact[], kind: "exact" | "word"): ContactMatch | null => {
    const unique = uniqueByPhone(hits);
    if (unique.length === 1) return { kind, name: unique[0].name, phone: unique[0].phone };
    if (unique.length > 1) return { kind: "ambiguous", names: unique.map((hit) => hit.name).slice(0, 5) };
    return null;
  };
  const exact = pick(contacts.filter((contact) => nameKey(contact.name) === query), "exact");
  if (exact) return exact;
  if (query.length < 3 || NOT_A_NAME.has(query)) return { kind: "none" };
  const words = pick(contacts.filter((contact) => ` ${nameKey(contact.name)} `.includes(` ${query} `)), "word");
  return words ?? { kind: "none" };
}

export function whichOne(names: string[]): string {
  const list = names.length <= 2 ? names.join(" or ") : `${names.slice(0, -1).join(", ")}, or ${names[names.length - 1]}`;
  return `Which one: ${list}? Say the full name.`;
}

export function findContact(who: string, contacts: Contact[]): { name: string; phone: string } | null {
  const match = matchContact(who, contacts);
  if (match.kind === "none" || match.kind === "ambiguous") return null;
  return { name: match.name, phone: match.phone };
}

export function loadContacts(root: string): Contact[] {
  const contacts: Contact[] = [];
  const file = path.join(root, "contacts.json");
  if (fs.existsSync(file)) contacts.push(...contactsFromJson(fs.readFileSync(file, "utf8")));
  const folder = path.join(os.homedir(), "Contacts");
  if (fs.existsSync(folder)) {
    for (const name of fs.readdirSync(folder).filter((item) => item.toLowerCase().endsWith(".contact")).slice(0, 200)) {
      contacts.push(...contactsFromXml(fs.readFileSync(path.join(folder, name), "utf8")));
    }
  }
  return contacts;
}

export function whatsAppChatUrl(phone: string): string {
  const safe = normalizePhone(phone);
  if (!safe) throw new Error("phone");
  return `https://wa.me/${safe}`;
}

export function whatsAppUrl(phone: string, message: string): string {
  const safe = normalizePhone(phone);
  if (!safe) throw new Error("phone");
  return `https://wa.me/${safe}?text=${encodeURIComponent(message.slice(0, 400))}`;
}
