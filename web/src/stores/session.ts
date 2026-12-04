import { persistentAtom } from '@nanostores/persistent';

/** Display-only: who is signed in, for the header. Tokens stay with Amplify. */
export interface Session {
  name: string;
  email: string;
  /** Small profile photo for the header avatar. */
  picture?: string;
}

export const $session = persistentAtom<Session | null>('z-shopping:session', null, {
  encode: JSON.stringify,
  decode: (raw) => {
    try {
      const v = JSON.parse(raw) as Partial<Session> | null;
      if (!v || typeof v.email !== 'string') return null;
      const picture = typeof v.picture === 'string' && /^(data:image\/|https:)/.test(v.picture) ? v.picture : undefined;
      return { name: String(v.name ?? ''), email: v.email, ...(picture ? { picture } : {}) };
    } catch {
      return null;
    }
  },
});

export const setSession = (session: Session | null) => $session.set(session);
