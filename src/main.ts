import './styles.css';
import { Net, makeRoomCode, storedSecret } from './core/network';
import {
  createGame, makePlayer, startRound, finishEstimating, revealHint1, revealHint2,
  revealAnswer, applyAction, autoAction, submitEstimate, abortRound, sanitizeFor, allEstimatesIn, canUserEstimate, autoProgressStep, noOneCanAct, removePlayer,
} from './core/game';
import { QUESTIONS } from './core/questions';
import { computeDrinkAssignments, drinkRulesSummary, drinkModeLabel } from './core/drinking';
import { fmt, isInGame } from './core/poker';
import { evaluate, pickReel, SLOT_STAKE, exactRtp } from './core/slot';
import { sound } from './ui/sound';
import { githubIssueUrl, loadTickets, makeTicketId, saveTicket, submitToWebhook, ticketToText, type SupportCategory, type SupportTicket } from './ui/support';
import type { ActionType, DrinkMode, GameState, HostMode, Player, Question, Role } from './types';
import QRCode from 'qrcode';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const $$ = (s: string) => [...document.querySelectorAll(s)] as HTMLElement[];
const esc = (t: unknown) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const now = () => Date.now();

const AVATARS = ['🦊', '🐼', '🦁', '🐸', '🦉', '🐙', '🐺', '🦄', '🚀', '🍕', '🐯', '🐨', '🦩', '🦖', '🐳'];
const AVCOLORS = ['radial-gradient(circle at 38% 32%,#ff5ad8,#8b1e6e 75%)', 'radial-gradient(circle at 38% 32%,#3ddcff,#0b6e8a 75%)', 'radial-gradient(circle at 38% 32%,#ffd76a,#9a5b12 75%)', 'radial-gradient(circle at 38% 32%,#b366ff,#4a1480 75%)', 'radial-gradient(circle at 38% 32%,#2fe3b0,#0a6e63 75%)', 'radial-gradient(circle at 38% 32%,#7bbdff,#1e4a8b 75%)', 'radial-gradient(circle at 38% 32%,#ff7a6b,#8b1e14 75%)', 'radial-gradient(circle at 38% 32%,#ff9f43,#8a4a08 75%)', 'radial-gradient(circle at 38% 32%,#ffb347,#8b4a1e 75%)', 'radial-gradient(circle at 38% 32%,#7dd3fc,#1e4a8b 75%)', 'radial-gradient(circle at 38% 32%,#f9a8d4,#9d174d 75%)', 'radial-gradient(circle at 38% 32%,#a3e635,#3f6212 75%)', 'radial-gradient(circle at 38% 32%,#67e8f9,#155e75 75%)', 'radial-gradient(circle at 38% 32%,#c4b5fd,#5b21b6 75%)', 'radial-gradient(circle at 38% 32%,#6ee7b7,#065f46 75%)'];
const BOTDEFS = [
  { name: 'Bodo (Bot)', avatar: '🦊' }, { name: 'Mira (Bot)', avatar: '🦉' }, { name: 'Theo (Bot)', avatar: '🐸' },
];

let net: Net | null = null;
let game: GameState | null = null;          // Host: voller Zustand, Client: entschärfte Sicht
let isHost = false;
let role: Role = 'player';
let hostModeSel: HostMode = 'play';
let drinkModeSel: DrinkMode = (['off', 'easy', 'medium', 'hard'].includes(localStorage.getItem('sp-drink-mode') ?? '') ? localStorage.getItem('sp-drink-mode') as DrinkMode : 'off');
let myId = '';
let roomCode = '';
let joinInFlight = false; // verhindert Doppel-Beitritt (Auto-Join + Klick) mit zwei Peer-IDs
let selAvatar = parseInt(localStorage.getItem('sp-avatar') ?? '0', 10) || 0;
let spectators = new Set<string>();
let kickedIds = new Set<string>(); // vom Host entfernte Peer-IDs: kein Re-Join in dieser Raumsitzung
let prevRevealed = { h1: false, h2: false, sol: false };
const barCache: Record<string, string> = {}; // Balken nur neu aufbauen, wenn sich Inhalt ändert (gegen Flackern)
let playersHtmlCache = ''; // Spieler-Karten nur neu aufbauen, wenn sich etwas ändert
let prevQuestionKey = '';
let editingEstimate = false;
let prevPhase = '';
let confettiRound = -1;
let lastActionSig = '';
let lastTickSec = -1;
let autoFinishTimer: number | undefined;
let lastBotAt = 0;
let shownPot = 0;
let pausedRemainingMs = 0;
let resumeRemainingMs = 0;
let resumeDurationSec = 0;
let lastAutoAt = 0;

const BETTING = ['betting1', 'betting2', 'betting3', 'betting4'];
const myPlayer = () => game?.players.find(p => p.id === myId);
const viewState = (): GameState | null => {
  if (!game) return null;
  if (isHost) return sanitizeFor(game, myId, 'player');
  return game;
};
const playerName = (id: string) => game?.players.find(p => p.id === id)?.name ?? '?';

/* ---------- Fragenpool (eigenen Fragen nur lokal) ---------- */
function customQuestions(): Question[] {
  try {
    const raw = JSON.parse(localStorage.getItem('sp-custom-questions') ?? '[]') as unknown[];
    return raw.filter((x): x is Question => !!x && typeof x === 'object' &&
      typeof (x as Question).question === 'string' && Number.isFinite((x as Question).answer))
      .map((x, i) => ({ id: 'custom-' + i + '-' + (x as Question).question.length, question: (x as Question).question, hint1: String((x as Question).hint1 ?? ''), hint2: String((x as Question).hint2 ?? ''), answer: Number((x as Question).answer), category: String((x as Question).category ?? 'Eigene') }));
  } catch { return []; }
}
function saveCustom(qs: Question[]) {
  localStorage.setItem('sp-custom-questions', JSON.stringify(qs.map(q => ({ question: q.question, hint1: q.hint1, hint2: q.hint2, answer: q.answer, category: q.category }))));
}
const questionPool = () => [...QUESTIONS, ...customQuestions()];
const gameRunning = () => !!game && game.round > 0 && game.phase !== 'lobby' && game.phase !== 'gameOver';

/* ---------- Screens ---------- */
function show(id: string) {
  ['screen-lobby', 'screen-editor', 'screen-game'].forEach(s => $('#' + s).classList.toggle('hidden', s !== id));
  window.scrollTo(0, 0);
}
function lobbyErr(m: string) { $('#lobby-error').textContent = m; }

/* ---------- Host-Persistenz ---------- */
function saveHost() {
  if (!isHost || !game) return;
  try { localStorage.setItem('sp-host-save-v1', JSON.stringify({ code: roomCode, hostMode: game.hostMode, state: game })); } catch { /* voll */ }
}
function loadHostSave(): { code: string; hostMode: HostMode; state: GameState } | null {
  try { const r = localStorage.getItem('sp-host-save-v1'); return r ? JSON.parse(r) : null; } catch { return null; }
}

/* ---------- Timer (Host) ---------- */
let timerPhase = '';
let timerActive = -1;
function applyTimerAfterChange() {
  if (!game || !isHost) return;
  if (game.paused) { game.endsAt = null; return; }
  let dur = 0;
  if (game.phase === 'estimating') dur = 120;
  else if (BETTING.includes(game.phase)) dur = 60;
  else if (game.phase === 'hint1' || game.phase === 'hint2' || game.phase === 'reveal') dur = 15; // danach automatisch aufdecken
  if (!dur) { game.endsAt = null; game.durationSec = 0; resumeRemainingMs = 0; timerPhase = ''; timerActive = -1; return; }
  if (resumeRemainingMs > 0) {
    game.endsAt = now() + resumeRemainingMs;
    game.durationSec = resumeDurationSec || dur;
    resumeRemainingMs = 0; resumeDurationSec = 0;
  } else if (game.endsAt && now() < game.endsAt && timerPhase === game.phase &&
    (game.phase === 'estimating' || !BETTING.includes(game.phase) || timerActive === game.activeIndex)) {
    return; // gleiche Phase/Zug läuft schon: Uhr NICHT zurücksetzen (z. B. bei Schätzungen anderer)
  } else {
    game.durationSec = dur; game.endsAt = now() + dur * 1000;
  }
  timerPhase = game.phase; timerActive = game.activeIndex;
}
function broadcastSync() {
  if (!net || !game || !isHost) return;
  for (const peerId of net.conns.keys()) {
    const isSpec = spectators.has(peerId);
    const st = sanitizeFor(game, peerId, isSpec ? 'spectator' : 'player');
    net.sendTo(peerId, { type: 'sync', state: st });
  }
}
function afterHostChange() {
  if (!game) return;
  applyTimerAfterChange();
  saveHost(); broadcastSync();
  renderAll();
  if (game.phase === 'estimating' && allEstimatesIn(game) && !autoFinishTimer) {
    autoFinishTimer = window.setTimeout(() => {
      autoFinishTimer = undefined;
      if (game?.phase === 'estimating' && !game.paused) { finishEstimating(game); afterHostChange(); }
    }, 900);
  }
}
function hostTick() {
  if (!isHost || !game || game.paused) return;
  const t = now();
  // All-in-Runout: Niemand kann setzen -> Hinweise/Lösung/Showdown laufen automatisch durch
  if (noOneCanAct(game) && (BETTING.includes(game.phase) || game.phase === 'hint1' || game.phase === 'hint2' || game.phase === 'reveal') && t - lastAutoAt > 900) {
    lastAutoAt = t;
    if (autoProgressStep(game)) { afterHostChange(); return; }
  }
  if (BETTING.includes(game.phase)) {
    const cur = game.players[game.activeIndex];
    if (cur?.bot && cur.status === 'active' && t - lastBotAt > 900) { lastBotAt = t; botAct(cur.id); afterHostChange(); return; }
  }
  if (game.endsAt && t >= game.endsAt) {
    if (game.phase === 'estimating') finishEstimating(game);
    else if (BETTING.includes(game.phase)) { if (!autoAction(game)) return; }
    else if (game.phase === 'hint1') revealHint1(game);
    else if (game.phase === 'hint2') revealHint2(game);
    else if (game.phase === 'reveal') revealAnswer(game);
    else return;
    afterHostChange();
  }
}
function botEstimate(qAnswer: number): number {
  const f = 0.55 + Math.random() * 1.1;
  const v = qAnswer * f;
  return Math.abs(qAnswer) >= 100 ? Math.round(v) : Math.round(v * 10) / 10;
}
function botAct(playerId: string) {
  if (!game) return;
  const p = game.players.find(x => x.id === playerId); if (!p) return;
  const toCall = game.currentBet - p.betStreet;
  const maxRaiseTo = p.betStreet + p.chips;
  const minRaiseTo = game.currentBet + game.minRaise;
  const doRaise = (to: number) => applyAction(game!, p.id, to >= maxRaiseTo ? 'allin' : 'raise', Math.min(to, maxRaiseTo));
  if (toCall === 0) {
    if (Math.random() < 0.3 && maxRaiseTo > minRaiseTo) doRaise(minRaiseTo + Math.floor(Math.random() * 3) * game.blindBB);
    else applyAction(game, p.id, 'check', 0);
  } else if (toCall >= p.chips) {
    if (Math.random() < 0.5) applyAction(game, p.id, 'allin', 0); else applyAction(game, p.id, 'fold', 0);
  } else {
    const r = Math.random();
    if (r < 0.5) applyAction(game, p.id, 'call', 0);
    else if (r < 0.72 && maxRaiseTo > minRaiseTo) doRaise(minRaiseTo);
    else if (r < 0.85) applyAction(game, p.id, 'fold', 0);
    else applyAction(game, p.id, 'call', 0);
  }
}

