import { Peer, type DataConnection } from 'peerjs';

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeRoomCode(): string {
  let c = '';
  for (let i = 0; i < 6; i++) c += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return c;
}
export const prefixFor = (code: string) => 'schaetzpoker1-' + code.toUpperCase();

/** Eindeutige, wiederverwendbare Peer-ID (Reconnect an denselben Platz). */
export function clientPeerId(code: string, secret: string) {
  return prefixFor(code) + '-' + secret;
}

function randomSecret(): string {
  return Array.from({ length: 10 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
}

export function storedSecret(): string {
  let s = localStorage.getItem('sp-client-secret');
  if (!s) {
    s = randomSecret();
    localStorage.setItem('sp-client-secret', s);
  }
  return s;
}

/**
 * ICE-Server: STUN für Server-Reflexive Kandidaten plus TURN für Relay.
 * Die PeerJS-Cloud-TURN-Server (eu-0/us-0.turn.peerjs.com) sind per DNS
 * nicht mehr erreichbar (NXDOMAIN), und openrelay.metered.ca löst auf eine
 * Blackhole-IP auf – beide liefern keine Relay-Kandidaten mehr. Deshalb:
 * Metered Open Relay (kostenloser Account, 20 GB/Monat) über
 * global.relay.metered.ca mit den im Dashboard erzeugten Credentials.
 * Ohne funktionierendes TURN scheitert der Beitritt für Spieler hinter
 * CGNAT/symmetrischem NAT (typisch: Handy im Mobilfunknetz), während
 * Heim-WLAN-Spieler oft schon per STUN durchkommen.
 * HINWEIS: Die Credentials stehen clientseitig im Code (bei öffentlichem
 * Repo für jeden einsehbar). Bei Missbrauch im Metered-Dashboard neu
 * ausstellen und hier ersetzen.
 */
const METERED_USERNAME = 'd85854cfb89017f89d4a37cb';
const METERED_CREDENTIAL = 'wI+/mhleAZvQ1sYw';
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.relay.metered.ca:80' },
  { urls: 'turn:global.relay.metered.ca:80', username: METERED_USERNAME, credential: METERED_CREDENTIAL },
  { urls: 'turn:global.relay.metered.ca:80?transport=tcp', username: METERED_USERNAME, credential: METERED_CREDENTIAL },
  { urls: 'turn:global.relay.metered.ca:443', username: METERED_USERNAME, credential: METERED_CREDENTIAL },
  { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: METERED_USERNAME, credential: METERED_CREDENTIAL },
];
const PEER_OPTS = { config: { iceServers: ICE_SERVERS } };

/** Aussagekräftiger Fehler aus einem PeerJS-Fehler bauen. */
function peerError(e: Error, context: string): Error {
  const type = (e as { type?: string }).type ?? '';
  console.error(`[Netzwerk] ${context} PeerJS-Fehler type=${type || '?'}: ${e.message}`);
  if (type === 'peer-unavailable') return new Error('Raum nicht gefunden oder Host ist offline. Bitte Code prüfen.');
  if (type === 'unavailable-id') return new Error('Peer-ID bereits vergeben (z. B. zweiter Tab im selben Browser).');
  if (type === 'network' || type === 'disconnected' || type === 'server-error') {
    return new Error('Verbindungs-Server nicht erreichbar (Internet/Blockade?). Bitte später erneut versuchen.');
  }
  return e;
}

export class Net {
  peer: Peer | null = null;
  conns = new Map<string, DataConnection>(); // remote peerId -> conn (host side)
  hostConn: DataConnection | null = null;     // client side
  onData: ((data: unknown, peerId: string) => void) | null = null;
  onConn: ((peerId: string) => void) | null = null;
  onClose: ((peerId: string) => void) | null = null;
  myId = '';

  async host(code: string): Promise<string> {
    this.peer = new Peer(prefixFor(code), PEER_OPTS);
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('PeerJS: Zeitüberschreitung beim Erstellen des Raums (Internet nötig?)')), 20000);
      this.peer!.on('open', id => { clearTimeout(t); this.myId = id; res(id); });
      this.peer!.on('error', (e: Error) => { clearTimeout(t); rej(peerError(e, 'Host')); });
      this.peer!.on('connection', (c: DataConnection) => {
        c.on('open', () => { this.conns.set(c.peer, c); this.onConn?.(c.peer); });
        c.on('data', (d: unknown) => this.onData?.(d, c.peer));
        c.on('close', () => { this.conns.delete(c.peer); this.onClose?.(c.peer); });
        c.on('error', () => { this.conns.delete(c.peer); this.onClose?.(c.peer); });
      });
    });
  }

  async join(code: string): Promise<string> {
    return this.joinAttempt(code, true);
  }

  private async joinAttempt(code: string, retryOnIdCollision: boolean): Promise<string> {
    this.peer = new Peer(clientPeerId(code, storedSecret()), PEER_OPTS);
    return new Promise((res, rej) => {
      let settled = false;
      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        // ID-Kollision (z. B. Beitritt in zweitem Tab desselben Browsers):
        // mit frischem Secret einmal neu versuchen.
        if (retryOnIdCollision && (e as { type?: string }).type === 'unavailable-id') {
          localStorage.setItem('sp-client-secret', randomSecret());
          try { this.peer?.destroy(); } catch { /* noop */ }
          void this.joinAttempt(code, false).then(res, rej);
          return;
        }
        rej(peerError(e, 'Join'));
      };
      // Großzügig bemessen: ICE-Gathering inkl. TURN-Allokation kann
      // je nach Netzwerk/Relay 10-30 s brauchen, bevor der DataChannel offen ist.
      const t = setTimeout(() => fail(new Error('Zeitüberschreitung beim Verbinden zum Host (45s). Host online? Hinter einer strengen NAT/Firewall (z. B. Mobilfunk) kann die Verbindung am TURN-Relay scheitern.')), 45000);
      this.peer!.on('open', (id: string) => {
        this.myId = id;
        const c = this.peer!.connect(prefixFor(code));
        this.hostConn = c;
        c.on('open', () => { if (!settled) { settled = true; clearTimeout(t); res(id); } });
        c.on('data', (d: unknown) => this.onData?.(d, prefixFor(code)));
        c.on('error', (e: Error) => fail(e));
        c.on('close', () => {
          this.onClose?.(prefixFor(code));
          if (!settled) fail(new Error('Verbindung zum Host wurde geschlossen, bevor sie aufgebaut war.'));
        });
      });
      this.peer!.on('error', (e: Error) => fail(e));
    });
  }

  sendTo(peerId: string, msg: unknown) {
    const c = this.conns.get(peerId);
    if (c && c.open) c.send(msg);
  }
  sendHost(msg: unknown) { if (this.hostConn?.open) this.hostConn.send(msg); }
  destroy() { try { this.peer?.destroy(); } catch { /* noop */ } this.peer = null; this.conns.clear(); this.hostConn = null; }
}
