import { Router } from 'express';
import { randomUUID } from 'crypto';
import { isIPv4 } from 'net';
import { maskSecrets } from '../deploy-check.js';

// A host name: dot-separated labels of letters, digits and inner hyphens.
export function isValidDomain(value) {
  return typeof value === 'string' && value.length <= 253 &&
    /^(?!-)[A-Za-z0-9-]{1,63}(?<!-)(\.(?!-)[A-Za-z0-9-]{1,63}(?<!-))*$/.test(value);
}

export default function deployRoutes({
  dockerManager,
  cliBridge,
  streamingCLIBridge,
  getRequestMeta,
  logActivity,
  logger,
  authEnabled,
  requireAuth,
  optionalAuth,
}) {
  const router = Router();

  // POST /deploy — the frontend calls apiFetch('/deploy'), and every other
  // router here registers full resource paths (mounted at root). This route was
  // mistakenly registered at '/', so /api/deploy 404'd and deploy-from-UI was
  // unreachable in production (HLCE-226 — surfaced by the deploy E2E journey).
  router.post('/deploy', authEnabled ? requireAuth : optionalAuth, async (req, res) => {
    try {
      const { appId, config, mode } = req.body;
      logger.info(`🚀 Starting deployment of ${appId} using ${cliBridge ? 'CLI Bridge' : 'Template Mode'}...`);

      // Validate input
      if (!appId) {
        return res.status(400).json({
          error: 'App ID is required',
          details: 'Please provide a valid application identifier'
        });
      }

      if (!config || typeof config !== 'object') {
        return res.status(400).json({
          error: 'Configuration object is required',
          details: 'Please provide a valid configuration object with deployment parameters'
        });
      }

      // Refuse a port from the dialog that is not a port number, naming the field.
      if (cliBridge?.findInvalidPorts) {
        const invalid = await cliBridge.findInvalidPorts(appId, config, mode);
        if (invalid.length > 0) {
          const names = invalid.map(field => `Port ${field.slice('port_'.length)}`);
          return res.status(400).json({
            error: 'Invalid port',
            details: `${names.join(', ')}: use a whole number from 1 to 65535.`,
            invalid
          });
        }
      }

      if (config.dnsAddress && !isIPv4(config.dnsAddress)) {
        return res.status(400).json({
          error: 'Invalid server address',
          details: "This server's IP address: use an address such as 192.168.1.10."
        });
      }

      if (cliBridge?.findUnsafeSettings) {
        const invalid = await cliBridge.findUnsafeSettings(appId, config);
        if (invalid.length > 0) {
          return res.status(400).json({
            error: 'Invalid setting',
            details: `${invalid.join(', ')}: use no spaces, quotes or backslashes.`,
            invalid
          });
        }
      }

      // Refuse a deploy that would leave one of the app's own settings empty.
      // Compose would start it with a blank value and it usually crash-loops
      // (#642). Checked here, before any deploy path answers "started".
      if (cliBridge?.findUnresolvedVariables) {
        const missing = await cliBridge.findUnresolvedVariables(appId, config, mode || { type: 'standard' });
        if (missing.length > 0) {
          return res.status(400).json({
            error: 'Missing settings',
            details: `Fill in ${missing.join(', ')} before deploying.`,
            missing
          });
        }
      }

      // The domain lands in app settings and Traefik rules, so only a plain
      // host name is accepted: no scheme, path, spaces or backticks (HLCE-378).
      if (config.domain !== undefined && config.domain !== '' && !isValidDomain(config.domain)) {
        return res.status(400).json({
          error: 'Invalid domain',
          details: 'Domain: use a name like example.com, without https:// or a path.'
        });
      }

      if (streamingCLIBridge?.isDeploying?.(appId)) {
        return res.status(409).json({
          error: 'Already deploying',
          details: `${appId} is still being deployed. Wait until that is done, then try again.`
        });
      }

      // The activity log says what happened, once it has: started, then deployed
      // or failed. Never the app's output, which can hold its settings.
      const record = (action, details) => logActivity({
        userId: req.user?.id || 'anonymous',
        username: req.user?.username || 'Anonymous',
        action,
        targetType: 'application',
        targetId: appId,
        targetName: appId,
        details: { mode, ...details },
        ...getRequestMeta(req)
      });

      // Use Streaming CLI Bridge if available (preferred method)
      if (streamingCLIBridge) {
        try {
          const deploymentId = randomUUID();

          // Start deployment with streaming
          const deploymentPromise = streamingCLIBridge.deployApplicationWithProgress(
            appId,
            config,
            mode || { type: 'standard', useAuthentik: false },
            deploymentId,
            req.user?.id ?? null
          );

          // Return immediately with deployment ID for streaming
          res.json({
            success: true,
            message: `${appId} deployment started with real-time progress tracking`,
            deploymentId,
            source: 'cli-streaming',
            appId,
            mode: mode || { type: 'standard' },
            streamEndpoint: `/stream/progress`,
            statusEndpoint: `/deployments/${deploymentId}/status`
          });

          record('application_deploy_started', { deploymentId });

          // Continue deployment in background
          deploymentPromise.then(
            () => record('application_deployed', { deploymentId, check: streamingCLIBridge.getDeploymentStatus?.(deploymentId)?.check?.state }),
            (error) => {
              logger.error(`Deployment ${deploymentId} of ${appId} failed:`, error.message);
              record('application_deploy_failed', { deploymentId, reason: maskSecrets(error.message).slice(0, 200) });
            }
          );

          return;
        } catch (cliError) {
          logger.error('Streaming CLI deployment failed:', cliError.message);
          logger.warn('Falling back to standard CLI mode');
        }
      }

      // Fallback to standard CLI Bridge for other apps
      if (cliBridge) {
        try {
          const deploymentResult = await cliBridge.deployApplication(appId, config, mode || { type: 'standard', useAuthentik: false });
          record('application_deployed', {});

          return res.json({
            success: true,
            message: `${appId} deployed successfully using HomelabARR CLI`,
            deployment: deploymentResult,
            source: 'cli',
            appId,
            mode: mode || { type: 'standard' }
          });
        } catch (cliError) {
          logger.error('CLI deployment failed:', cliError.message);
          // Fall back to template mode if CLI fails
          logger.warn('Falling back to template mode for deployment');
        }
      }

      // No deployment path matched (no streaming/CLI bridge, or the CLI bridge
      // failed and fell through): the app isn't deployable here.
      logger.info('No CLI deployment path available for', appId);
      return res.status(501).json({
        success: false,
        error: 'App not supported in CLI mode',
        details: `${appId} deployment is not available in CLI mode.`
      });

      // NOTE: every reachable path above returns (streaming bridge, CLI
      // bridge, or this 501). The former template-mode dockerode
      // deploy tail and duplicate blocks here were unreachable
      // dead code and were removed (HLCE-229).
      /* v8 ignore start */
    } catch (error) {
      // Defensive last-resort handler, UNREACHABLE via HTTP. express.json's
      // strict mode rejects a non-object/array body with a 400 in body-parser
      // before this handler runs, so the destructure above can't throw, and
      // every other throwing path (streaming bridge, CLI bridge) is wrapped in its own inner try/catch. The old per-cause status
      // branches here (503/409/404/400) mapped error shapes no reachable throw
      // delivers — dead code that survived mutation (HLCE-277). Retained as a
      // plain 500 so a future refactor that introduces an un-try'd throw fails
      // safe instead of leaking an Express-4 unhandled rejection. The
      // unreachable boundary is pinned by a body-parser 400 test (HLCE-288).
      logger.error('❌ Deploy failed unexpectedly:', error?.message);
      const errorResponse = dockerManager.createErrorResponse('Deploy container', error);
      errorResponse.step = error?.step || 'deployment';
      res.status(500).json(errorResponse);
    }
    /* v8 ignore stop */
  });

  return router;
}