/* ---------- Host-Befehle ---------- */
function hostCmd(cmd: string, payload: Record<string, unknown> = {}) {
  if (!game || !isHost) return;
  const s = game;
  switch (cmd) {
    case 'startRound':
      if (s.phase === 'lobby' || s.phase === 'roundEnd' || s.phase === 'showdown') {
        if (isInGameCount() < 2) { s.note = 'Mindestens 2 Spieler mit Chips werden benötigt.'; }
        else if (startRound(s, questionPool())) { /* ok */ }
      }
      break;
    case 'finishEstimating': if (s.phase === 'estimating') finishEstimating(s); break;
    case 'reveal1': revealHint1(s); break;
    case 'reveal2': revealHint2(s); break;
    case 'revealAnswer': revealAnswer(s); break;
    case 'pause':
      if (s.paused) { s.paused = false; resumeRemainingMs = pausedRemainingMs; resumeDurationSec = s.durationSec; }
      else { pausedRemainingMs = Math.max(0, (s.endsAt ?? now()) - now()); s.paused = true; }
      break;
    case 'abort': abortRound(s); break;
    case 'newGame':
      s.players = s.players.filter(p => p.status !== 'out'); // gekickte Spieler bleiben draußen
      for (const p of s.players) { p.chips = 10000; p.status = 'waiting'; p.betRound = 0; p.betStreet = 0; p.estimate = undefined; p.diff = undefined; p.isDealer = p.isSB = p.isBB = false; }
      s.round = 0; s.usedQuestionIds = []; s.question = null; s.phase = 'lobby'; s.gameWinnerId = null; s.winners = []; s.note = null;
      s.dealerIndex = -1; s.activeIndex = -1; s.pot = 0; s.currentBet = 0; s.sidePots = []; s.paused = false; s.endsAt = null; s.durationSec = 0;
      s.hint1Revealed = s.hint2Revealed = s.answerRevealed = s.estimatesRevealed = false; s.lastAction = null; s.chipsAtRoundStart = {};
      break;
    case 'kick': {
      const id = String(payload.id ?? '');
      if (!id || id === s.hostId) break; // Host kann sich selbst nicht kicken
      const inPlayers = s.players.some(p => p.id === id);
      const isSpec = spectators.has(id);
      if (!inPlayers && !isSpec) break;
      const kickedName = s.players.find(p => p.id === id)?.name ?? 'Spieler';
      if (inPlayers && s.phase === 'lobby') {
        s.players = s.players.filter(p => p.id !== id);
      } else if (inPlayers) {
        removePlayer(s, id); // mitten im Spiel: 'out' markieren, Pot/Zugfolge bleiben korrekt
      }
      spectators.delete(id);
      kickedIds.add(id);
      net?.sendTo(id, { type: 'kicked' });
      s.note = `${kickedName} wurde vom Host entfernt.`;
      window.setTimeout(() => { try { net?.conns.get(id)?.close(); } catch { /* noop */ } net?.conns.delete(id); }, 350);
      break;
    }
    case 'adjustChips': {
      if (s.phase !== 'lobby') { s.note = 'Chip-Korrekturen sind während eines laufenden Spiels gesperrt.'; break; }
      const p = s.players.find(x => x.id === String(payload.id ?? ''));
      if (p) p.chips = Math.max(0, p.chips + (Number(payload.delta) || 0));
      break;
    }
  }
  s.players.forEach((p, i) => (p.seat = i));
  afterHostChange();
  renderLobbyPlayers();
}
const isInGameCount = () => (game?.players.filter(p => p.chips > 0 && p.status !== 'out').length ?? 0);

/* ---------- Netzwerk-Eingang ---------- */
function onHostData(data: unknown, peerId: string) {
  if (!game) return;
  const msg = data as { type?: string; player?: { name?: string; avatar?: string; color?: number }; role?: Role; value?: number; action?: ActionType; raiseTo?: number };
  if (msg.type === 'join') {
    if (kickedIds.has(peerId)) {
      net?.sendTo(peerId, { type: 'kicked' });
      window.setTimeout(() => { try { net?.conns.get(peerId)?.close(); } catch { /* noop */ } net?.conns.delete(peerId); }, 350);
      return;
    }
    const isSpec = msg.role === 'spectator';
    if (isSpec) {
      spectators.add(peerId);
      net?.sendTo(peerId, { type: 'welcome', state: sanitizeFor(game, peerId, 'spectator'), youId: peerId, role: 'spectator', hostMode: game.hostMode });
      return;
    }
    let p = game.players.find(x => x.id === peerId);
    if (!p) {
      if (game.players.length >= 8) { net?.sendTo(peerId, { type: 'error', message: 'Raum voll (max. 8 Spieler).' }); return; }
      p = makePlayer(peerId, String(msg.player?.name ?? 'Spieler').slice(0, 24) || 'Spieler', String(msg.player?.avatar ?? '🦊'), Number(msg.player?.color ?? 0));
      p.seat = game.players.length;
      if (game.phase !== 'lobby') p.status = 'waiting';
      game.players.push(p);
    } else {
      if (msg.player?.name) p.name = String(msg.player.name).slice(0, 24);
      if (msg.player?.avatar) p.avatar = String(msg.player.avatar);
      p.color = Number(msg.player?.color ?? p.color);
    }
    spectators.delete(peerId);
    net?.sendTo(peerId, { type: 'welcome', state: sanitizeFor(game, peerId, 'player'), youId: peerId, role: 'player', hostMode: game.hostMode });
    saveHost(); broadcastSync(); renderLobbyPlayers();
    if ($('#screen-game').classList.contains('hidden') === false) renderAll();
    return;
  }
  if (msg.type === 'estimate') {
    if (submitEstimate(game, peerId, Number(msg.value))) afterHostChange();
    return;
  }
  if (msg.type === 'action' && msg.action) {
    const r = applyAction(game, peerId, msg.action, Number(msg.raiseTo ?? 0));
    if (r.ok) afterHostChange();
    else net?.sendTo(peerId, { type: 'sync', state: sanitizeFor(game, peerId, 'player') });
    return;
  }
  if (msg.type === 'ping') net?.sendTo(peerId, { type: 'sync', state: sanitizeFor(game, peerId, spectators.has(peerId) ? 'spectator' : 'player') });
}
function onClientData(data: unknown) {
  const msg = data as { type?: string; state?: GameState; youId?: string; role?: Role; hostMode?: HostMode; message?: string };
  // PeerJS-Binarypack macht aus undefined ein null: Schätzung/Differenz zurück auf undefined normalisieren,
  // sonst gilt eine noch nicht abgegebene Schätzung fälschlich als "0 abgegeben".
  const normalizeState = (st: GameState) => {
    for (const p of st.players) {
      if ((p.estimate as unknown) === null) p.estimate = undefined;
      if ((p.diff as unknown) === null) p.diff = undefined;
    }
  };
  if (msg.type === 'welcome' && msg.state) {
    normalizeState(msg.state);
    game = msg.state; myId = msg.youId ?? myId; role = msg.role ?? 'player';
    document.body.classList.toggle('tv', role === 'spectator');
    show('screen-game'); renderAll();
  } else if (msg.type === 'sync' && msg.state) {
    normalizeState(msg.state);
    game = msg.state; renderAll();
  } else if (msg.type === 'error') {
    lobbyErr(msg.message ?? 'Fehler'); show('screen-lobby');
  } else if (msg.type === 'kicked') {
    alert('Du wurdest vom Host entfernt.');
    localStorage.removeItem('sp-last-room');
    try { sessionStorage.setItem('sp-kicked-code', roomCode); history.replaceState({}, '', location.pathname); } catch { /* noop */ }
    net?.destroy(); location.reload();
  }
}

/* ---------- Aktionen (Spieler) ---------- */
function sendAction(action: ActionType, raiseTo = 0) {
  if (!game) return;
  if (isHost) {
    const r = applyAction(game, myId, action, raiseTo);
    if (r.ok) afterHostChange(); else { game.note = r.error ?? ''; renderAll(); }
  } else {
    net?.sendHost({ type: 'action', action, raiseTo });
  }
}
function sendEstimate(v: number) {
  if (!game) return;
  if (isHost) { if (submitEstimate(game, myId, v)) afterHostChange(); }
  else net?.sendHost({ type: 'estimate', value: v });
}

