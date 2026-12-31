import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Check, Copy, Download, Loader2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { isDemo } from '../lib/demo';
import { useNotifications } from '../contexts/NotificationContext';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

type View =
  | { step: 'loading' }
  | { step: 'failed' }
  | { step: 'demo' }
  | { step: 'off' }
  | { step: 'scan'; qr: string; key: string }
  | { step: 'codes'; codes: string[] }
  | { step: 'on'; codesLeft: number };

interface TwoFactorSettingsProps {
  /** True from confirming the code until the backup codes are saved: they are shown once, so nothing may close them by accident. */
  onCodesShowing: (showing: boolean) => void;
}

async function send(path: string, body?: object) {
  const res = await apiFetch(path, {
    method: 'POST',
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.details || data.error || 'Please try again.');
  return data;
}

export function TwoFactorSettings({ onCodesShowing }: TwoFactorSettingsProps) {
  const [view, setView] = useState<View>({ step: 'loading' });
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { success, error } = useNotifications();

  const load = useCallback(async () => {
    if (await isDemo()) return setView({ step: 'demo' });
    try {
      const res = await apiFetch('/auth/mfa');
      if (!res.ok) throw new Error();
      const { enabled, backup_codes_left } = await res.json();
      setView(enabled ? { step: 'on', codesLeft: backup_codes_left } : { step: 'off' });
    } catch {
      setView({ step: 'failed' });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch on mount; setState resolves after await, not during render
    load();
  }, [load]);

  const reload = () => {
    setView({ step: 'loading' });
    load();
  };

  const showing = confirming || view.step === 'codes';
  useEffect(() => {
    onCodesShowing(showing);
    return () => onCodesShowing(false);
  }, [showing, onCodesShowing]);

  const run = async (title: string, work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      error(title, err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const start = () => run('Could not start', async () => {
    const { qr, uri } = await send('/auth/mfa/setup');
    setCode('');
    setView({ step: 'scan', qr, key: new URL(uri).searchParams.get('secret') ?? '' });
  });

  const confirm = () => run('Could not turn on two-factor', async () => {
    // The answer holds the only copy of the codes, so the window is locked before asking for it.
    flushSync(() => setConfirming(true));
    try {
      const { backup_codes } = await send('/auth/mfa/verify', { code });
      setSaved(false);
      setCopied(false);
      setView({ step: 'codes', codes: backup_codes });
    } finally {
      setConfirming(false);
    }
  });

  const turnOff = () => run('Could not turn off two-factor', async () => {
    await send('/auth/mfa/disable', { password });
    setPassword('');
    setView({ step: 'off' });
    success('Two-factor is off', 'You now sign in with only your password.');
  });

  const spinner = busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />;

  if (view.step === 'loading') {
    return <p className="text-sm text-muted-foreground" role="status">Loading…</p>;
  }

  if (view.step === 'failed') {
    return (
      <div className="space-y-4">
        <p className="text-sm">Could not read your two-factor settings.</p>
        <Button variant="outline" onClick={reload}>Try again</Button>
      </div>
    );
  }

  if (view.step === 'demo') {
    return <p className="text-sm">Two-factor sign-in cannot be changed on the demo. On your own server, you turn it on here.</p>;
  }

  if (view.step === 'off') {
    return (
      <div className="space-y-4">
        <h3 className="text-lg font-medium">Two-factor sign-in is off</h3>
        <p className="text-sm text-muted-foreground">
          Turn it on and signing in also takes a 6-digit code from an app on your phone, such as 2FAS, Aegis or Google
          Authenticator. A stolen password is then not enough to get in.
        </p>
        <Button onClick={start} disabled={busy}>{spinner}Turn on</Button>
      </div>
    );
  }

  if (view.step === 'scan') {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); confirm(); }}>
        <h3 className="text-lg font-medium">Scan this with your authenticator app</h3>
        <div className="flex flex-col sm:flex-row gap-6">
          <img src={view.qr} alt="QR code for your authenticator app" className="w-44 h-44 rounded-md bg-white p-1 shrink-0" />
          <div className="space-y-4 min-w-0">
            <p className="text-sm text-muted-foreground">
              Cannot scan it? Type this key into the app:
              <code className="block mt-1 break-all text-foreground">{view.key}</code>
            </p>
            <div className="space-y-2">
              <Label className="block" htmlFor="two-factor-code">6-digit code from the app</Label>
              <Input
                id="two-factor-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                className="w-32"
              />
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || code.length !== 6}>{spinner}Turn on</Button>
          <Button type="button" variant="outline" onClick={reload} disabled={busy}>Cancel</Button>
        </div>
      </form>
    );
  }

  if (view.step === 'codes') {
    const text = view.codes.join('\n');
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      } catch {
        // Browsers only allow copying on https pages.
        error('Could not copy', 'Your browser does not allow it on this page. Download the codes instead.');
      }
    };
    return (
      <div className="space-y-4">
        <h3 className="text-lg font-medium">Two-factor is on. Save your backup codes</h3>
        <p className="text-sm text-muted-foreground">
          If you lose your phone, each of these signs you in once. Keep them somewhere safe. They are not shown again.
        </p>
        <ul aria-label="Backup codes" className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm rounded-md border border-border p-4 max-w-sm">
          {view.codes.map((c) => <li key={c}>{c}</li>)}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={copy}>
            {copied ? <Check className="w-4 h-4 mr-2" /> : <Copy className="w-4 h-4 mr-2" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button variant="outline" asChild>
            <a href={`data:text/plain;charset=utf-8,${encodeURIComponent(`HomelabARR backup codes\n\n${text}\n`)}`} download="homelabarr-backup-codes.txt">
              <Download className="w-4 h-4 mr-2" />
              Download
            </a>
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          I have saved these codes
        </label>
        <Button onClick={() => setView({ step: 'on', codesLeft: view.codes.length })} disabled={!saved}>Done</Button>
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); turnOff(); }}>
      <h3 className="text-lg font-medium">Two-factor sign-in is on</h3>
      <p className="text-sm text-muted-foreground">
        {view.codesLeft === 1 ? '1 backup code' : `${view.codesLeft} backup codes`} left. To get new ones, turn
        two-factor off and on again.
      </p>
      <div className="space-y-2">
        <Label className="block" htmlFor="two-factor-password">Your password, to turn it off</Label>
        <Input
          id="two-factor-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          className="max-w-xs"
        />
      </div>
      <Button type="submit" variant="outline" disabled={busy || !password}>{spinner}Turn off</Button>
    </form>
  );
}
