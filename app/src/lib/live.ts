import { AppState, Platform } from 'react-native';
import { create } from 'zustand';

import { useLibrary } from '@/stores/library';
import { API_URL, CLIENT_ID, getAuthToken } from './api';
import { outbox } from './outbox';

/**
 * Live sync. Each signed-in client keeps a WebSocket to the user's hub on the API; when any other
 * device changes something (a tag, a note, a new upload…) the hub pings and we refetch. Messages
 * carry no data, so the library endpoint stays the single source of truth.
 */
export const useLive = create<{ connected: boolean; tick: number }>(() => ({ connected: false, tick: 0 }));

let ws: WebSocket | null = null;
let wanted = false;
let retry = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;

function resync() {
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    void useLibrary.getState().refresh();
    useLive.setState((s) => ({ tick: s.tick + 1 })); // screens with their own data (notes) refetch
  }, 250);
}

// Edits made offline are on the server now: show what came of them.
outbox.setOnSynced(resync);

function connect() {
  const token = getAuthToken();
  if (!wanted || ws || !token) return;
  const url = `${API_URL.replace(/^http/, 'ws')}/api/live?token=${encodeURIComponent(token)}&client=${CLIENT_ID}`;
  const sock = new WebSocket(url);
  ws = sock;
  sock.onopen = () => {
    // Anything missed while disconnected.
    if (retry > 0) resync();
    retry = 0;
    useLive.setState({ connected: true });
    pingTimer = setInterval(() => sock.readyState === WebSocket.OPEN && sock.send('ping'), 30_000);
  };
  sock.onmessage = (e) => {
    if (typeof e.data === 'string' && e.data.includes('"changed"')) resync();
  };
  sock.onclose = () => {
    if (ws === sock) ws = null;
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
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
  sock?.close();
}

let installed = false;
function installLifecycle() {
  if (installed) return;
  installed = true;
  // Phones drop sockets in the background; reconnect (and catch up) when the app comes back.
  AppState.addEventListener('change', (state) => {
    if (!wanted) return;
    if (state === 'active') {
      retry = Math.max(retry, 1);
      connect();
    } else if (state === 'background' && Platform.OS !== 'web') {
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
}