/* ---------- Rendering ---------- */
function avStyle(p: Player) { return `background:${AVCOLORS[p.color % AVCOLORS.length]}`; }
function playerCard(p: Player, activeIdx: number): string {
  const isTurn = p.id === game?.players[activeIdx]?.id && p.status === 'active';
  const stCls = p.status === 'folded' ? 'folded' : p.status === 'out' ? 'out' : '';
  const est = p.estimate != null
    ? `<div class="estbadge">${esc(fmt(p.estimate))}${p.diff != null ? ` <span class="delta">Δ ${esc(fmt(p.diff))}</span>` : ''}</div>`
    : `<div class="estbadge">🔒</div>`;
  const statusTxt = p.status === 'allin' ? '<span class="status-pill allinst">All-in</span>'
    : p.status === 'folded' ? '<span class="status-pill foldst">Gefaltet</span>'
    : p.status === 'out' ? '<span class="status-pill">Ausgeschieden</span>'
    : p.status === 'waiting' ? '<span class="status-pill">Wartet</span>'
    : isTurn ? '<span class="status-pill turnst">Am Zug</span>' : '<span class="status-pill">Wartet</span>';
  const markers = `${p.isDealer ? '<span class="marker D" title="Dealer">D</span>' : ''}${p.isSB ? '<span class="marker SB" title="Small Blind">SB</span>' : ''}${p.isBB ? '<span class="marker BB" title="Big Blind">BB</span>' : ''}`;
  const drin = p.betRound > 0 ? `<span class="drin">DRIN ${esc(fmt(p.betRound))}</span>` : `<span class="raus">RAUS ${esc(fmt(p.betRound))}</span>`;
  const kickBtn = isHost && p.id !== myId && p.id !== game?.hostId
    ? `<button class="kick-btn" data-kick="${esc(p.id)}" title="${esc(p.name)} entfernen (Kick)" aria-label="Spieler entfernen">✕</button>` : '';
  return `<div class="pcard ${stCls} ${isTurn ? 'turn' : ''}">${kickBtn}
    <div class="avarea" style="${avStyle(p)}"><span aria-hidden="true">${esc(p.avatar)}</span>${est}</div>
    <div class="mid">${statusTxt}<span class="name-pill"><span class="nm">${esc(p.name)}</span>${markers}</span></div>
    <div class="botrow"><span class="chipsbox">🪙 ${esc(fmt(p.chips))}</span>${drin}</div>
  </div>`;
}
function renderPlayersInto(s: GameState) {
  const alive = s.players.filter(p => p.status !== 'out');
  const half = Math.ceil(alive.length / 2);
  const left = alive.slice(0, half).map(p => playerCard(p, s.activeIndex)).join('');
  const right = alive.slice(half).map(p => playerCard(p, s.activeIndex)).join('');
  const all = alive.map(p => playerCard(p, s.activeIndex)).join('');
  const combined = `${left}\n${right}\n${all}`;
  if (combined === playersHtmlCache) return; // nichts geändert -> DOM in Ruhe lassen (kein Flackern, Scroll bleibt)
  playersHtmlCache = combined;
  $('#col-left').innerHTML = left;
  $('#col-right').innerHTML = right;
  $('#players-strip').innerHTML = all;
}
function barEl(kind: 'hint1' | 'hint2' | 'sol', title: string, open: boolean, text: string, big = false): string {
  const icon = open ? (kind === 'sol' ? '🏆' : '💡') : '🔒';
  const cls = kind === 'hint1' ? 'hint1bar' : kind === 'hint2' ? 'hint2bar' : 'solbar';
  const id = kind === 'hint1' ? 'bar1' : kind === 'hint2' ? 'bar2' : 'bar3';
  const body = open ? (big ? `<div class="bar-text bignum">${esc(text)}</div>` : `<div class="bar-text">${esc(text)}</div>`)
    : `<div class="bar-text" style="opacity:.55">Gleich wird aufgedeckt …</div><span class="side l">♠</span><span class="side r">♠</span>`;
  return `<div class="bar ${cls} ${open ? 'open' : 'hiddenbar'}" id="${id}" data-bar="${kind}"><div class="bar-title"><span>${icon}</span> ${esc(title)}</div>${body}</div>`;
}
function lastActionHtml(s: GameState): string {
  if (!s.lastAction) return '';
  const p = s.players.find(x => x.id === s.lastAction!.playerId);
  const verb: Record<string, string> = { fold: 'FOLDET', check: 'CHECKT', call: 'Ruft', raise: 'ERHÖHT AUF', allin: 'ALL-IN', estimate: 'hat geschätzt', blinds: 'Blinds' };
  const amt = s.lastAction.action === 'raise' ? (p?.betStreet ?? s.lastAction.amount) : s.lastAction.amount;
  return `<div class="last-action"><span>${esc(p?.avatar ?? '?')}</span><span>${esc(p?.name ?? '?')}</span><span>${esc(verb[s.lastAction.action] ?? '')}</span>${amt > 0 ? `<span class="pill">${esc(fmt(amt))}</span>` : ''}</div>`;
}
function estimatesGridHtml(): string {
  if (!game || !isHost || game.hostMode !== 'moderate') return '';
  const cards = game.players.filter(p => p.status !== 'out').map(p =>
    `<div class="estimate-card"><div class="en">${esc(p.avatar)} ${esc(p.name)}</div><div class="ev">${p.estimate != null ? esc(fmt(p.estimate)) : '—'}</div></div>`).join('');
  return `<div style="width:100%"><div class="bar-title" style="justify-content:center;margin-bottom:8px">🔐 SCHÄTZUNGEN (nur Moderator)</div><div class="estimates-grid">${cards}</div></div>`;
}
/** Trinkspiel-Anweisungen nach der Runde (deterministisch aus dem Spielstand, für alle Clients gleich). */
function drinkPanelHtml(s: GameState): string {
  const assignments = computeDrinkAssignments(s);
  if (!assignments.length) return '';
  const rows = assignments.map(a => {
    const p = s.players.find(x => x.id === a.playerId);
    const amt = a.kind === 'distribute' ? `🎁 verteilt ×${a.amount}` : `🍺 trinkt ×${a.amount}`;
    return `<div class="drink-row"><span class="drink-who">${esc(p?.avatar ?? '🍺')} ${esc(p?.name ?? '?')}</span><span class="drink-amt">${amt}</span><span class="drink-reason">${esc(a.reason)}</span></div>`;
  }).join('');
  return `<div class="drink-panel"><div class="drink-title">🍺 TRINKSPIEL · ${esc(drinkModeLabel(s.drinkMode ?? 'off'))}</div>${rows}<div class="drink-note">Nur für alle, die mitmachen wollen – Wasser zwischendurch nicht vergessen!</div></div>`;
}
function scoreboardHtml(s: GameState, final = false): string {
  const winMap = new Map(s.winners.map(w => [w.playerId, w.amount]));
  const inRound = (p: Player) => p.status === 'active' || p.status === 'allin';
  const group = (p: Player) => final ? 0 : inRound(p) ? 0 : p.status === 'folded' ? 1 : 2;
  const rows = s.players.filter(p => p.status !== 'out').sort((a, b) => {
    if (final) return b.chips - a.chips || a.seat - b.seat;
    return group(a) - group(b) || (a.diff ?? 1e18) - (b.diff ?? 1e18) || a.seat - b.seat;
  });
  const rankOf = (p: Player): string => {
    if (final) return `${1 + s.players.filter(x => x.chips > p.chips).length}.`;
    if (inRound(p) && p.diff != null) return `${1 + s.players.filter(x => inRound(x) && x.diff != null && x.diff < p.diff!).length}.`;
    return '—';
  };
  const answerTxt = s.question ? fmt(s.question.answer) : '–';
  const title = final ? '🏆 ENDSTAND' : `🏁 SCOREBOARD · Runde ${s.round}`;
  const head = `<div class="sb-head"><span class="sb-pos">Platz</span><span>Spieler</span><span>Schätzung</span><span>Δ</span><span>Ergebnis</span><span>Chips</span></div>`;
  const body = rows.map(p => {
    const won = winMap.get(p.id) ?? 0;
    const before = s.chipsAtRoundStart?.[p.id] ?? p.chips;
    const delta = p.chips - before;
    const result = won > 0 ? `<span class="sb-win">+${esc(fmt(won))} 🪙</span>`
      : final && p.id === s.gameWinnerId ? '<span class="sb-win">🏆 Sieger</span>'
      : p.status === 'folded' ? '<span class="sb-fold">Gefaltet</span>'
      : p.status === 'out' ? '<span class="sb-fold">Ausgeschieden</span>'
      : '<span>—</span>';
    const cls = won > 0 ? 'sb-winner' : p.status === 'folded' ? 'sb-folded' : p.status === 'out' ? 'sb-out' : '';
    return `<div class="sb-row ${cls}">
      <span class="sb-pos">${esc(rankOf(p))}</span>
      <span class="sb-name"><span class="mini-av" style="${avStyle(p)}">${esc(p.avatar)}</span><strong>${esc(p.name)}</strong></span>
      <span class="sb-est">${p.estimate != null ? esc(fmt(p.estimate)) : '—'}</span>
      <span class="sb-diff">${p.diff != null ? 'Δ ' + esc(fmt(p.diff)) : '—'}</span>
      <span>${result}</span>
      <span class="sb-chips">${esc(fmt(before))} → <strong>${esc(fmt(p.chips))}</strong> <span class="${delta >= 0 ? 'sb-pos-delta' : 'sb-neg-delta'}">(${delta >= 0 ? '+' : ''}${esc(fmt(delta))})</span></span>
    </div>`;
  }).join('');
  const total = s.players.reduce((sum, p) => sum + p.chips, 0);
  return `<div class="scoreboard"><div class="sb-title">${esc(title)} <span class="sb-answer">Lösung: ${esc(answerTxt)}</span></div>${head}${body}<div class="sb-foot">Gesamt-Chips aller Spieler: ${esc(fmt(total))} 🪙</div></div>`;
}

