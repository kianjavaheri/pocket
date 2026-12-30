import type { AuthResponse, User } from '@shared/types';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { shareSession } from '../../modules/pocket-shared';
import { api, API_URL, setAuthToken, setUnauthorizedHandler } from '@/lib/api';
import { isDesktop } from '@/lib/desktop';
import { kv, secure } from '@/lib/storage';

const TOKEN_KEY = 'pocket.token';
const USER_KEY = 'pocket.user';

interface AuthState {
  status: 'loading' | 'signedOut' | 'signedIn';
  user: User | null;
  init(): Promise<void>;
  signedIn(res: AuthResponse): Promise<void>;
  setUser(user: User): void;
  /** Asks the server who this is now: the name may have been changed on another device. */
  refreshUser(): void;
  signOut(): Promise<void>;
}

export const deviceName = () => (isDesktop ? 'Desktop' : Platform.OS === 'web' ? 'Web' : Platform.OS === 'ios' ? 'iPhone' : Platform.OS);

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  user: null,

  async init() {
    const [token, user] = await Promise.all([secure.get(TOKEN_KEY), kv.get<User>(USER_KEY)]);
    if (!token || !user) {
      set({ status: 'signedOut' });
      return;
    }
    // Optimistically signed in so the cached library + offline files work without network.
    setAuthToken(token);
    shareSession(token, API_URL); // share extension uploads as this user
    set({ status: 'signedIn', user });
    get().refreshUser();
  },

  async signedIn({ token, user }) {
    setAuthToken(token);
    shareSession(token, API_URL);
    await Promise.all([secure.set(TOKEN_KEY, token), kv.set(USER_KEY, user)]);
    set({ status: 'signedIn', user });
  },

  setUser(user) {
    set({ user });
    kv.set(USER_KEY, user);
  },

  refreshUser() {
    api.me().then(
      (user) => get().user?.id === user.id && get().setUser(user),
      () => {},
    );
  },

  async signOut() {
    if (get().status === 'signedIn') await api.logout().catch(() => {});
    setAuthToken(null);
    shareSession(null, API_URL);
    await Promise.all([secure.remove(TOKEN_KEY), kv.remove(USER_KEY)]);
    set({ status: 'signedOut', user: null });
  },
}));

setUnauthorizedHandler(() => {
  // Session revoked/expired server-side.
  void useAuth.getState().signOut();
});

// In a browser, someone who isn't signed in gets the landing page at "/" (api/src/landing.ts). This is how the server knows.
if (Platform.OS === 'web' && !isDesktop) {
  useAuth.subscribe(({ status }, before) => {
    if (status === before.status || status === 'loading') return;
    const secureOnly = window.location.protocol === 'https:' ? '; secure' : '';
    document.cookie = `pocket_app=1; path=/; max-age=${status === 'signedIn' ? 365 * 24 * 3600 : 0}; samesite=lax${secureOnly}`;
  });
}
