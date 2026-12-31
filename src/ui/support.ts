/**
 * Support-Ticket-System (ohne Backend, GitHub Pages ist statisch):
 * - Wenn SUPPORT_WEBHOOK_URL gesetzt ist (Discord-Webhook des Entwicklers),
 *   wird das Ticket zusätzlich als Discord-Nachricht (Embed) dorthin gepostet.
 * - Immer möglich: Ticket lokal im Browser speichern + als GitHub-Issue
 *   (vorbefüllter Link) oder als kopierter Text an den Entwickler schicken.
 *
 * Entwickler-Einrichtung (einmalig):
 * Eigene Discord-Server-Einstellungen -> Integrationen -> Webhooks ->
 * Neuer Webhook (Zielkanal z. B. #tickets) -> URL kopieren und unten eintragen.
 * ACHTUNG: Die URL steht dann im Client-Code (öffentliches Repo) – jeder kann
 * damit Nachrichten in den Kanal posten. Für ein Freundesspiel ok; bei Spam
 * im Discord einfach einen neuen Webhook erzeugen und hier ersetzen.
 */
export const SUPPORT_WEBHOOK_URL = '';

export type SupportCategory = 'Bug' | 'Verbesserung' | 'Frage' | 'Sonstiges';

export interface SupportTicket {
  id: string;
  ts: string; // ISO-Zeit
  name: string;
  category: SupportCategory;
  message: string;
  context: Record<string, string>;
}

const STORE_KEY = 'sp-support-tickets';

export function makeTicketId(): string {
  return 'TKT-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
}

export function ticketToText(t: SupportTicket): string {
  const ctx = Object.entries(t.context).map(([k, v]) => `- ${k}: ${v}`).join('\n');
  return [
    `Support-Ticket ${t.id} (${t.category})`,
    `Von: ${t.name || 'Anonym'}`,
    `Zeit: ${t.ts}`,
    '',
    t.message,
    '',
    '--- Kontext ---',
    ctx || '(keine Infos)',
  ].join('\n');
}

export function githubIssueUrl(t: SupportTicket): string {
  const title = encodeURIComponent(`[${t.category}] ${t.message.split('\n')[0].slice(0, 80) || 'Support-Anfrage'}`);
  const body = encodeURIComponent(ticketToText(t));
  return `https://github.com/Boiii00/schaetzpoker/issues/new?title=${title}&body=${body}`;
}

/** Ticket an den (optionalen) Discord-Webhook senden. Gibt true zurück, wenn gepostet wurde. */
export async function submitToWebhook(t: SupportTicket): Promise<boolean> {
  const url = SUPPORT_WEBHOOK_URL.trim();
  if (!url) return false;
  const ctx = Object.entries(t.context).slice(0, 10).map(([k, v]) => ({ name: k.slice(0, 60), value: String(v).slice(0, 200) || '-', inline: true }));
  const embed: Record<string, unknown> = {
    title: `${t.category}: ${t.message.split('\n')[0].slice(0, 100) || 'Support-Anfrage'}`,
    description: t.message.slice(0, 1500),
    color: t.category === 'Bug' ? 0xe11d2e : 0xffaa00,
    footer: { text: `${t.id} · ${t.name || 'Anonym'} · ${t.ts.slice(0, 16).replace('T', ' ')}` },
  };
  if (ctx.length) embed.fields = ctx;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: '🐞 Neues Schätzpoker-Ticket', embeds: [embed] }) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Tickets lokal im Browser merken (Verlauf + Kopieren), neueste zuerst, max. 20. */
export function loadTickets(): SupportTicket[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as SupportTicket[];
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

export function saveTicket(t: SupportTicket): void {
  try {
    const all = [t, ...loadTickets()].slice(0, 20);
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch { /* voll/gesperrt: ignorieren */ }
}