function renderAll() {
  const s = viewState(); if (!s) return;
  const estInput = $('#est-input') as HTMLInputElement | null;
  const slider = $('#raise-slider') as HTMLInputElement | null;
  const keptEst = estInput?.value ?? '';
  const keptRaise = slider?.value ?? '';
  // Eingabe-Fokus über den Neuaufbau retten: Welches Feld war fokussiert, mit welchem Wert + Auswahl?
  // (Sonst verliert man am Handy bei jeder Aktion eines Mitspielers die getippte Schätzung + Fokus.)
  const ae = document.activeElement as HTMLInputElement | null;
  const focusInfo = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')
    ? { id: ae.id || null, isEst: ae.classList.contains('est-input-val'), value: ae.value, selStart: ae.selectionStart, selEnd: ae.selectionEnd }
    : null;
  const stripScroll = $('#players-strip')?.scrollLeft ?? 0;

  // Infoleiste
  $('#info-round').textContent = s.phase === 'lobby' ? '—' : String(s.round);
  countUpPot(s.pot);
  $('#info-bet').textContent = fmt(s.currentBet);
  $('#info-blinds').textContent = `${fmt(s.blindSB)}/${fmt(s.blindBB)}`;

  const note = $('#note-banner');
  if (s.note) { note.textContent = s.note; note.classList.remove('hidden'); } else note.classList.add('hidden');
  renderQrBanner(s);

  const inLobbyPhase = s.phase === 'lobby';
  $('#waiting-box').classList.toggle('hidden', !inLobbyPhase);
  $('#round-ui').classList.toggle('hidden', inLobbyPhase || s.phase === 'gameOver');

  if (s.question) {
    $('#q-category').textContent = s.question.category || '';
    $('#question-text').textContent = s.question.question;
    const qKey = `${s.round}:${s.question.id}`;
    if (qKey !== prevQuestionKey) {
      prevQuestionKey = qKey;
      const qb = $('#round-ui .question-box');
      if (qb) { qb.classList.remove('deal-flip'); void qb.offsetWidth; qb.classList.add('deal-flip'); window.setTimeout(() => qb.classList.remove('deal-flip'), 700); }
      if (canUserEstimate(s, myId, role)) {
        window.setTimeout(() => {
          const inp = $('#est-input') as HTMLInputElement | null;
          inp?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          if (window.matchMedia('(pointer:fine)').matches) inp?.focus({ preventScroll: true });
        }, 80);
      }
    }
  }

  // Während der Schätzphase: Balken ausblenden, damit das Eingabefeld sofort sichtbar ist (Handy & PC)
  const hideBars = s.phase === 'estimating';
  $('#bars').classList.toggle('hidden', hideBars);
  const barsDiv = $('#bars-divider'); if (barsDiv) barsDiv.classList.toggle('hidden', hideBars);

  // Balken + Flip-Animation
  const newRev = { h1: s.hint1Revealed, h2: s.hint2Revealed, sol: s.answerRevealed };
  const renderBar = (sel: string, html: string) => { if (barCache[sel] !== html) { barCache[sel] = html; $(sel).outerHTML = html; } };
  renderBar('#bar1', barEl('hint1', 'Hinweis 1', s.hint1Revealed, s.question?.hint1 ?? ''));
  renderBar('#bar2', barEl('hint2', 'Hinweis 2', s.hint2Revealed, s.question?.hint2 ?? ''));
  renderBar('#bar3', barEl('sol', 'Richtige Antwort', s.answerRevealed, s.answerRevealed && s.question ? fmt(s.question.answer) : '', true));
  const flipMap: Array<[string, boolean, boolean]> = [['hint1', prevRevealed.h1, newRev.h1], ['hint2', prevRevealed.h2, newRev.h2], ['sol', prevRevealed.sol, newRev.sol]];
  for (const [k, was, isNow] of flipMap) {
    if (isNow && !was) { const el = $(`[data-bar="${k}"]`); el.classList.add('flip'); sound.reveal(); }
  }
  prevRevealed = newRev;

  // Aktionsfeld
  renderActionField(s);
  renderPlayersInto(s);
  renderControls(s);
  renderHostBar(s);

  // Werte erhalten (auch leere Eingaben: geleertes Feld nicht mit Prefill wieder füllen)
  const ni = $('#est-input') as HTMLInputElement | null; if (ni && estInput) ni.value = keptEst;
  const ns = $('#raise-slider') as HTMLInputElement | null; if (ns && slider) ns.value = keptRaise;

  // Fokus zurück ins (neu aufgebaute) Eingabefeld setzen, inkl. Wert + Textauswahl.
  // Schätzfelder (Mitte + Handy-Leiste unten) bleiben synchron.
  if (focusInfo) {
    let target: HTMLInputElement | null = focusInfo.id ? document.getElementById(focusInfo.id) as HTMLInputElement | null : null;
    if (!target && focusInfo.isEst) target = document.querySelector('.est-input-val') as HTMLInputElement | null;
    if (target) {
      target.value = focusInfo.value;
      if (focusInfo.isEst) $$('.est-input-val').forEach(el => { if (el !== target) (el as HTMLInputElement).value = focusInfo.value; });
      try {
        target.focus({ preventScroll: true });
        if (focusInfo.selStart != null) target.setSelectionRange(focusInfo.selStart, focusInfo.selEnd);
      } catch { /* Auswahl nicht unterstützt (type=number: nur Start/Ende evtl. nicht setzbar) */ }
    }
  }
  const strip2 = $('#players-strip'); if (strip2 && stripScroll) strip2.scrollLeft = stripScroll;

  // FX: letzte Aktion / Konfetti
  const sig = s.lastAction ? `${s.round}|${s.phase}|${s.lastAction.playerId}|${s.lastAction.action}|${s.lastAction.amount}|${s.pot}` : '';
  if (sig && sig !== lastActionSig) {
    lastActionSig = sig;
    if (s.lastAction?.amount) { sound.bet(); flyChip(); }
    else if (s.lastAction?.action === 'fold') sound.fold();
  }
  if ((s.phase === 'showdown' || s.phase === 'roundEnd') && s.winners.length && confettiRound !== s.round) {
    confettiRound = s.round; sound.win(); confetti();
  }
  if (s.phase === 'gameOver' && prevPhase !== 'gameOver') { sound.win(); confetti(); }
  if (s.phase !== 'estimating') editingEstimate = false;
  if (s.phase !== 'showdown' && s.phase !== 'roundEnd') confettiRound = -1;
  prevPhase = s.phase;
  updateTimerDom();
}
function countUpPot(target: number) {
  const el = $('#info-pot');
  if (target !== shownPot) { el.classList.remove('pot-bump'); void el.offsetWidth; el.classList.add('pot-bump'); window.setTimeout(() => el.classList.remove('pot-bump'), 500); }
  const from = shownPot; const start = now();
  const step = () => {
    const t = Math.min(1, (now() - start) / 450);
    shownPot = Math.round(from + (target - from) * t);
    el.textContent = fmt(shownPot);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function renderActionField(s: GameState) {
  const box = $('#action-field');
  const me = myPlayer();
  const timerHtml = `<div class="timer-big" data-timer>–:––</div><div class="timer-track"><div class="timer-fill" data-timerfill style="width:100%"></div></div>`;
  let head = '';
  if (s.phase === 'estimating') {
    const canEstimate = canUserEstimate(s, myId, role) || (editingEstimate && role !== 'spectator' && !!me && me.status === 'active');
    let estHtml = '';
    if (role === 'spectator') {
      head = `<div class="last-action">📺 Du siehst nur zu – die Spieler schätzen auf ihrem Handy.</div>${viewerQrHtml()}`;
    } else if (canEstimate) {
      head = `<div class="last-action">✍️ Geheime Schätzung abgeben – erst nach dem Bestätigen gesperrt!</div><div id="est-hint" class="est-hint hidden">⚠️ Bitte zuerst eine Zahl eingeben!</div>`;
      const prefill = editingEstimate && me?.estimate != null ? String(me.estimate) : '';
      estHtml = `<div class="answer-field"><span class="corner tl">♠</span><span class="corner br">♥</span><div class="answer-label">Deine Schätzung</div><input id="est-input" class="answer-inp est-input-val" type="number" step="any" inputmode="decimal" placeholder="Zahl eingeben" aria-label="Schätzung" value="${esc(prefill)}"/><br><button class="btn primary answer-btn" data-act="estimate">Bestätigen 🔒</button></div>`;
    } else if (me?.estimate != null) {
      head = `<div class="last-action">✓ Deine Schätzung: <span class="pill">${esc(fmt(me.estimate))}</span> &nbsp;<button class="btn small ghost" data-act="edit-estimate">✏️ Ändern</button></div><div class="hint-small text-center">Tippfehler? Bis die Zeit abläuft, kannst du korrigieren.</div>`;
    } else if (me && me.status === 'waiting') {
      head = `<div class="last-action">⏳ Du bist zu dieser Runde dazugestoßen – deine erste Schätzung gibst du in der nächsten Runde ab.</div>`;
    } else if (isHost && game?.hostMode === 'display') {
      head = `<div class="last-action">📺 Kahoot-Anzeige: Dieses Gerät zeigt nur – geschätzt wird auf den Handys der Spieler (QR-Code oben).</div>`;
    } else if (isHost && game?.hostMode === 'moderate') {
      head = `<div class="last-action">🎛 Du moderierst nur (kein Spieler-Platz). Alle Schätzungen siehst du unten – die Spieler geben sie auf ihrem Handy ab.</div>`;
    } else if (me) {
      head = `<div class="last-action">✍️ Warte auf die Schätzphase …</div>`;
    } else {
      head = `<div class="last-action">✍️ Die Spieler schätzen jetzt auf ihren Handys.</div>`;
    }
    box.innerHTML = `${timerHtml}${head}${estHtml}${estimatesGridHtml()}`;
    if (canEstimate) {
      const inp = $('#est-input') as HTMLInputElement | null;
      inp?.addEventListener('keydown', e => { if (e.key === 'Enter') submitFromInput(); });
    }
  } else if (BETTING.includes(s.phase)) {
    const cur = s.players[s.activeIndex];
    const mine = me && cur && me.id === cur.id;
    const labelMap: Record<string, string> = { betting1: 'Setzrunde 1', betting2: 'Setzrunde 2', betting3: 'Setzrunde 3', betting4: 'Setzrunde 4 (nach der Lösung – bluffen erlaubt!)' };
    box.innerHTML = `${timerHtml}${role === 'spectator' ? '<div class="viewer-hint">📺 Du siehst zu – gesetzt wird am Handy der Spieler</div>' : ''}<div class="bar-title">${esc(labelMap[s.phase] ?? '')}${s.paused ? ' · ⏸ pausiert' : ''}</div>${lastActionHtml(s)}<div>${mine ? '🎯 Du bist dran!' : `Am Zug: <strong>${esc(cur?.avatar ?? '')} ${esc(cur?.name ?? '–')}</strong>`}</div>`;
  } else if (s.phase === 'hint1') {
    box.innerHTML = `${timerHtml}<div class="last-action">💡 Setzrunde 1 beendet. ${isHost ? 'Decke jetzt Hinweis 1 auf – oder warte, er öffnet sich automatisch.' : 'Der Host deckt Hinweis 1 auf (automatisch nach 15 s) …'}</div>`;
  } else if (s.phase === 'hint2') {
    box.innerHTML = `${timerHtml}<div class="last-action">💡💡 ${isHost ? 'Decke jetzt Hinweis 2 auf – oder warte, er öffnet sich automatisch.' : 'Der Host deckt Hinweis 2 auf (automatisch nach 15 s) …'}</div>`;
  } else if (s.phase === 'reveal') {
    box.innerHTML = `${timerHtml}<div class="last-action">🏆 ${isHost ? 'Decke jetzt die Lösung auf – danach folgt sofort das Scoreboard.' : 'Der Host deckt die Lösung auf (automatisch nach 15 s) – danach folgt sofort das Scoreboard.'}</div>`;
  } else if (s.phase === 'showdown') {
    const answerTxt = s.question ? fmt(s.question.answer) : '';
    const gw = s.gameWinnerId ? s.players.find(p => p.id === s.gameWinnerId) : null;
    box.innerHTML = `${scoreboardHtml(s)}${drinkPanelHtml(s)}${gw ? `<div class="note-banner" style="width:100%">🏆 ${esc(gw.avatar)} ${esc(gw.name)} gewinnt das Spiel!</div>` : ''}`;
  } else if (s.phase === 'roundEnd') {
    const wtxt = s.winners.map(w => `${esc(playerName(w.playerId))} +${esc(fmt(w.amount))}`).join(' · ');
    const gw = s.gameWinnerId ? s.players.find(p => p.id === s.gameWinnerId) : null;
    box.innerHTML = `<div class="last-action">🏁 Runde beendet${wtxt ? `: ${wtxt}` : ''}</div>${scoreboardHtml(s)}${drinkPanelHtml(s)}${gw ? `<div class="note-banner" style="width:100%">🏆 ${esc(gw.avatar)} ${esc(gw.name)} gewinnt das Spiel!</div>` : ''}`;
  } else if (s.phase === 'gameOver') {
    const gw = s.players.find(p => p.id === s.gameWinnerId);
    box.innerHTML = `<div class="last-action">🏆 Spiel vorbei – Sieger: <strong>${esc(gw?.avatar ?? '')} ${esc(gw?.name ?? '–')}</strong></div>${scoreboardHtml(s, true)}${drinkPanelHtml(s)}`;
  } else {
    box.innerHTML = `<div class="last-action">Gleich geht’s los … der Host startet die Runde</div>${role === 'spectator' ? viewerQrHtml() : ''}`;
  }
  if (role === 'spectator') void ensureViewerQr();
}
function renderQrBanner(s: GameState) {
  const banner = $('#qr-banner');
  const showBanner = role === 'spectator' || (isHost && (s.hostMode === 'moderate' || s.hostMode === 'display'));
  if (!showBanner || !roomCode) { banner.classList.add('hidden'); banner.innerHTML = ''; return; }
  banner.classList.remove('hidden');
  banner.innerHTML = `<img data-qr-banner alt="QR-Code zum Mitspielen"/><div class="qr-banner-text"><strong>📱 Spielt jetzt mit!</strong><br>QR-Code mit der Handy-Kamera scannen<br><span class="room-code">${esc(roomCode)}</span> <span style="opacity:.8">· Antworten am Handy</span></div>`;
  void ensureViewerQr();
}
function viewerQrHtml(): string {
  return `<div class="viewer-qr"><img data-viewer-qr alt="QR-Code: Mitspieler scannen und beitreten"/><div class="viewer-qr-text"><strong>📱 Mitspielen per Handy</strong><br>QR-Code scannen → Name eingeben → Schätzung am Handy abgeben.<br><span class="room-code">${esc(roomCode || '------')}</span></div></div>`;
}
let viewerQrCache: { code: string; url: string } | null = null;
async function ensureViewerQr() {
  const imgs = $$('[data-viewer-qr], [data-qr-banner]') as HTMLImageElement[];
  if (!imgs.length || !roomCode) return;
  if (viewerQrCache?.code !== roomCode) {
    try {
      const link = `${location.origin}${location.pathname}?code=${roomCode}`;
      viewerQrCache = { code: roomCode, url: await QRCode.toDataURL(link, { width: 360, margin: 1 }) };
    } catch { return; }
  }
  imgs.forEach(img => { img.src = viewerQrCache!.url; });
}
function renderControls(s: GameState) {
  const box = $('#controls');
  if (role === 'spectator' || !game) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  const me = myPlayer();
  // Schätzfeld zusätzlich in der festen Handy-Leiste (immer sichtbar, synchron zum Feld in der Mitte)
  if (s.phase === 'estimating' && me && me.status === 'active' && (canUserEstimate(s, myId, role) || editingEstimate)) {
    box.classList.remove('hidden');
    const prefill = editingEstimate && me.estimate != null ? String(me.estimate) : '';
    box.innerHTML = `<div class="estbox"><input class="inp est-input-val" type="number" step="any" inputmode="decimal" placeholder="Deine Schätzung" aria-label="Schätzung (unten)" value="${esc(prefill)}"/><button class="btn primary" data-act="estimate">Bestätigen 🔒</button></div>`;
    return;
  }
  const cur = s.players[s.activeIndex];
  const mine = BETTING.includes(s.phase) && me && cur && me.id === cur.id && me.status === 'active';
  if (!mine || !me) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  const toCall = s.currentBet - me.betStreet;
  const minRaiseTo = s.currentBet + s.minRaise;
  const maxRaiseTo = me.betStreet + me.chips;
  const canRaise = maxRaiseTo > s.currentBet;
  const defRaise = Math.min(maxRaiseTo, Math.max(minRaiseTo, s.currentBet + Math.max(s.blindBB, toCall)));
  box.innerHTML = `
    <div class="raisebox">
      <label><span>Erhöhung auf</span><span id="raise-label">${esc(fmt(defRaise))} 🪙</span></label>
      <input id="raise-slider" type="range" min="${minRaiseTo}" max="${maxRaiseTo}" step="${Math.max(1, s.blindBB)}" value="${defRaise}" ${canRaise ? '' : 'disabled'} />
      <div class="quickrow">
        <button class="btn small callb" data-act="quick" data-q="min" ${canRaise ? '' : 'disabled'}>Min ${esc(fmt(minRaiseTo))}</button>
        <button class="btn small callb" data-act="quick" data-q="half" ${canRaise ? '' : 'disabled'}>½ Pot</button>
        <button class="btn small callb" data-act="quick" data-q="pot" ${canRaise ? '' : 'disabled'}>Pot</button>
      </div>
    </div>
    <div class="bet-grid">
      <button class="btn foldb" data-act="fold">✕ Fold</button>
      ${toCall > 0 ? `<button class="btn callb" data-act="call">Call ${esc(fmt(Math.min(toCall, me.chips)))}</button>` : `<button class="btn callb" data-act="check">✓ Check</button>`}
      <button class="btn raiseb" data-act="raise" ${canRaise ? '' : 'disabled'}>⬆ Raise <span id="raise-btn-amt">${esc(fmt(defRaise))}</span></button>
      <button class="btn allinb" data-act="allin">🔥 All-in ${esc(fmt(me.chips))}</button>
    </div>`;
  const slider = $('#raise-slider') as HTMLInputElement;
  let lastRaiseTick = 0;
  slider.addEventListener('input', () => {
    const lbl = $('#raise-label'); if (lbl) lbl.textContent = `${fmt(Number(slider.value))} 🪙`;
    const b = $('#raise-btn-amt'); if (b) b.textContent = fmt(Number(slider.value));
    if (now() - lastRaiseTick > 90) { lastRaiseTick = now(); sound.click(); }
  });
}
function submitFromInput() {
  const inputs = $$('.est-input-val') as HTMLInputElement[];
  const inp = inputs.find(i => i.value.trim() !== '') || inputs[0] || ($('#est-input') as HTMLInputElement | null);
  if (!inp) return;
  const raw = inp.value.trim().replace(',', '.');
  const v = parseFloat(raw);
  if (raw === '' || !Number.isFinite(v)) {
    // Leer/ungültig: schütteln + Hinweis statt stillschweigend mit 0 zu sperren
    inputs.forEach(i => { i.classList.remove('shake'); void i.offsetWidth; i.classList.add('shake'); });
    const hint = $('#est-hint'); if (hint) hint.classList.remove('hidden');
    sound.warn();
    return;
  }
  editingEstimate = false;
  sendEstimate(v); sound.bet();
}
function renderHostBar(s: GameState) {
  const bar = $('#host-bar');
  if (!isHost) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
  bar.classList.remove('hidden');
  const B = (act: string, label: string, cls = '') => `<button class="btn small ${cls}" data-act="${act}">${label}</button>`;
  let h = '';
  if (s.phase === 'lobby') h = B('host-start-round', '▶ Runde starten', 'primary');
  else if (s.phase === 'estimating') h = B('host-finish-est', '⏭ Schätzphase beenden', 'primary');
  else if (s.phase === 'hint1') h = B('host-reveal1', '💡 Hinweis 1 aufdecken', 'primary');
  else if (s.phase === 'hint2') h = B('host-reveal2', '💡 Hinweis 2 aufdecken', 'primary');
  else if (s.phase === 'reveal') h = B('host-reveal-sol', '🏆 Lösung aufdecken', 'primary');
  else if (s.phase === 'showdown') h = s.gameWinnerId ? B('host-newgame', '🔄 Neues Spiel', 'primary') : B('host-start-round', '▶ Nächste Runde', 'primary');
  else if (s.phase === 'roundEnd' || s.phase === 'gameOver') h = s.gameWinnerId ? B('host-newgame', '🔄 Neues Spiel', 'primary') : B('host-start-round', '▶ Nächste Runde', 'primary');
  if (BETTING.includes(s.phase) || s.phase === 'estimating') h += B('host-pause', s.paused ? '▶ Weiter' : '⏸ Pause');
  if (!['lobby', 'gameOver'].includes(s.phase)) h += B('host-abort', '⛔ Runde abbrechen');
  if (game && game.hostMode === 'moderate') h += `<span class="hint-small" style="align-self:center">🎛 Moderator: du siehst alle Schätzungen &amp; Lösungen.</span>`;
  if (game && game.hostMode === 'display') h += `<span class="hint-small" style="align-self:center">📺 Nur Anzeige: Spieler antworten per QR-Code am Handy.</span>`;
  bar.innerHTML = h;
}

/* ---------- Timer-DOM (ohne Neu-Render) ---------- */
function updateTimerDom() {
  const s = viewState(); if (!s) return;
  if (s.endsAt && s.durationSec > 0) {
    const frac = Math.max(0, Math.min(1, (s.endsAt - now()) / (s.durationSec * 1000)));
    $$('.pcard.turn').forEach(el => el.style.setProperty('--p', String(frac)));
  }
  const tEl = document.querySelector('[data-timer]') as HTMLElement | null;
  const fEl = document.querySelector('[data-timerfill]') as HTMLElement | null;
  if (!tEl) return;
  if (!s.endsAt || s.paused) { tEl.textContent = s.paused ? '⏸' : `${Math.floor(s.durationSec / 60)}:${String(s.durationSec % 60).padStart(2, '0')}`; if (fEl) fEl.style.width = '100%'; return; }
  const rem = Math.max(0, Math.ceil((s.endsAt - now()) / 1000));
  tEl.textContent = `${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, '0')}`;
  const danger = rem < 10;
  tEl.classList.toggle('danger', danger);
  if (fEl) { fEl.style.width = `${s.durationSec ? (rem / s.durationSec) * 100 : 100}%`; fEl.classList.toggle('danger', danger); }
  if (danger && rem !== lastTickSec) { lastTickSec = rem; if (rem <= 3 && rem > 0) sound.warn(); else if (rem % 5 === 0) sound.tick(); }
}

/* ---------- FX ---------- */
function flyChip() {
  const pot = $('#info-pot'); const r = pot.getBoundingClientRect();
  const chip = document.createElement('div'); chip.className = 'flychip'; chip.textContent = '🪙';
  chip.style.left = `${window.innerWidth / 2 - 15}px`; chip.style.top = `${window.innerHeight - 140}px`;
  document.body.appendChild(chip);
  requestAnimationFrame(() => { chip.style.left = `${r.left + r.width / 2 - 15}px`; chip.style.top = `${r.top - 6}px`; chip.style.opacity = '0.25'; chip.style.transform = 'scale(.5)'; });
  setTimeout(() => chip.remove(), 780);
}
function confetti() {
  for (let i = 0; i < 6; i++) window.setTimeout(() => floatSuit(60 + Math.random() * (window.innerWidth - 120)), i * 220);
  const box = $('#confetti'); box.classList.remove('hidden'); box.innerHTML = '';
  const colors = ['#ff2fb3', '#ffd700', '#00c8ff', '#00d084', '#b366ff', '#f5f5f5'];
  for (let i = 0; i < 80; i++) {
    const p = document.createElement('i');
    p.style.left = `${Math.random() * 100}vw`;
    p.style.background = colors[i % colors.length];
    p.style.animationDuration = `${1.2 + Math.random() * 1.6}s`;
    p.style.animationDelay = `${Math.random() * 0.4}s`;
    box.appendChild(p);
  }
  setTimeout(() => { box.classList.add('hidden'); box.innerHTML = ''; }, 3400);
}
/* ---------- Spielautomat (Deko-Minispiel, eigene Spielmünzen) ---------- */
interface SlotStats { spins: number; wins: number; topWin: number; }
let slotBalance = parseInt(localStorage.getItem('sp-slot-balance') ?? '1000', 10);
if (!Number.isFinite(slotBalance) || slotBalance < 0) slotBalance = 1000;
let slotStats: SlotStats = (() => { try { return JSON.parse(localStorage.getItem('sp-slot-stats') ?? '{"spins":0,"wins":0,"topWin":0}'); } catch { return { spins: 0, wins: 0, topWin: 0 }; } })();
let slotSpinning = false;
function saveSlot() {
  localStorage.setItem('sp-slot-balance', String(slotBalance));
  localStorage.setItem('sp-slot-stats', JSON.stringify(slotStats));
}
let prankQrUrl: string | null = null;
let prevSlotLow = false;
let refillTimer = 0;
async function ensurePrankQr() {
  const img = $('#slot-prank-qr') as HTMLImageElement | null;
  if (!img) return;
  if (!prankQrUrl) {
    try { prankQrUrl = await QRCode.toDataURL('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { width: 240, margin: 1 }); }
    catch { return; }
  }
  if (img.src !== prankQrUrl) img.src = prankQrUrl;
}
function renderSlot() {
  const bal = $('#slot-balance'); if (!bal) return;
  bal.textContent = fmt(slotBalance);
  bal.classList.toggle('low', slotBalance < SLOT_STAKE);
  const prank = $('#slot-prank');
  const low = slotBalance < SLOT_STAKE;
  prank?.classList.toggle('hidden', !low);
  if (low) void ensurePrankQr();
  if (low && !prevSlotLow && prank) {
    // Überraschungs-Animation + Button wirkt erst „lade-nicht-drückbar“, dann geht er wirklich
    prank.classList.remove('show'); void prank.offsetWidth; prank.classList.add('show');
    const btn = $('#btn-slot-refill') as HTMLButtonElement | null;
    if (btn) { btn.disabled = true; btn.textContent = 'Wird geladen …'; }
    window.clearTimeout(refillTimer);
    refillTimer = window.setTimeout(() => {
      if (btn) { btn.disabled = false; btn.textContent = '+1.000 gratis holen (geht wirklich 😄)'; }
    }, 2600);
  }
  if (!low && prevSlotLow) {
    window.clearTimeout(refillTimer);
    const btn = $('#btn-slot-refill') as HTMLButtonElement | null;
    if (btn) { btn.disabled = false; btn.textContent = '+1.000 gratis holen'; }
  }
  prevSlotLow = low;
  const st = $('#slot-stats');
  if (st) st.textContent = slotStats.spins
    ? `Spins: ${slotStats.spins} · Gewinne: ${slotStats.wins} · Top-Gewinn: ${fmt(slotStats.topWin)} 🪙 · Auszahlungsquote ~${Math.round(exactRtp() * 100)} %`
    : `Noch keine Spins. Einsatz 100 – Auszahlungsquote ~${Math.round(exactRtp() * 100)} % wie an einem echten Automaten.`;
  const btn = $('#btn-slot-spin') as HTMLButtonElement | null;
  if (btn) btn.disabled = slotSpinning;
}
function chipPop(x: number, y: number, text: string) {
  const el = document.createElement('div'); el.className = 'chip-pop'; el.textContent = text;
  el.style.left = `${x}px`; el.style.top = `${y}px`;
  document.body.appendChild(el); setTimeout(() => el.remove(), 1000);
}
function fallingChips(n = 10) {
  const cols = ['#e8a63d', '#2bb3a3', '#c07dff', '#ff7a6b', '#ffd76a'];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('div'); c.className = 'falling-chip';
    c.style.left = `${Math.random() * 96}vw`; c.style.background = cols[i % cols.length];
    c.style.animationDuration = `${1.6 + Math.random() * 1.4}s`; c.style.animationDelay = `${Math.random() * 0.35}s`;
    document.body.appendChild(c); setTimeout(() => c.remove(), 3400);
  }
}
function floatSuit(x: number) {
  const s = document.createElement('div'); s.className = 'float-suit';
  s.textContent = ['♠', '♥', '♦', '♣'][Math.floor(Math.random() * 4)];
  s.style.left = `${x}px`; document.body.appendChild(s); setTimeout(() => s.remove(), 5100);
}
function spinSlot() {
  if (slotSpinning) return;
  const result = $('#slot-result'); const machine = $('#slot-machine');
  const reels = [0, 1, 2].map(i => $(`#slot-reel-${i}`));
  if (slotBalance < SLOT_STAKE) {
    renderSlot();
    if (result) result.textContent = '🎰 Guthaben leer! Unten wartet eine Überraschung – oder hol dir +1.000 gratis.';
    sound.warn(); return;
  }
  slotSpinning = true; slotBalance -= SLOT_STAKE; saveSlot(); renderSlot();
  machine.classList.add('spinning'); machine.classList.remove('win');
  reels.forEach(r => { r.classList.add('spinning'); r.classList.remove('slot-win', 'mega'); });
  if (result) result.textContent = 'Walzen laufen … 🍀';
  sound.click();
  const shuffle = window.setInterval(() => { reels.forEach(r => { r.textContent = pickReel(); }); }, 70);
  const finals = [pickReel(), pickReel(), pickReel()] as [string, string, string];
  finals.forEach((sym, i) => {
    window.setTimeout(() => {
      reels[i].textContent = sym; reels[i].classList.remove('spinning'); sound.slotStop();
      if (i === 2) {
        window.clearInterval(shuffle);
        const res = evaluate(finals);
        slotSpinning = false;
        slotStats.spins++; if (res.win > 0) slotStats.wins++;
        slotStats.topWin = Math.max(slotStats.topWin, res.win);
        slotBalance += res.win; saveSlot();
        if (res.win > 0) {
          machine.classList.add('win'); sound.slotWin(res.win >= 600);
          if (res.kind === 'pair') reels.forEach((r, ri) => { if (finals.filter(s => s === finals[ri]).length >= 2 && finals[ri] === finals[(ri + 1) % 3]) r.classList.add('slot-win'); });
          if (res.kind === 'triple' || res.kind === 'mega') reels.forEach(r => r.classList.add('slot-win', ...(res.kind === 'mega' ? ['mega'] : [])));
        }
        if (result) {
          result.textContent = res.win > 0
            ? `${res.label} +${fmt(res.win)} 🪙${res.win === SLOT_STAKE ? ' (Einsatz zurück)' : ''}`
            : `Kein Gewinn – ${fmt(SLOT_STAKE)} verloren. Beim nächsten Spin klappt's!`;
        }
        if (res.win >= 500) {
          confetti(); fallingChips(14);
          const rect = machine.getBoundingClientRect();
          chipPop(rect.left + rect.width / 2, rect.top + 30, `+${fmt(res.win)} 🪙`);
        } else if (res.win > 0) {
          const rect = machine.getBoundingClientRect();
          chipPop(rect.left + rect.width / 2, rect.top + 30, `+${fmt(res.win)} 🪙`);
        }
        machine.classList.remove('spinning'); renderSlot();
      }
    }, 650 + i * 450);
  });
}
function decoChips() {
  if (window.innerWidth <= 600) return;
  const vals = [25, 50, 100, 500];
  const cols = ['radial-gradient(circle at 38% 32%,#ffd76a,#9a5b12 72%)', 'radial-gradient(circle at 38% 32%,#2bb3a3,#0d6e63 72%)', 'radial-gradient(circle at 38% 32%,#c07dff,#6d28c9 72%)', 'radial-gradient(circle at 38% 32%,#ff7a6b,#b32418 72%)'];
  for (let i = 0; i < 10; i++) {
    const d = document.createElement('div'); d.className = 'deco-chip'; d.textContent = String(vals[i % 4]);
    d.style.background = cols[i % 4]; d.style.left = `${(i * 9 + 3) % 96}vw`; d.style.top = `${6 + (i * 11) % 86}vh`;
    d.style.animationDelay = `${i * 0.7}s`;
    document.body.appendChild(d);
  }
}

/* ---------- Lobby ---------- */
function renderLobbyPlayers() {
  const wrap = $('#lobby-players'); if (!wrap || !game) return;
  $('#player-count').textContent = `(${game.players.filter(p => p.status !== 'out').length}/8)`;
  const startBtn = $('#btn-start') as HTMLButtonElement;
  startBtn.disabled = isInGameCount() < 2;
  wrap.innerHTML = game.players.filter(p => p.status !== 'out').map(p => `
    <div class="lobby-player"><span class="mini-av" style="${avStyle(p)}">${esc(p.avatar)}</span>
      <span class="grow">${esc(p.name)}${p.id === myId ? ' (Du)' : ''}${p.bot ? ' 🤖' : ''}<br><small>🪙 ${esc(fmt(p.chips))}</small></span>
      <span class="chipadj"><button data-lobby="adj" data-id="${esc(p.id)}" data-d="-1000" title="-1.000">−1k</button><button data-lobby="adj" data-id="${esc(p.id)}" data-d="-100" title="-100">−</button><button data-lobby="adj" data-id="${esc(p.id)}" data-d="100" title="+100">+</button><button data-lobby="adj" data-id="${esc(p.id)}" data-d="1000" title="+1.000">+1k</button>
      ${p.id !== myId ? `<button data-lobby="kick" data-id="${esc(p.id)}" title="Entfernen">✕</button>` : ''}</span></div>`).join('')
    || '<p class="hint-small">Noch niemand hier – teile den Code oder den QR-Code.</p>';
}
async function createRoom(resumeState?: { code: string; hostMode: HostMode; state: GameState }) {
  lobbyErr('');
  const name = ($('#inp-name') as HTMLInputElement).value.trim() || 'Host';
  roomCode = resumeState?.code ?? makeRoomCode();
  kickedIds.clear();
  hostModeSel = resumeState?.hostMode ?? hostModeSel;
  const createBtn = $('#btn-create') as HTMLButtonElement;
  const createBtnText = createBtn.textContent;
  createBtn.disabled = true; createBtn.textContent = '⏳ Raum wird erstellt …';
  let peerOk = false;
  for (let attempt = 0; attempt < 2 && !peerOk; attempt++) {
    net = new Net();
    net.onData = (d, peer) => onHostData(d, peer);
    net.onClose = () => { renderLobbyPlayers(); };
    try {
      await net.host(roomCode);
      peerOk = true;
    } catch {
      try { net?.destroy(); } catch { /* noop */ }
      if (attempt === 0) {
        await new Promise(r => setTimeout(r, 1200));
        if (!resumeState) roomCode = makeRoomCode(); // neuer Code bei Kollision/Fehler (außer Resume)
      }
    }
  }
  createBtn.disabled = false; createBtn.textContent = createBtnText;
  isHost = true; role = 'player';
  myId = peerOk && net ? net.myId : 'local-host-' + roomCode;
  if (!peerOk) net = null; // Offline-Fallback: Bots lokal spielen, keine Fernspieler
  if (resumeState) {
    game = resumeState.state; game.hostId = myId; game.paused = true; game.endsAt = null;
  } else {
    game = createGame(myId, hostModeSel, drinkModeSel);
    if (hostModeSel === 'play') {
      const me = makePlayer(myId, name, AVATARS[selAvatar], selAvatar);
      game.players.push(me);
    }
    if ($('#chk-bots') instanceof HTMLInputElement && ($('#chk-bots') as HTMLInputElement).checked) {
      BOTDEFS.forEach((b, i) => {
        const bp = makePlayer('bot-' + i + '-' + Math.random().toString(36).slice(2, 6), b.name, b.avatar, i + 2, true);
        game!.players.push(bp);
      });
    }
  }
  game.players.forEach((p, i) => (p.seat = i));
  $('#room-card').classList.remove('hidden');
  const roomNote = $('#room-note');
  if (roomNote) {
    roomNote.classList.toggle('hidden', peerOk);
    if (!peerOk) roomNote.textContent = '⚠️ Kein Verbindungs-Server erreichbar (Internet/Blockade?) – Offline-Modus: Du kannst jetzt mit Bots lokal spielen. Andere Geräte können in diesem Raum nicht beitreten.';
  }
  if (!peerOk) lobbyErr('PeerJS nicht erreichbar – Offline-Modus mit Bots gestartet (siehe Karte unten).');
  $('#room-code-big').textContent = roomCode;
  const link = `${location.origin}${location.pathname}?code=${roomCode}`;
  ($('#join-link') as HTMLInputElement).value = link;
  try {
    const url = await QRCode.toDataURL(link, { width: 360, margin: 1 });
    $('#qr-wrap').innerHTML = `<img alt="QR-Code zum Beitreten (Raum ${esc(roomCode)})" src="${url}"/>`;
  } catch { $('#qr-wrap').innerHTML = `<div class="room-code">${esc(roomCode)}</div>`; }
  localStorage.setItem('sp-host-code', roomCode);
  localStorage.removeItem('sp-last-room');
  saveHost(); renderLobbyPlayers();
  $('#btn-resume-host').classList.add('hidden');
  // Start-Karte sicher ins Bild holen (sonst „passiert nichts“ bei langem Fenster)
  window.setTimeout(() => {
    $('#room-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    const sb = $('#btn-start') as HTMLButtonElement | null;
    if (sb && !sb.disabled && window.matchMedia('(pointer:fine)').matches) sb.focus({ preventScroll: true });
  }, 80);
}
async function joinRoom(codeRaw: string, asSpectator: boolean) {
  lobbyErr('');
  const code = codeRaw.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) { lobbyErr('Bitte einen gültigen 6-stelligen Code eingeben.'); return; }
  const name = ($('#inp-name') as HTMLInputElement).value.trim() || (asSpectator ? 'Zuschauer' : 'Spieler');
  if (joinInFlight) return;
  joinInFlight = true;
  try { sessionStorage.removeItem('sp-kicked-code'); } catch { /* noop */ }
  try { net?.destroy(); } catch { /* noop */ }
  net = new Net();
  net.onData = d => onClientData(d);
  net.onClose = () => { if (game && !document.hidden) { /* bleibt in der Ansicht, Sync folgt nach Reconnect */ } };
  show('screen-game');
  try {
    await net.join(code);
  } catch (e) {
    joinInFlight = false;
    show('screen-lobby');
    lobbyErr(e instanceof Error ? e.message : 'Verbindung fehlgeschlagen.');
    return;
  }
  role = asSpectator ? 'spectator' : 'player';
  myId = net.myId; roomCode = code;
  localStorage.setItem('sp-last-room', JSON.stringify({ code, spectator: asSpectator }));
  localStorage.setItem('sp-name', name);
  net.sendHost({ type: 'join', role, player: { id: myId, name, avatar: AVATARS[selAvatar], color: selAvatar } });
  setTimeout(() => { if (!game) { joinInFlight = false; show('screen-lobby'); lobbyErr('Keine Antwort vom Host. Läuft das Spiel noch?'); } }, 15000);
}
function startFromLobby() {
  if (!game || !isHost) return;
  if (isInGameCount() < 2) { lobbyErr('Mindestens 2 Spieler nötig.'); return; }
  show('screen-game');
  hostCmd('startRound');
}

/* ---------- Editor ---------- */
function renderEditor() {
  const qs = customQuestions();
  $('#ed-count').textContent = `(${qs.length} eigene · ${QUESTIONS.length} Standard)`;
  const locked = gameRunning();
  ($('#ed-add') as HTMLButtonElement).disabled = locked;
  ($('#ed-export') as HTMLButtonElement).disabled = locked;
  ($('#ed-clear') as HTMLButtonElement).disabled = locked;
  ($('#ed-import') as HTMLInputElement).disabled = locked;
  $('#ed-list').innerHTML = qs.map((q, i) => `<div class="ed-item"><span class="grow">${esc(q.question)}<small>${esc(q.hint1)} · ${esc(q.hint2)} · <strong>${esc(fmt(q.answer))}</strong> · ${esc(q.category)}</small></span><button class="btn small danger" data-eddel="${i}" ${locked ? 'disabled' : ''}>✕</button></div>`).join('')
    || '<p class="hint-small">Noch keine eigenen Fragen. Die Standardfragen oben im Paket bleiben immer verfügbar.</p>';
  if (locked) $('#ed-error').textContent = '🔒 Editor ist während eines laufenden Spiels gesperrt.';
}

/* ---------- Support-Tickets ---------- */
let pendingTicket: SupportTicket | null = null;
function buildSupportTicket(): SupportTicket {
  const name = ($('#sup-name') as HTMLInputElement).value.trim();
  const category = ($('#sup-category') as HTMLSelectElement).value as SupportCategory;
  const message = ($('#sup-message') as HTMLTextAreaElement).value.trim();
  const withContext = ($('#sup-context') as HTMLInputElement).checked;
  const s = viewState();
  const context: Record<string, string> = withContext ? {
    'Raum-Code': roomCode || '-',
    'Rolle': isHost ? `Host (${game?.hostMode ?? hostModeSel})` : role,
    'Phase': s?.phase ?? 'lobby',
    'Runde': s ? String(s.round) : '-',
    'Spieler': s ? String(s.players.filter(p => p.status !== 'out').length) : '-',
    'Trinkspiel': s?.drinkMode ?? drinkModeSel,
    'Browser': navigator.userAgent.slice(0, 120),
    'Fenster': `${window.innerWidth}x${window.innerHeight}`,
    'Seite': location.origin + location.pathname,
  } : {};
  return { id: makeTicketId(), ts: new Date().toISOString(), name, category, message, context };
}
function renderSupportHistory() {
  const wrap = $('#sup-history'); if (!wrap) return;
  const tickets = loadTickets();
  if (!tickets.length) { wrap.innerHTML = ''; return; }
  wrap.innerHTML = `<div class="flabel">🧾 Deine bisherigen Meldungen (nur auf diesem Gerät)</div>` + tickets.map((t, i) =>
    `<div class="sup-history-item"><span><strong>${esc(t.id)}</strong> · ${esc(t.category)} · ${esc(t.ts.slice(0, 16).replace('T', ' '))}<br><small>${esc(t.message.slice(0, 90))}</small></span><button type="button" class="btn small ghost" data-sup-copy="${i}">Kopieren</button></div>`).join('');
  wrap.querySelectorAll('[data-sup-copy]').forEach(b => b.addEventListener('click', async () => {
    const t = loadTickets()[Number((b as HTMLElement).dataset.supCopy ?? 0)];
    if (!t) return;
    try { await navigator.clipboard.writeText(ticketToText(t)); (b as HTMLElement).textContent = '✓ Kopiert'; } catch { (b as HTMLElement).textContent = 'Fehler'; }
  }));
}
function openSupport() {
  pendingTicket = null;
  const nameInp = $('#sup-name') as HTMLInputElement;
  if (!nameInp.value.trim()) nameInp.value = ($('#inp-name') as HTMLInputElement | null)?.value ?? localStorage.getItem('sp-name') ?? '';
  const st = $('#sup-status'); if (st) st.textContent = '';
  renderSupportHistory();
  const dlg = $('#support-dialog') as HTMLDialogElement;
  if (dlg && !dlg.open) dlg.showModal();
}

/* ---------- Events ---------- */
function bindEvents() {
  // Avatar-Picker
  $('#avatar-picker').innerHTML = AVATARS.map((a, i) => `<button class="avbtn ${i === selAvatar ? 'sel' : ''}" data-avatar="${i}" role="radio" aria-checked="${i === selAvatar}" aria-label="Avatar ${esc(a)}">${a}</button>`).join('');
  $$('#avatar-picker [data-avatar]').forEach(b => b.addEventListener('click', () => {
    selAvatar = Number((b as HTMLElement).dataset.avatar);
    localStorage.setItem('sp-avatar', String(selAvatar));
    $$('#avatar-picker .avbtn').forEach(x => x.classList.toggle('sel', x === b));
  }));
  const nameInp = $('#inp-name') as HTMLInputElement;
  nameInp.value = localStorage.getItem('sp-name') ?? '';
  nameInp.addEventListener('change', () => localStorage.setItem('sp-name', nameInp.value));

  $$('#host-mode-seg .segbtn').forEach(b => b.addEventListener('click', () => {
    hostModeSel = (b as HTMLElement).dataset.hostmode as HostMode;
    $$('#host-mode-seg .segbtn').forEach(x => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-checked', String(on)); });
  }));

  // Trinkspiel-Schwierigkeit (wird beim Erstellen des Raums fest in den Spielstand übernommen)
  const syncDrinkSeg = () => {
    $$('#drink-mode-seg .segbtn').forEach(x => { const on = (x as HTMLElement).dataset.drinkmode === drinkModeSel; x.classList.toggle('active', on); x.setAttribute('aria-checked', String(on)); });
    const hint = $('#drink-rules-hint'); if (hint) hint.textContent = drinkRulesSummary(drinkModeSel);
  };
  syncDrinkSeg();
  $$('#drink-mode-seg .segbtn').forEach(b => b.addEventListener('click', () => {
    drinkModeSel = ((b as HTMLElement).dataset.drinkmode as DrinkMode) || 'off';
    localStorage.setItem('sp-drink-mode', drinkModeSel);
    syncDrinkSeg();
  }));

  // Support-Tickets (Lobby-Button + Button in der Spielleiste)
  $('#btn-support')?.addEventListener('click', openSupport);
  $('#btn-support-game')?.addEventListener('click', openSupport);
  $('#sup-cancel')?.addEventListener('click', () => ($('#support-dialog') as HTMLDialogElement).close());
  $('#sup-github')?.addEventListener('click', () => {
    pendingTicket ??= buildSupportTicket();
    saveTicket(pendingTicket);
    renderSupportHistory();
    window.open(githubIssueUrl(pendingTicket), '_blank', 'noopener');
  });
  $('#support-form')?.addEventListener('submit', async (e: Event) => {
    e.preventDefault();
    const msg = ($('#sup-message') as HTMLTextAreaElement).value.trim();
    const st = $('#sup-status');
    if (!msg) { if (st) st.textContent = 'Bitte kurz beschreiben, was passiert ist.'; return; }
    pendingTicket = buildSupportTicket();
    const sent = await submitToWebhook(pendingTicket);
    saveTicket(pendingTicket);
    renderSupportHistory();
    if (st) st.textContent = sent
      ? `✓ Ticket ${pendingTicket.id} gesendet – danke für die Meldung!`
      : `✓ Ticket ${pendingTicket.id} auf diesem Gerät gespeichert. Bitte noch „In GitHub öffnen“ klicken (oder unten kopieren und schicken), damit der Entwickler es bekommt.`;
    if (sent) window.setTimeout(() => { try { ($('#support-dialog') as HTMLDialogElement).close(); } catch { /* offen egal */ } }, 1200);
  });

  $('#btn-create').addEventListener('click', () => void createRoom().catch(e => lobbyErr('Raum konnte nicht erstellt werden: ' + (e instanceof Error ? e.message : 'unbekannter Fehler'))));
  $('#btn-join').addEventListener('click', () => void joinRoom(($('#inp-code') as HTMLInputElement).value, false));
  $('#btn-spectator').addEventListener('click', () => void joinRoom(($('#inp-code') as HTMLInputElement).value, true));
  $('#btn-start').addEventListener('click', startFromLobby);
  $('#btn-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(($('#join-link') as HTMLInputElement).value); ($('#btn-copy') as HTMLElement).textContent = '✓ Kopiert'; setTimeout(() => ($('#btn-copy') as HTMLElement).textContent = 'Kopieren', 1500); } catch { /* noop */ }
  });
  $('#btn-reconnect').addEventListener('click', () => {
    const r = JSON.parse(localStorage.getItem('sp-last-room') ?? 'null') as { code: string; spectator?: boolean } | null;
    if (r) void joinRoom(r.code, !!r.spectator);
  });
  $('#btn-resume-host').addEventListener('click', () => { const sv = loadHostSave(); if (sv) void createRoom(sv); });
  $('#btn-editor-open').addEventListener('click', () => { renderEditor(); show('screen-editor'); });
  $$('[data-back-lobby]').forEach(b => b.addEventListener('click', () => show('screen-lobby')));

  $('#btn-sound').addEventListener('click', () => {
    sound.set(!sound.enabled);
    $('#btn-sound').textContent = sound.enabled ? '🔊' : '🔇';
  });
  $('#btn-sound').textContent = sound.enabled ? '🔊' : '🔇';
  $('#btn-fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  });
  $('#btn-slot-spin').addEventListener('click', spinSlot);
  $('#btn-slot-refill').addEventListener('click', () => {
    slotBalance += 1000; saveSlot(); renderSlot(); sound.slotWin(false);
    const r = $('#slot-result'); if (r) r.textContent = '🎁 +1.000 Spielmünzen aufs Haus – dreh weiter!';
  });
  renderSlot();
  $('#btn-leave').addEventListener('click', () => {
    if (confirm('Spiel verlassen?')) { localStorage.removeItem('sp-last-room'); net?.destroy(); location.href = location.pathname; }
  });

  // Beide Schätzfelder (Mitte + Handy-Leiste) synchron halten + Enter zum Absenden
  document.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.classList?.contains('est-input-val')) $$('.est-input-val').forEach(el => { if (el !== t) (el as HTMLInputElement).value = t.value; });
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (e.key === 'Enter' && t.classList?.contains('est-input-val')) { e.preventDefault(); submitFromInput(); }
  });

  // Delegation: Spielaktionen + Lobby-Buttons
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const cornerChip = t.closest('.corner-chip') as HTMLElement | null;
    if (cornerChip) {
      const r = cornerChip.getBoundingClientRect();
      fallingChips(8); floatSuit(r.left + r.width / 2);
      chipPop(r.left + r.width / 2, r.top, `🪙 ${cornerChip.dataset.chipval} 🎉`);
      sound.click(); sound.slotWin(false);
      return;
    }
    const lobbyBtn = t.closest('[data-lobby]') as HTMLElement | null;
    if (lobbyBtn && isHost) {
      const id = lobbyBtn.dataset.id ?? '';
      if (lobbyBtn.dataset.lobby === 'kick' && confirm('Spieler wirklich entfernen?')) hostCmd('kick', { id });
      if (lobbyBtn.dataset.lobby === 'adj') hostCmd('adjustChips', { id, delta: Number(lobbyBtn.dataset.d ?? 0) });
      return;
    }
    const kickBtn = t.closest('[data-kick]') as HTMLElement | null;
    if (kickBtn && isHost) {
      const id = kickBtn.dataset.kick ?? '';
      const nm = game?.players.find(p => p.id === id)?.name ?? 'Spieler';
      if (confirm(`${nm} wirklich entfernen? Er/sie fliegt sofort aus dem Spiel (gesetzter Einsatz bleibt im Pot).`)) hostCmd('kick', { id });
      return;
    }
    const edDel = t.closest('[data-eddel]') as HTMLElement | null;
    if (edDel && !gameRunning()) {
      const qs = customQuestions(); qs.splice(Number(edDel.dataset.eddel), 1); saveCustom(qs); renderEditor(); return;
    }
    const el = t.closest('[data-act]') as HTMLElement | null;
    if (!el || el.hasAttribute('disabled')) return;
    const act = el.dataset.act ?? '';
    if (act === 'estimate') { submitFromInput(); return; }
    if (act === 'edit-estimate') {
      editingEstimate = true; renderAll();
      window.setTimeout(() => { const inp = $('#est-input') as HTMLInputElement | null; inp?.scrollIntoView({ block: 'center', behavior: 'smooth' }); inp?.focus({ preventScroll: true }); }, 60);
      return;
    }
    if (act === 'quick') {
      const s = viewState(); const me = myPlayer(); if (!s || !me) return;
      const slider = $('#raise-slider') as HTMLInputElement | null;
      const minRaiseTo = s.currentBet + s.minRaise;
      const maxRaiseTo = me.betStreet + me.chips;
      let target = minRaiseTo;
      if (el.dataset.q === 'half') target = Math.round(s.currentBet + (s.pot + (s.currentBet - me.betStreet)) / 2);
      if (el.dataset.q === 'pot') target = s.currentBet + s.pot + (s.currentBet - me.betStreet);
      target = Math.max(minRaiseTo, Math.min(maxRaiseTo, target));
      if (slider) { slider.value = String(target); slider.dispatchEvent(new Event('input')); }
      return;
    }
    if (act === 'fold' || act === 'check' || act === 'call' || act === 'allin') { sendAction(act); return; }
    if (act === 'raise') {
      const slider = $('#raise-slider') as HTMLInputElement | null;
      sendAction('raise', slider ? Number(slider.value) : 0); return;
    }
    if (act.startsWith('host-')) {
      const map: Record<string, string> = {
        'host-start-round': 'startRound', 'host-finish-est': 'finishEstimating',
        'host-reveal1': 'reveal1', 'host-reveal2': 'reveal2', 'host-reveal-sol': 'revealAnswer',
        'host-pause': 'pause', 'host-abort': 'abort', 'host-newgame': 'newGame',
      };
      const cmd = map[act]; if (cmd) hostCmd(cmd);
      return;
    }
  });

  // Editor
  $('#ed-add').addEventListener('click', () => {
    const q = ($('#ed-q') as HTMLInputElement).value.trim();
    const h1 = ($('#ed-h1') as HTMLInputElement).value.trim();
    const h2 = ($('#ed-h2') as HTMLInputElement).value.trim();
    const a = parseFloat(($('#ed-a') as HTMLInputElement).value.replace(',', '.'));
    const cat = ($('#ed-cat') as HTMLInputElement).value.trim() || 'Eigene';
    const err = $('#ed-error');
    if (!q || !Number.isFinite(a)) { err.textContent = 'Bitte Frage und eine zahlmäßige Antwort angeben.'; return; }
    err.textContent = '';
    const qs = customQuestions();
    qs.push({ id: 'custom-' + now(), question: q, hint1: h1, hint2: h2, answer: a, category: cat });
    saveCustom(qs); renderEditor();
    ($('#ed-q') as HTMLInputElement).value = ''; ($('#ed-h1') as HTMLInputElement).value = ''; ($('#ed-h2') as HTMLInputElement).value = ''; ($('#ed-a') as HTMLInputElement).value = '';
  });
  $('#ed-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(customQuestions(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'schaetzpoker-fragen.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('#ed-clear').addEventListener('click', () => { if (confirm('Alle eigenen Fragen löschen?')) { saveCustom([]); renderEditor(); } });
  $('#ed-import').addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
    try {
      const txt = await f.text();
      const arr = JSON.parse(txt) as Array<Record<string, unknown>>;
      if (!Array.isArray(arr)) throw new Error('Kein Array');
      const qs = customQuestions();
      let ok = 0;
      for (const r of arr) {
        const answer = Number(r.answer);
        if (typeof r.question === 'string' && r.question.trim() && Number.isFinite(answer)) {
          qs.push({ id: 'custom-' + now() + '-' + ok, question: String(r.question), hint1: String(r.hint1 ?? ''), hint2: String(r.hint2 ?? ''), answer, category: String(r.category ?? 'Import') });
          ok++;
        }
      }
      saveCustom(qs); renderEditor();
      $('#ed-error').textContent = `${ok} Frage(n) importiert.`;
    } catch { $('#ed-error').textContent = 'Import fehlgeschlagen: ungültiges JSON.'; }
  });

  // TV-Fernbedienung: Pfeiltasten bewegen den Fokus, Enter aktiviert
  document.addEventListener('keydown', (e) => {
    if (!e.key.startsWith('Arrow') || $('#screen-game').classList.contains('hidden')) return;
    const els = $$('#screen-game button:not([disabled]), #screen-game input:not([disabled])').filter(el => el.offsetParent !== null);
    if (!els.length) return;
    const idx = els.indexOf(document.activeElement as HTMLElement);
    let next = idx;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = Math.min(els.length - 1, idx + 1);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = Math.max(0, idx - 1);
    if (idx < 0) next = 0;
    els[next]?.focus(); e.preventDefault();
  });
}

