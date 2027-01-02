import { useEffect, useState } from 'react';
import { getInstance, setAnalytics } from '../lib/api';
import { analyticsAvailable, resumeAnalytics, stopAnalytics } from '../lib/analytics';
import { Button } from './ui/button';

const PRIVACY_URL = 'https://github.com/imogenlabs/homelabarr-ce/blob/main/PRIVACY.md';

export function UsageDataSettings() {
  const available = analyticsAvailable();
  const [on, setOn] = useState<boolean | null>(null);
  const [demo, setDemo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [unread, setUnread] = useState(false);

  const read = () => getInstance().then(instance => {
    setUnread(!!instance.unknown);
    setOn(instance.unknown ? null : instance.install !== null);
    setDemo(instance.demo);
  });
  useEffect(() => { void read(); }, []);

  const change = async () => {
    setSaving(true);
    setProblem('');
    try {
      await setAnalytics(!on);
      if (on) stopAnalytics();
      else await resumeAnalytics(getInstance);
      setOn(!on);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The setting was not saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 text-sm">
      <div>
        <h3 className="text-lg font-medium text-foreground">
          {!available || on === false ? 'Usage data is off' : on ? 'Usage data is on' : 'Usage data'}
        </h3>
        <p className="mt-1 text-muted-foreground">
          HomelabARR can tell us which version you run and which parts of the dashboard get used. It never sends names,
          addresses, passwords or settings. <a className="underline underline-offset-4" href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">See exactly what is sent</a>.
        </p>
      </div>
      {available && unread && (
        <div className="space-y-2">
          <p role="alert" className="text-red-700 dark:text-red-300">The server did not answer, so the setting is not known.</p>
          <Button variant="outline" onClick={() => void read()}>Try again</Button>
        </div>
      )}
      {!available
        ? <p className="text-muted-foreground">It was turned off for this server with <code>ANALYTICS=off</code>, so nothing is sent.</p>
        : demo
          ? <p className="text-muted-foreground">This is the public demo, so it cannot be changed here.</p>
          : on !== null && (
            <Button onClick={change} disabled={saving}>{on ? 'Turn off' : 'Turn on'}</Button>
          )}
      {problem && <p role="alert" className="text-red-700 dark:text-red-300">{problem}</p>}
    </div>
  );
}
