import type { AppTemplate, CLIApplication, ConfigField } from '../types';

const SECRET_NAME = /PASSWORD|PASS$|_PW$|TOKEN|SECRET|KEY$/;

// What to type for names that do not explain themselves.
const HINTS: Record<string, string> = {
  NS1: 'First DNS server the app asks, for example 1.1.1.1',
  NS2: 'Second DNS server, for example 1.0.0.1',
  PIHOLEDNSSEC: 'true or false',
};

// Build the deploy dialog's fields from CLI app data.
export function buildConfigFields(app: AppTemplate): ConfigField[] {
  const cliApp = (app as AppTemplate & { _cliApp?: CLIApplication })._cliApp;
  const fields: ConfigField[] = [
    {
      name: 'containerName',
      label: 'Container Name',
      type: 'text',
      required: false,
      placeholder: cliApp?.name || 'auto',
      defaultValue: '',
    },
    {
      name: 'domain',
      label: 'Domain',
      type: 'text',
      required: false,
      placeholder: 'yourdomain.com — no https:// needed',
      defaultValue: '',
      // An app that uses the domain in its own settings needs it in every mode,
      // not only behind Traefik (HLCE-378).
      trafikOnly: !cliApp?.usesDomain,
      helpText: cliApp?.usesDomain
        ? 'Just the domain (e.g. example.com). This app uses it in its own settings.'
        : 'Just the domain (e.g. example.com). Apps will be accessible at appname.yourdomain.com',
    },
  ];

  if (cliApp?.usesDnsPort) {
    fields.push({
      name: 'dnsAddress',
      label: "This server's IP address",
      type: 'text',
      required: true,
      placeholder: '192.168.1.10',
      defaultValue: '',
      helpText: 'The app answers DNS on this address. Use 0.0.0.0 for every address, if nothing else on this server uses port 53.',
    });
  }

  // The app's own settings, named exactly as its template uses them, because
  // those are the only names the backend passes to the app (HLCE-373). The
  // dialog used to list the container's environment lines instead, sent them
  // lowercase, and the backend dropped every one. Required settings sit with
  // the basic fields, so the dialog will not deploy while one is empty.
  for (const { name, required } of cliApp?.variables ?? []) {
    fields.push({
      name,
      label: name.replace(/_/g, ' '),
      type: SECRET_NAME.test(name) ? 'password' : 'text',
      required,
      defaultValue: '',
      advanced: !required,
      helpText: HINTS[name],
    });
  }

  if (cliApp?.ports) {
    Object.entries(cliApp.ports).forEach(([key, value]) => {
      fields.push({
        name: `port_${key}`,
        label: `Port: ${key}`,
        type: 'text',
        required: false,
        defaultValue: String(value),
        advanced: true,
        standardOnly: cliApp.proxyPortOnly,
      });
    });
  }

  return fields;
}
