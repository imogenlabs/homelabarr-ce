import { EventEmitter } from 'events';
import fs from 'fs';
import { EnvironmentManager } from './environment-manager.js';
import { DeploymentLogger } from './deployment-logger.js';
import { checkDeploy, maskSecrets } from './deploy-check.js';

/**
 * The configured CORS allowlist as an array (empty when unset/unreadable).
 * A bare `*` is intentionally NOT expanded here: this stream is credentialed,
 * and reflecting an arbitrary origin alongside Access-Control-Allow-Credentials
 * is a credential leak (CWE-942 / js/cors-misconfiguration-for-credentials).
 * Cross-origin clients must be listed explicitly in corsOrigin.
 */
export function getCorsAllowlist() {
  try {
    const allow = EnvironmentManager.getConfiguration().corsOrigin;
    return Array.isArray(allow) ? allow : [allow];
  } catch {
    return [];
  }
}

/**
 * Return the request's Origin only when it is in the configured CORS allowlist.
 * Used to reflect a validated origin on the credentialed SSE stream instead of a
 * wildcard `*`. Returns null for a same-origin request (no Origin header) or a
 * disallowed origin, in which case no ACAO header is sent.
 */
export function resolveAllowedOrigin(origin) {
  if (!origin) return null;
  return getCorsAllowlist().includes(origin) ? origin : null;
}

/**
 * Progress Stream Manager - Handles real-time deployment progress updates
 * Uses Server-Sent Events (SSE) for real-time streaming to frontend
 */
export class ProgressStreamManager extends EventEmitter {
  constructor() {
    super();
    this.clients = new Map(); // Map of clientId -> response object
    this.clientOwners = new Map(); // Map of clientId -> owning session id (HLCE-284)
    this.deploymentStreams = new Map(); // Map of deploymentId -> client list
    this.cleanupTimers = new Map(); // Map of deploymentId -> 30s cleanup timeout (HLCE-284)
    this.finishedEvents = new Map(); // Map of deploymentId -> terminal events, replayed to late subscribers
    
    DeploymentLogger.logNetworkActivity('Progress Stream Manager initialized', {
      level: 'info',
      component: 'ProgressStreamManager'
    });
  }

