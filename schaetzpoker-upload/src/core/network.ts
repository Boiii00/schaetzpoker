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
export function storedSecret(): string {
  let s = localStorage.getItem('sp-client-secret');
  if (!s) {
    s = Array.from({ length: 10 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
    localStorage.setItem('sp-client-secret', s);
  }
  return s;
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
    this.peer = new Peer(prefixFor(code));
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('PeerJS: Zeitüberschreitung beim Erstellen des Raums (Internet nötig?)')), 15000);
      this.peer!.on('open', id => { clearTimeout(t); this.myId = id; res(id); });
      this.peer!.on('error', (e: Error) => { clearTimeout(t); rej(e); });
      this.peer!.on('connection', (c: DataConnection) => {
        c.on('open', () => { this.conns.set(c.peer, c); this.onConn?.(c.peer); });
        c.on('data', (d: unknown) => this.onData?.(d, c.peer));
        c.on('close', () => { this.conns.delete(c.peer); this.onClose?.(c.peer); });
        c.on('error', () => { this.conns.delete(c.peer); this.onClose?.(c.peer); });
      });
    });
  }

  async join(code: string): Promise<string> {
    this.peer = new Peer(clientPeerId(code, storedSecret()));
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('Raum nicht gefunden oder Host ist offline. Bitte Code prüfen.')), 15000);
      this.peer!.on('open', (id: string) => {
        this.myId = id;
        const c = this.peer!.connect(prefixFor(code), { reliable: true });
        this.hostConn = c;
        c.on('open', () => { clearTimeout(t); res(id); });
        c.on('data', (d: unknown) => this.onData?.(d, prefixFor(code)));
        c.on('error', (e: Error) => { clearTimeout(t); rej(e); });
        c.on('close', () => this.onClose?.(prefixFor(code)));
      });
      this.peer!.on('error', (e: Error) => { clearTimeout(t); rej(e); });
    });
  }

  sendTo(peerId: string, msg: unknown) {
    const c = this.conns.get(peerId);
    if (c && c.open) c.send(msg);
  }
  sendHost(msg: unknown) { if (this.hostConn?.open) this.hostConn.send(msg); }
  destroy() { try { this.peer?.destroy(); } catch { /* noop */ } this.peer = null; this.conns.clear(); this.hostConn = null; }
}
