import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Contact = { name: string; phone: string };

export function normalizePhone(input: string): string | null {
  let digits = input.replace(/[^\d]/g, "");
  if (/^0\d{10}$/.test(digits)) digits = `92${digits.slice(1)}`;
  if (!/^\d{10,15}$/.test(digits)) return null;
  return digits;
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

export function findContact(who: string, contacts: Contact[]): { name: string; phone: string } | null {
  const direct = normalizePhone(who);
  if (direct) return { name: who.trim(), phone: direct };
  const query = who.trim().toLowerCase();
  if (query.length < 2 || query.length > 80) return null;
  const hit =
    contacts.find((contact) => contact.name.toLowerCase() === query) ??
    contacts.find((contact) => contact.name.toLowerCase().includes(query));
  if (!hit) return null;
  return { name: hit.name, phone: hit.phone };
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
