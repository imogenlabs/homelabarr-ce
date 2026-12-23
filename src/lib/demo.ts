import { apiFetchRaw, getInstance } from './api';
import type { User } from '../contexts/AuthContext';

// Set when a demo visitor signs out, so the demo does not sign them straight back in.
const SIGNED_OUT = 'hl_demo_signed_out';

export function rememberDemoSignOut() {
  try { sessionStorage.setItem(SIGNED_OUT, '1'); } catch { /* storage blocked: the demo just signs them in again */ }
}

export function forgetDemoSignOut() {
  try { sessionStorage.removeItem(SIGNED_OUT); } catch { /* storage blocked: nothing was saved */ }
}

/** Whether the server says it is the public demo. Null when it has not answered yet. */
export async function isDemo(): Promise<boolean | null> {
  try {
    const { demo, install } = await getInstance();
    return demo || (install === null ? null : false);
  } catch {
    return null;
  }
}

/** Signs a visitor in to the public demo. Null on every other install, and after they sign out. */
export async function demoSignIn(): Promise<User | null> {
  try {
    if (!(await isDemo()) || sessionStorage.getItem(SIGNED_OUT)) return null;
    const res = await apiFetchRaw('/auth/demo', { method: 'POST' });
    if (!res.ok) return null;
    // Signed out while this was on its way: end the session it just started.
    if (sessionStorage.getItem(SIGNED_OUT)) {
      await apiFetchRaw('/auth/logout', { method: 'POST' });
      return null;
    }
    return (await res.json()).user ?? null;
  } catch {
    return null;
  }
}
