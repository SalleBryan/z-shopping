import { persistentAtom } from '@nanostores/persistent';

/** Display-only: who is signed in, for the header. Tokens stay with Amplify. */
export interface Session {
  name: string;
  email: string;
}

export const $session = persistentAtom<Session | null>('z-shopping:session', null, {
  encode: JSON.stringify,
  decode: (raw) => {
    try {
      const v = JSON.parse(raw) as Partial<Session> | null;
      return v && typeof v.email === 'string' ? { name: String(v.name ?? ''), email: v.email } : null;
    } catch {
      return null;
    }
  },
});

export const setSession = (session: Session | null) => $session.set(session);
