import { Router } from 'express';
import fs from 'fs';
import path from 'path';

export default function applicationRoutes({ sendError, cliBridge, authEnabled, requireAuth, optionalAuth }) {
  const router = Router();

  router.get('/applications', async (req, res) => {
    try {
      if (cliBridge) {
        const applications = await cliBridge.getAvailableApplications();
        res.json({
          success: true,
          source: 'cli',
          applications,
          totalApps: Object.values(applications).flat().length,
          categories: Object.keys(applications),
          // The category tabs, from the catalogue's groups and subcategories.
          groups: cliBridge.getCatalogGroups ? cliBridge.getCatalogGroups(applications) : [],
          catalog: { release: cliBridge.catalog?.release || null, commit: cliBridge.catalog?.commit || null }
        });
      } else {
        const templateDir = path.join(process.cwd(), 'server', 'templates');
        const templateFiles = fs.readdirSync(templateDir)
          .filter(file => file.endsWith('.yml'))
          .map(file => file.replace('.yml', ''));

        const templateApps = templateFiles.map(name => ({
          id: name,
          name,
          displayName: name.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' '),
          description: `Docker application: ${name}`,
          image: `${name}:latest`,
          category: 'template',
          ports: { "80": "8080" },
          environment: {},
          requiresTraefik: false,
          requiresAuthelia: false
        }));

        res.json({
          success: true,
          source: 'templates',
          applications: { 'templates': templateApps },
          totalApps: templateFiles.length,
          categories: ['templates'],
          message: 'Using template mode - CLI integration unavailable'
        });
      }
    } catch (error) {
      sendError(res, 500, 'Failed to load applications', error);
    }
  });

  // A catalogue app's icon, read from the catalogue built into the image. Public like the
  // list it belongs to; the id is looked up, never joined into a path.
  router.get('/applications/:appId/icon', (req, res) => {
    const file = cliBridge?.getAppIcon ? cliBridge.getAppIcon(req.params.appId) : null;
    if (!file) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=86400');
    // Some icons are SVG. Shown in an <img> they cannot run script; opened on their own,
    // this policy keeps them inert too.
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(file, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  });

  router.post('/applications/:appId/stop', authEnabled ? requireAuth : optionalAuth, async (req, res) => {
    try {
      const { appId } = req.params;
      if (cliBridge) {
        const result = await cliBridge.stopApplication(appId);
        res.json({ success: true, message: `Application ${appId} stopped successfully`, result, source: 'cli' });
      } else {
        res.status(503).json({ error: 'CLI Bridge not available', details: 'Cannot manage applications without CLI integration' });
      }
    } catch (error) {
      sendError(res, 500, 'Failed to stop application', error);
    }
  });

  router.delete('/applications/:appId', authEnabled ? requireAuth : optionalAuth, async (req, res) => {
    try {
      const { appId } = req.params;
      const { removeVolumes } = req.query;
      if (cliBridge) {
        const result = await cliBridge.removeApplication(appId, removeVolumes === 'true');
        res.json({ success: true, message: `Application ${appId} removed successfully`, result, source: 'cli' });
      } else {
        res.status(503).json({ error: 'CLI Bridge not available', details: 'Cannot manage applications without CLI integration' });
      }
    } catch (error) {
      sendError(res, 500, 'Failed to remove application', error);
    }
  });

  router.get('/applications/:appId/logs', authEnabled ? requireAuth : optionalAuth, async (req, res) => {
    try {
      const { appId } = req.params;
      const { lines = 100 } = req.query;
      if (cliBridge) {
        const result = await cliBridge.getApplicationLogs(appId, parseInt(lines));
        res.json({ success: true, logs: result.stdout || result, source: 'cli', appId });
      } else {
        res.status(503).json({ error: 'CLI Bridge not available', details: 'Cannot retrieve logs without CLI integration' });
      }
    } catch (error) {
      sendError(res, 500, 'Failed to get application logs', error);
    }
  });

  return router;
}
