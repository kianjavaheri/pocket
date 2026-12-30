import type { FromHub, ToHub } from '@shared/devices';
import { AppState, Platform } from 'react-native';
import { create } from 'zustand';

import { useAuth } from '@/stores/auth';
import { useLibrary } from '@/stores/library';
import { API_URL, CLIENT_ID, getAuthToken } from './api';
import { outbox } from './outbox';

/**
 * Live connection. Each signed-in client keeps a WebSocket to the user's hub on the API; when any other
 * device changes something (a tag, a note, a new upload…) the hub pings and we refetch. That message
 * carries no data, so the library endpoint stays the single source of truth. Devices also find each other
 * here, to play on one from another (stores/connect.ts).
 */
export const useLive = create<{ connected: boolean; tick: number; /** Another device saved a project of the editor. */ projects: number }>(() => ({ connected: false, tick: 0, projects: 0 }));

let ws: WebSocket | null = null;
let wanted = false;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;
let heardAt = 0;

function resync() {
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    void useLibrary.getState().refresh();
    useLive.setState((s) => ({ tick: s.tick + 1 })); // screens with their own data (notes) refetch
  }, 250);
}

// Edits made offline are on the server now: show what came of them.
outbox.setOnSynced(resync);

let onMessage: (m: Exclude<FromHub, { type: 'changed' }>) => void = () => {};
let onOpen = () => {};
let onStop = () => {};
/** `open`: connected (again). `stop`: signed out. */
export function setLiveHandlers(h: { message: typeof onMessage; open: () => void; stop: () => void }) {
  onMessage = h.message;
  onOpen = h.open;
  onStop = h.stop;
}

/** False when there's no connection. */
export function sendLive(m: ToHub): boolean {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(m));
  return true;
}

function connect() {
  const token = getAuthToken();
  if (!wanted || ws || !token) return;
  const url = `${API_URL.replace(/^http/, 'ws')}/api/live?token=${encodeURIComponent(token)}&client=${CLIENT_ID}`;
  const sock = new WebSocket(url);
  let ping: ReturnType<typeof setInterval> | null = null;
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    // Anything missed while disconnected.
    if (retry > 0) resync();
    retry = 0;
    useLive.setState({ connected: true });
    ping = setInterval(() => sock.readyState === WebSocket.OPEN && sock.send('ping'), 30_000);
    onOpen();
  };
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    heardAt = Date.now();
    if (typeof e.data !== 'string' || e.data === 'pong') return;
    let m: FromHub;
    try {
      m = JSON.parse(e.data) as FromHub;
    } catch {
      return;
    }
    if (m.type === 'changed') {
      if (m.what === 'projects') return useLive.setState((s) => ({ projects: s.projects + 1 }));
      if (m.what === 'me') useAuth.getState().refreshUser();
      resync();
    }
    else onMessage(m);
  };
  sock.onclose = () => {
    if (ping) clearInterval(ping);
    // Let go of on purpose, or replaced already.
    if (ws !== sock) return;
    ws = null;
    useLive.setState({ connected: false });
    if (!wanted) return;
    retry += 1;
    retryTimer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(retry, 5)));
  };
  sock.onerror = () => sock.close();
}

function disconnect() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const sock = ws;
  ws = null;
  useLive.setState({ connected: false });
  sock?.close();
}

const phone = Platform.OS !== 'web';
let away = false;
/** Playing: iOS keeps the app running in the background, so the other devices can still reach it. */
let busy = false;
let restTimer: ReturnType<typeof setTimeout> | null = null;
/** A little longer than a pause usually takes; iOS stops the app itself soon after. */
const REST_MS = 25_000;

export function setLiveBusy(on: boolean) {
  busy = on;
  if (restTimer) clearTimeout(restTimer);
  restTimer = null;
  if (!phone || !away || !wanted) return;
  if (on) connect();
  else restTimer = setTimeout(() => away && !busy && disconnect(), REST_MS);
}

let installed = false;
function installLifecycle() {
  if (installed) return;
  installed = true;
  // Phones drop sockets in the background; reconnect (and catch up) when the app comes back.
  AppState.addEventListener('change', (state) => {
    away = state === 'background';
    if (!wanted) return;
    if (state === 'active') {
      if (!ws) {
        if (retryTimer) clearTimeout(retryTimer);
        retry = Math.max(retry, 1);
        return connect();
      }
      // Kept through the background: make sure it still works, a dead one can look open for minutes.
      const [sock, asked] = [ws, Date.now()];
      if (!phone || sock.readyState !== WebSocket.OPEN) return;
      sock.send('ping');
      setTimeout(() => {
        if (ws !== sock || heardAt >= asked) return;
        disconnect();
        retry = Math.max(retry, 1);
        connect();
      }, 4000);
    } else if (away && phone && !busy) {
      disconnect();
    }
  });
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    // Desktop: also catch up whenever the window regains focus (cheap safety net).
    window.addEventListener('focus', () => wanted && resync());
  }
}

export function startLive() {
  wanted = true;
  installLifecycle();
  connect();
}

export function stopLive() {
  wanted = false;
  disconnect();
  onStop();
}
