import { Router } from 'express';
import { demoGuard } from '../demo-mode.js';
import { allowAnalytics } from '../install-id.js';

// Settings that hold for the whole install. Reading this one needs no route of its own:
// /health says it, before sign-in, by leaving out the install id.
export default function settingsRoutes({ requireAuth, requireRole, audit, logActivity, getRequestMeta }) {
  const router = Router();

  router.put('/settings/analytics', requireAuth, requireRole('admin'), demoGuard, (req, res) => {
    const { enabled } = req.body ?? {};
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
    // Audit first: if that fails, nothing has changed and the answer is an error.
    audit({ actor: req.user.username, ip: req.ip, event: 'settings.analytics', result: 'ok', meta: { enabled } });
    allowAnalytics(enabled);
    logActivity({ userId: req.user.id, username: req.user.username, action: enabled ? 'usage_data_on' : 'usage_data_off', ...getRequestMeta(req) });
    res.json({ enabled });
  });

  return router;
}