  /**
   * Add a new SSE client
   */
  addClient(clientId, res, req = null) {
    // Bind this client to the authenticated session that opened it (HLCE-284) so
    // subscribeToDeployment can verify ownership and a client can't subscribe a
    // stream it doesn't own. Falls back to null when no session info is present.
    const ownerSessionId = req?.user?.id ?? req?.sessionId ?? null;
    this.clients.set(clientId, res);
    this.clientOwners.set(clientId, ownerSessionId);

    // Set up SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    // Reflect a validated origin on this credentialed stream instead of a
    // wildcard (HLCE-284). The allowlist membership check sits inline at the
    // sink so the request Origin is only echoed after passing it; same-origin
    // requests carry no Origin header and need no ACAO.
    const reqOrigin = req?.headers?.origin;
    if (reqOrigin && getCorsAllowlist().includes(reqOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Cache-Control');

    // Send initial connection event with the server-assigned clientId
    this.sendToClient(clientId, 'connected', {
      clientId,
      message: 'Connected to deployment progress stream',
      timestamp: new Date().toISOString()
    });

    // Handle client disconnect
    res.on('close', () => {
      this.removeClient(clientId);
    });

    DeploymentLogger.logNetworkActivity('SSE client connected', {
      level: 'info',
      clientId,
      component: 'ProgressStreamManager'
    });
  }

  /**
   * Remove a client and clean up
   */
  removeClient(clientId) {
    const res = this.clients.get(clientId);
    if (res) {
      try {
        res.end();
      } catch (error) {
        // Client already disconnected
      }
    }
    
    this.clients.delete(clientId);
    this.clientOwners.delete(clientId);

    // Remove from deployment streams
    for (const [deploymentId, clients] of this.deploymentStreams.entries()) {
      const index = clients.indexOf(clientId);
      if (index > -1) {
        clients.splice(index, 1);
        if (clients.length === 0) {
          this.deploymentStreams.delete(deploymentId);
        }
      }
    }

    DeploymentLogger.logNetworkActivity('SSE client disconnected', {
      level: 'info',
      clientId,
      component: 'ProgressStreamManager'
    });
  }

  /**
   * Subscribe client to a deployment stream
   */
  subscribeToDeployment(clientId, deploymentId, requestingSessionId = undefined) {
    if (!this.clients.has(clientId)) {
      throw new Error(`Client ${clientId} not found`);
    }

    // Scope a subscription to the session that owns the client stream (HLCE-284).
    // Without this, any caller could subscribe an arbitrary clientId — including
    // another user's stream — to a deployment. When a requesting session is
    // supplied it MUST match the client's recorded owner.
    if (requestingSessionId !== undefined) {
      const ownerSessionId = this.clientOwners.get(clientId) ?? null;
      if (ownerSessionId !== requestingSessionId) {
        const err = new Error(`Client ${clientId} is not owned by the requesting session`);
        err.code = 'SUBSCRIBE_FORBIDDEN';
        throw err;
      }
    }

    if (!this.deploymentStreams.has(deploymentId)) {
      this.deploymentStreams.set(deploymentId, []);
    }

    const clients = this.deploymentStreams.get(deploymentId);
    if (!clients.includes(clientId)) {
      clients.push(clientId);
    }

    this.sendToClient(clientId, 'deployment-subscribed', {
      deploymentId,
      message: `Subscribed to deployment ${deploymentId}`,
      timestamp: new Date().toISOString()
    });

    // A deploy can fail before the browser subscribes (#641 failed in
    // milliseconds), and a missed ending leaves the UI on "Deploying..."
    // forever. Replay how it ended.
    for (const { event, payload } of this.finishedEvents.get(deploymentId) || []) {
      this.sendToClient(clientId, event, payload);
    }
  }

  /**
   * Send data to specific client
   */
  sendToClient(clientId, event, data) {
    const res = this.clients.get(clientId);
    if (!res) return false;

    try {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
      return true;
    } catch (error) {
      this.removeClient(clientId);
      return false;
    }
  }

  /**
   * Broadcast deployment progress to all subscribed clients
   */
  broadcastDeploymentProgress(deploymentId, event, data) {
    const payload = {
      deploymentId,
      timestamp: new Date().toISOString(),
      ...data
    };

    if (event === 'error' || event === 'deployment-complete') {
      const finished = this.finishedEvents.get(deploymentId) || [];
      finished.push({ event, payload });
      this.finishedEvents.set(deploymentId, finished);
    }

    const clients = this.deploymentStreams.get(deploymentId);
    if (!clients || clients.length === 0) return;

    // Iterate a snapshot: a failing sendToClient → removeClient splices the live
    // `clients` array, and splicing mid for-of shifts indices so the next client
    // would be skipped (HLCE-259). The copy keeps every subscriber reached.
    let successCount = 0;
    for (const clientId of [...clients]) {
      if (this.sendToClient(clientId, event, payload)) {
        successCount++;
      }
    }

    DeploymentLogger.logNetworkActivity('Deployment progress broadcasted', {
      level: 'info',
      deploymentId,
      event,
      clientsReached: successCount,
      totalClients: clients.length,
      component: 'ProgressStreamManager'
    });
  }

  /**
   * Stream deployment step update
   */
  streamDeploymentStep(deploymentId, step, status, message, details = {}) {
    this.broadcastDeploymentProgress(deploymentId, 'deployment-step', {
      step,
      status, // 'started', 'progress', 'completed', 'failed'
      message,
      details
    });
  }

  /**
   * Stream command output in real-time
   */
  streamCommandOutput(deploymentId, command, output, type = 'stdout') {
    this.broadcastDeploymentProgress(deploymentId, 'command-output', {
      command,
      output,
      type, // 'stdout', 'stderr'
      raw: true
    });
  }

  /**
   * Stream container status updates
   */
  streamContainerStatus(deploymentId, containerId, containerName, status, details = {}) {
    this.broadcastDeploymentProgress(deploymentId, 'container-status', {
      containerId,
      containerName,
      status, // 'creating', 'starting', 'running', 'stopped', 'error'
      details
    });
  }

  /**
   * Stream deployment completion
   */
  streamDeploymentComplete(deploymentId, success, summary) {
    this.broadcastDeploymentProgress(deploymentId, 'deployment-complete', {
      success,
      summary,
      completedAt: new Date().toISOString()
    });

    // Clean up deployment stream after a delay. Track the handle so it can be
    // cleared (e.g. in destroy) and never keeps the event loop alive (HLCE-284).
    const prior = this.cleanupTimers.get(deploymentId);
    if (prior) clearTimeout(prior);
    const timer = setTimeout(() => {
      this.deploymentStreams.delete(deploymentId);
      this.finishedEvents.delete(deploymentId);
      this.cleanupTimers.delete(deploymentId);
    }, 30000); // Keep for 30 seconds for any late clients
    if (typeof timer.unref === 'function') timer.unref();
    this.cleanupTimers.set(deploymentId, timer);
  }

  /**
   * Clear all pending cleanup timers (test teardown / shutdown).
   */
  destroy() {
    for (const timer of this.cleanupTimers.values()) {
      clearTimeout(timer);
    }
    this.cleanupTimers.clear();
    this.finishedEvents.clear();
  }

  /**
   * Stream error information
   */
  streamError(deploymentId, error, context = {}) {
    this.broadcastDeploymentProgress(deploymentId, 'error', {
      error: error.message,
      log: error.log || [],
      context,
      timestamp: new Date().toISOString()
    });
  }

  /**
   * Get active deployment count
   */
  getActiveDeploymentCount() {
    return this.deploymentStreams.size;
  }

  /**
   * Get connected client count
   */
  getConnectedClientCount() {
    return this.clients.size;
  }

  /**
   * Get deployment statistics
   */
  getStatistics() {
    return {
      connectedClients: this.getConnectedClientCount(),
      activeDeployments: this.getActiveDeploymentCount()
    };
  }
}

// Singleton instance
export const progressStream = new ProgressStreamManager();

/**
 * Enhanced CLI Bridge with Progress Streaming
 * Extends the base CLI Bridge to add real-time progress updates
 */
const KEEP_FINISHED = 100;
const KEEP_FINISHED_MS = 60 * 60 * 1000;

export class StreamingCLIBridge {
  constructor(cliBridge, progressStream, { check = checkDeploy } = {}) {
    this.cliBridge = cliBridge;
    this.progressStream = progressStream;
    this.check = check;
    this.activeDeployments = new Map();
  }

  /** Whether a deploy of this app is still going on, its check included. */
  isDeploying(appId) {
    return [...this.activeDeployments.values()].some(d => d.appId === appId && d.status === 'in-progress');
  }

  /**
   * Whether this person may see a deploy: its output can hold the app's
   * settings. Their own, or any for an admin. Everyone when sign-in is off.
   */
  maySee(deploymentId, user) {
    const deployment = this.activeDeployments.get(deploymentId);
    if (!deployment) return false;
    return deployment.ownerId === null || user?.role === 'admin' || deployment.ownerId === user?.id;
  }

  /** Forget finished deploys after an hour, and all but the newest hundred. */
  forgetOld() {
    const finished = [...this.activeDeployments].filter(([, d]) => d.status !== 'in-progress');
    const tooOld = Date.now() - KEEP_FINISHED_MS;
    finished.forEach(([id, d], i) => {
      if (i < finished.length - KEEP_FINISHED || Date.parse(d.completedAt || d.failedAt) < tooOld) this.activeDeployments.delete(id);
    });
  }

  /**
   * Deploy application with progress streaming
   */
  async deployApplicationWithProgress(appId, config, deploymentMode, deploymentId, ownerId = null) {
    // Normalize the caller-supplied deployment mode against a fixed allowlist so
    // that the infrastructure-setup and dispatch decisions below are driven by a
    // trusted, known value rather than raw request input (CodeQL
    // js/user-controlled-bypass). Anything unrecognized falls back to 'standard',
    // matching the existing switch default.
    const SUPPORTED_MODES = ['traefik', 'local', 'standard', 'authelia'];
    const requestedType = deploymentMode && deploymentMode.type;
    const modeType = SUPPORTED_MODES.includes(requestedType) ? requestedType : 'standard';
    deploymentMode = { ...deploymentMode, type: modeType };

    this.forgetOld();
    this.activeDeployments.set(deploymentId, {
      appId,
      ownerId,
      startedAt: new Date().toISOString(),
      status: 'in-progress'
    });

    try {
      // Step 1: Validate application
      this.progressStream.streamDeploymentStep(
        deploymentId, 
        'validate', 
        'started', 
        'Validating application configuration...'
      );

      // A catalogue app by name, or a template under apps/ through the strict join,
      // which REJECTS a bad/traversal component instead of stripping it (HLCE-284).
      const appPath = this.cliBridge.resolveAppPath(appId);

      if (!fs.existsSync(appPath)) {
        throw new Error(`Application ${appId} not found at ${appPath}`);
      }

      this.progressStream.streamDeploymentStep(
        deploymentId, 
        'validate', 
        'completed', 
        'Application configuration validated'
      );

      // Step 2: Prepare environment
      this.progressStream.streamDeploymentStep(
        deploymentId, 
        'environment', 
        'started', 
        'Preparing deployment environment...'
      );

      const deployEnv = await this.cliBridge.prepareEnvironmentConfig(config, deploymentMode);

      this.progressStream.streamDeploymentStep(
        deploymentId, 
        'environment', 
        'completed', 
        'Environment configuration prepared'
      );

      // Step 3: Setup infrastructure (if needed)
      if (deploymentMode.type === 'traefik' || deploymentMode.type === 'authelia') {
        this.progressStream.streamDeploymentStep(
          deploymentId, 
          'infrastructure', 
          'started', 
          'Checking that Traefik is running...'
        );

        await this.cliBridge.ensureTraefikRunning();
        const warning = deploymentMode.type === 'authelia' ? await this.cliBridge.autheliaWarning() : null;

        this.progressStream.streamDeploymentStep(
          deploymentId,
          'infrastructure',
          warning ? 'warning' : 'completed',
          warning || 'Traefik is running'
        );
      }

      // Step 4: Deploy application
      this.progressStream.streamDeploymentStep(
        deploymentId, 
        'deploy', 
        'started', 
        `Deploying ${appId} using ${deploymentMode.type} mode...`
      );

      // This deploy's own settings and output only (HLCE-380): the bridge is
      // shared by every deploy, so nothing per-deploy may live on it.
      const run = {
        onOutput: (data, type) => this.progressStream.streamCommandOutput(deploymentId, 'docker-compose', maskSecrets(data), type)
      };

      let deploymentResult;
      switch (deploymentMode.type) {
        case 'traefik':
          deploymentResult = await this.cliBridge.deployWithTraefik(appPath, config, deployEnv, run);
          break;
        case 'authelia':
          deploymentResult = await this.cliBridge.deployWithAuthelia(appPath, config, deployEnv, run);
          break;
        default:
          deploymentResult = await this.cliBridge.deployStandard(appPath, config, deployEnv, run);
          break;
      }

      this.progressStream.streamDeploymentStep(deploymentId, 'deploy', 'completed', 'Docker started the app');

      // Step 5: Compose is done once the containers start. See whether they stay up.
      const report = (status, message) => this.progressStream.streamDeploymentStep(deploymentId, 'verify', status, message);
      report('started', 'Checking that it runs...');
      let outcome;
      try {
        outcome = await this.check({
          dockerManager: this.cliBridge.dockerManager,
          ...this.cliBridge.deployedServices(appPath),
          since: Math.floor(Date.parse(this.activeDeployments.get(deploymentId).startedAt) / 1000),
          onProgress: message => report('progress', message)
        });
      } catch (error) {
        report('failed', 'It does not stay up');
        throw error;
      }
      report(outcome.state === 'healthy' || outcome.state === 'running' ? 'completed' : 'warning', outcome.message);

      // Complete deployment
      this.progressStream.streamDeploymentComplete(deploymentId, true, {
        appId,
        deploymentMode: deploymentMode.type,
        completedAt: new Date().toISOString(),
        check: outcome
      });

      this.activeDeployments.set(deploymentId, {
        ...this.activeDeployments.get(deploymentId),
        status: 'completed',
        check: outcome,
        completedAt: new Date().toISOString()
      });

      return deploymentResult;

    } catch (error) {
      // Compose quotes settings in its errors, and this message is shown, kept and logged.
      error.message = maskSecrets(error.message);
      this.progressStream.streamError(deploymentId, error, {
        appId,
        deploymentMode: deploymentMode.type,
        step: 'deployment'
      });

      this.progressStream.streamDeploymentComplete(deploymentId, false, {
        appId,
        error: error.message,
        failedAt: new Date().toISOString()
      });

      this.activeDeployments.set(deploymentId, {
        ...this.activeDeployments.get(deploymentId),
        status: 'failed',
        error: error.message,
        failedAt: new Date().toISOString()
      });

      throw error;
    }
  }

  /**
   * Get deployment status
   */
  getDeploymentStatus(deploymentId) {
    this.forgetOld();
    return this.activeDeployments.get(deploymentId) || null;
  }

  /**
   * The deploys this person may see
   */
  getActiveDeployments(user) {
    this.forgetOld();
    return Array.from(this.activeDeployments.entries()).filter(([id]) => this.maySee(id, user)).map(([id, deployment]) => ({
      id,
      ...deployment
    }));
  }
}