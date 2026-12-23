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

/** True only when the server says it is the public demo. */
export async function isDemo(): Promise<boolean> {
  try { return (await getInstance()).demo; } catch { return false; }
}

/** Signs a visitor in to the public demo. Null on every other install, and after they sign out. */
export async function demoSignIn(): Promise<User | null> {
  try {
    if (!(await isDemo()) || sessionStorage.getItem(SIGNED_OUT)) return null;
    const res = await apiFetchRaw('/auth/demo', { method: 'POST' });
    return res.ok ? (await res.json()).user ?? null : null;
  } catch {
    return null;
  }
}