/* ---------- Init ---------- */
function init() {
  bindEvents();
  decoChips();
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  if (code) ($('#inp-code') as HTMLInputElement).value = code.toUpperCase();
  // Kahoot-Flow: QR gescannt + Name schon bekannt -> direkt als Spieler beitreten
  if (code && localStorage.getItem('sp-name')?.trim() && sessionStorage.getItem('sp-kicked-code') !== code.toUpperCase()) {
    const hs = loadHostSave();
    if (!hs || hs.code !== code.toUpperCase()) {
      setTimeout(() => void joinRoom(code, false), 400);
    }
  }
  const last = localStorage.getItem('sp-last-room');
  if (last) {
    try {
      const r = JSON.parse(last) as { code: string; spectator?: boolean };
      const b = $('#btn-reconnect');
      b.textContent = `↻ Zurück in Raum ${r.code}`;
      $('#reconnect-box').classList.remove('hidden');
      if (!loadHostSave() && !code) {
        // automatisch wieder am eigenen Platz einsteigen
        setTimeout(() => void joinRoom(r.code, !!r.spectator), 300);
      }
    } catch { /* noop */ }
  }
  if (loadHostSave()) $('#btn-resume-host').classList.remove('hidden');
  // Bots beim Schätzen automatisch schätzen lassen (Host-Tick, nur wenn Schätzphase läuft)
  setInterval(() => {
    if (isHost && game && !game.paused && game.phase === 'estimating' && game.question) {
      let changed = false;
      for (const p of game.players) {
        if (p.bot && p.status === 'active' && p.estimate == null) {
          if (submitEstimate(game, p.id, botEstimate(game.question.answer))) changed = true;
        }
      }
      if (changed) afterHostChange();
    }
  }, 1500);
  setInterval(() => { hostTick(); }, 200);
  setInterval(() => { updateTimerDom(); }, 250);
  show('screen-lobby');
  void storedSecret();
}
init();
