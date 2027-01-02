import { Router } from 'express';
import { isDemoMode } from '../demo-mode.js';
import { getInstallId, analyticsAllowed } from '../install-id.js';
import { getDeployReadiness } from '../deploy-readiness.js';
import { findRetiredDefaults } from '../retired-defaults.js';
import fs from 'fs';
import os from 'os';
import path from 'path';

export default function healthRoutes({ requireAuth, requireRole, sendError, dockerManager, envConfig, networkConfig, EnvironmentManager, NetworkManager, DeploymentLogger, logger, isDevelopment, getProcessCounters }) {
  const router = Router();

  router.get('/health', (_req, res) => {
    const counters = getProcessCounters ? getProcessCounters() : {};
    return res.json({
      ok: true,
      ts: Math.floor(Date.now() / 1000),
      state: 'ready',
      // Whether this instance is the public demo. The frontend used to infer
      // this from window.location.hostname, which silently stopped being true
      // when the demo moved hosts (HLCE-315). The server is the only thing that
      // actually knows, so it says so, on the one endpoint that needs no auth.
      demo: isDemoMode(),
      // Random per-install id for usage analytics (see install-id.js). Null when an
      // admin turned usage data off: without an id the dashboard sends nothing.
      install: analyticsAllowed() ? getInstallId() : null,
      process: {
        uptime_seconds: Math.floor(process.uptime()),
        ...counters,
      },
    });
  });

  // Whether this host lets the backend run docker-compose. Signed-in users see
  // a banner when it does not, before a deploy fails (HLCE-372).
  router.get('/health/deploy', requireAuth, async (_req, res) => {
    const { ok, message } = await getDeployReadiness();
    res.json(ok ? { ok } : { ok, message });
  });

  // Deployed apps still running with a password earlier releases set by
  // default (HLCE-387). Names only: the values never leave the server.
  router.get('/health/known-passwords', requireAuth, async (_req, res) => {
    const containers = await dockerManager.executeWithRetry(
      async (docker) => {
        const list = await docker.listContainers({ all: true });
        return Promise.all(list.map(async (c) => {
          // A container removed since the list just has nothing to report.
          const info = await docker.getContainer(c.Id).inspect().catch(() => null);
          return { name: (c.Names?.[0] || c.Id).replace(/^\//, ''), env: info?.Config?.Env || [] };
        }));
      },
      'Check for retired default passwords',
      { allowDegraded: true, fallbackValue: [] }
    ).catch((error) => {
      logger.warn('Could not check for retired default passwords:', error.message);
      return [];
    });
    res.json({ apps: findRetiredDefaults(containers) });
  });

  router.get('/health/detail', requireAuth, requireRole('admin'), async (req, res) => {
    const connectionState = dockerManager.getConnectionState();
    const serviceStatus = dockerManager.getServiceStatus();

    try {
      let dockerStatus;
      let dockerDetails = {};
      let dockerInfo = null;

      if (connectionState.isConnected) {
        try {
          await dockerManager.executeWithRetry(
            async (docker) => await docker.listContainers({ limit: 1 }),
            'Health check'
          );
          try {
            dockerInfo = await dockerManager.executeWithRetry(
              async (docker) => await docker.version(),
              'Docker version check',
              { allowDegraded: true, fallbackValue: null }
            );
          } catch (versionError) {
            logger.debug('Could not retrieve Docker version info:', versionError.message);
          }
          dockerStatus = 'connected';
        } catch (testError) {
          dockerStatus = 'error';
          dockerDetails.testError = {
            message: testError.message,
            code: testError.code,
            type: dockerManager.classifyError(testError).type
          };
        }
      } else {
        dockerStatus = serviceStatus.status === 'degraded' ? 'degraded' : 'disconnected';
        dockerDetails = {
          lastError: connectionState.lastError ? {
            type: connectionState.lastError.type,
            code: connectionState.lastError.code,
            message: connectionState.lastError.message,
            userMessage: connectionState.lastError.userMessage,
            severity: connectionState.lastError.severity,
            recoverable: connectionState.lastError.recoverable,
            occurredAt: connectionState.lastError.occurredAt || new Date().toISOString()
          } : null,
          retryCount: connectionState.retryCount,
          maxRetries: connectionState.config.retryAttempts,
          nextRetryAt: connectionState.nextRetryAt,
          isRetrying: connectionState.isRetrying,
          lastSuccessfulConnection: connectionState.lastSuccessfulConnection,
          connectionAttempts: connectionState.retryCount + 1,
          circuitBreaker: connectionState.circuitBreaker
        };
      }

      const envValidation = EnvironmentManager.validateConfiguration();
      const networkValidation = NetworkManager.validateNetworkConfiguration();
      const corsOptions = EnvironmentManager.getCorsOptions();

      let overallStatus = 'OK';
      let httpStatus = 200;
      if (!envValidation.isValid || !networkValidation.isValid) {
        overallStatus = 'ERROR';
        httpStatus = 503;
      } else if (dockerStatus !== 'connected') {
        overallStatus = 'DEGRADED';
      }

      const healthResponse = {
        status: overallStatus,
        timestamp: new Date().toISOString(),
        version: process.env.npm_package_version || '1.0.0',
        uptime: process.uptime(),
        platform: {
          detected: envConfig.platform,
          process: process.platform,
          architecture: process.arch,
          nodeVersion: process.version,
          isContainerized: EnvironmentManager.isContainerized(),
          memory: {
            total: Math.round(os.totalmem() / 1024 / 1024 / 1024) + 'GB',
            free: Math.round(os.freemem() / 1024 / 1024 / 1024) + 'GB',
            usage: Math.round(process.memoryUsage().heapUsed / 1024 / 1024) + 'MB'
          }
        },
        environment: {
          mode: envConfig.environment,
          nodeEnv: envConfig.nodeEnv,
          validation: { isValid: envValidation.isValid, errors: envValidation.errors, warnings: envValidation.warnings }
        },
        cors: {
          mode: envConfig.environment === 'development' ? 'development' : 'production',
          origin: corsOptions.origin === '*' ? 'wildcard' :
                  Array.isArray(corsOptions.origin) ? corsOptions.origin :
                  typeof corsOptions.origin === 'function' ? 'function-based' : corsOptions.origin,
          credentials: corsOptions.credentials
        },
        network: {
          bindAddress: networkConfig.bindAddress,
          port: networkConfig.port,
          dockerSocket: networkConfig.dockerSocket,
          validation: { isValid: networkValidation.isValid, errors: networkValidation.errors, warnings: networkValidation.warnings }
        },
        docker: {
          status: dockerStatus,
          socketPath: connectionState.config?.socketPath || 'unknown',
          serviceMessage: serviceStatus.message,
          ...dockerDetails
        }
      };

      if (dockerInfo) {
        healthResponse.docker.version = {
          version: dockerInfo.Version,
          apiVersion: dockerInfo.ApiVersion,
          platform: dockerInfo.Os,
          arch: dockerInfo.Arch
        };
      }

      if (connectionState.isRetrying || connectionState.retryCount > 0) {
        healthResponse.docker.retry = {
          isRetrying: connectionState.isRetrying,
          retryCount: connectionState.retryCount,
          maxRetries: connectionState.config.retryAttempts,
          nextRetryAt: connectionState.nextRetryAt
        };
      }

      if (connectionState.lastError && !connectionState.lastError.recoverable) {
        healthResponse.docker.resolution = dockerManager.getResolutionSuggestion(connectionState.lastError.type);
      }

      res.status(httpStatus).json(healthResponse);
    } catch (error) {
      // A failure of the health handler itself must surface as 500 — returning
      // 200 here made monitoring read a broken endpoint as healthy (HLCE-265).
      sendError(res, 500, 'Health check error', error);
    }
  });

  router.get('/health/secrets', requireAuth, requireRole('admin'), (req, res) => {
    const SECRET_ROOT = process.env.SECRET_ROOT || '/run/secrets';
    const thresholds = {
      jwt_key_current: 90,
      sqlcipher_key: 180,
      alert_webhook_secret: 365,
    };

    const results = { stale: [], missing: [], ok: [] };

    for (const [name, maxDays] of Object.entries(thresholds)) {
      const filePath = path.join(SECRET_ROOT, name);
      try {
        const stat = fs.statSync(filePath);
        const ageDays = Math.floor((Date.now() - stat.mtimeMs) / 86400000);
        const entry = { name, age_days: ageDays, max_days: maxDays };
        if (ageDays > maxDays) {
          results.stale.push(entry);
        } else {
          results.ok.push(entry);
        }
      } catch {
        results.missing.push({ name, max_days: maxDays });
      }
    }

    const status = results.stale.length > 0 || results.missing.length > 0 ? 503 : 200;
    res.status(status).json(results);
  });

  return router;
}
