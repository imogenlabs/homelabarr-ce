import React, { useState, useEffect, useCallback } from 'react';
import { AppTemplate, AppCategory, CatalogGroup, CLIApplication, ContainerStats, DeployedApp, DeploymentMode } from './types';
import { getDisplayCategoryId, getAppIcon, getGroupIcon } from './data/app-metadata';
import { AppCard } from './components/AppCard';
import { Search, ArrowUpDown } from 'lucide-react';
import { DeployedAppCard } from './components/DeployedAppCard';
import { DeployModal } from './components/DeployModal';
import { DeploymentProgressModal } from './components/DeploymentProgressModal';
import { LogViewer } from './components/LogViewer';
import { ThemeToggle } from './components/ThemeToggle';
import { HelpModal } from './components/HelpModal';
import { PortManager } from './components/PortManager';
import { EnhancedMountManager } from './components/EnhancedMountManager';
import { EnhancedMountOnboarding } from './components/EnhancedMountOnboarding';
import { useNotifications } from './contexts/NotificationContext';
import { useLoading } from './hooks/useLoading';
import { useAuth } from './contexts/AuthContext';
import { LoginModal } from './components/LoginModal';
import { LoginScreen } from './components/LoginScreen';
import { ApiKeysModal } from './components/ApiKeysModal';
import { UserMenu } from './components/UserMenu';
import { DeployBlockedBanner } from './components/DeployBlockedBanner';
import { KnownPasswordBanner } from './components/KnownPasswordBanner';
import { UserSettings } from './components/UserSettings';
import {
  Network,
  Box,
  HelpCircle,
  RefreshCw,
  Package,
  Search as SearchIcon,
  Star,
} from 'lucide-react';
import { deployApp, getContainers, getApplicationCatalog, getDeploymentModes, getStars, starApp, unstarApp } from './lib/api';
import { buildConfigFields } from './lib/config-fields';
import { POPULAR, popularApps } from './data/popular';
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

// Tab type encompasses catalogue groups + special views
type TabId = string; // catalogue group ids, 'deployed', 'starred', 'all-apps'

// How many app cards render at first; more follow as the list scrolls.
const CARD_BATCH = 120;

// Convert a CLIApplication to an AppTemplate for rendering in AppCard and DeployModal
function cliAppToTemplate(app: CLIApplication, group?: CatalogGroup): AppTemplate {
  const icon = getAppIcon(app.name, app.category);
  const displayCatId = getDisplayCategoryId(app.category);

  const modes: ('traefik' | 'authelia' | 'local')[] = ['local'];
  if (app.requiresTraefik) modes.unshift('traefik');
  if (app.requiresAuthelia) modes.unshift('authelia');

  return {
    id: app.id, // "category-name" format from CLI
    name: POPULAR[app.id]?.name ?? app.displayName,
    description: POPULAR[app.id]?.description ?? app.description,
    category: displayCatId as AppCategory,
    categoryLabel: group?.label,
    subcategoryLabel: group?.subcategories.find(sub => sub.id === app.subcategory)?.label,
    logo: icon,
    deploymentModes: modes,
    defaultPorts: app.ports,
    containerNames: app.containerNames,
    requiredPorts: Object.keys(app.ports),
    // Store CLI data for deploy modal enrichment
    _cliApp: app,
  } as AppTemplate & { _cliApp: CLIApplication };
}

// Raw container shape returned by the Docker API via getContainers()
interface RawContainer {
  Id: string;
  Names?: string[] | string;
  State?: string;
  Created?: number | string;
  Ports?: string;
  stats?: ContainerStats;
}

export default function App() {
  const [cliApps, setCliApps] = useState<CLIApplication[]>([]);
  const [cliDeploymentModes, setCliDeploymentModes] = useState<DeploymentMode[]>([]);
  const [catalogSource, setCatalogSource] = useState<'cli' | 'templates'>('templates');
  const [catalogGroups, setCatalogGroups] = useState<CatalogGroup[]>([]);
  const [visibleCards, setVisibleCards] = useState(CARD_BATCH);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selectedApp, setSelectedApp] = useState<AppTemplate | null>(null);
  const [deployedApps, setDeployedApps] = useState<DeployedApp[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<TabId>('all-apps');
  const [sortField, setSortField] = useState<'name' | 'status' | 'deployedAt' | 'uptime'>('name');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [catalogSort, setCatalogSort] = useState<'asc' | 'desc'>('asc');
  const [selectedContainerLogs, setSelectedContainerLogs] = useState<string | null>(null);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [portManagerOpen, setPortManagerOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [apiKeysModalOpen, setApiKeysModalOpen] = useState(false);
  const [selectedEnhancedMount, setSelectedEnhancedMount] = useState<{ containerId: string; containerName: string } | null>(null);
  const [onboardingModalOpen, setOnboardingModalOpen] = useState(false);
  const [pendingDeployment, setPendingDeployment] = useState<{ app: AppTemplate; config: Record<string, string>; mode: DeploymentMode } | null>(null);
  // Deploys being followed. One sent to the background stays here, hidden, so its
  // result is still reported.
  const [deployments, setDeployments] = useState<{ deploymentId: string; appId: string; hidden?: boolean }[]>([]);

  const [starredApps, setStarredApps] = useState<Set<string>>(new Set());

  const { success, error: showError, info } = useNotifications();
  const { loading: deploymentInProgress } = useLoading();
  const { isAuthenticated, loading: authLoading } = useAuth();

  const loadCatalog = useCallback(async () => {
    try {
      setCatalogLoading(true);
      setCatalogError(null);
      const [catalogData, modesData] = await Promise.all([
        getApplicationCatalog(),
        getDeploymentModes(),
      ]);

      const allApps: CLIApplication[] = [];
      if (catalogData.applications) {
        Object.entries(catalogData.applications).forEach(([category, apps]) => {
          (apps as CLIApplication[]).forEach(app => {
            allApps.push({ ...app, category });
          });
        });
      }
      setCliApps(allApps);
      setCatalogGroups(catalogData.groups || []);
      setCliDeploymentModes(modesData.modes || []);
      setCatalogSource(catalogData.source || 'templates');
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Failed to load applications');
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async catalog fetch on auth; loadCatalog sets catalog state on resolve.
    if (isAuthenticated) loadCatalog();
  }, [isAuthenticated, loadCatalog]);

  // Fetch starred apps when authenticated
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs starred set to auth state: reset on logout, async fetch on login.
    if (!isAuthenticated) { setStarredApps(new Set()); return; }
    getStars().then(data => setStarredApps(new Set(data.stars))).catch(() => {});
  }, [isAuthenticated]);

  const handleToggleStar = useCallback(async (appId: string) => {
    setStarredApps(prev => {
      const wasStarred = prev.has(appId);
      const next = new Set(prev);
      if (wasStarred) next.delete(appId); else next.add(appId);

      // Fire API call (don't await — optimistic)
      const apiCall = wasStarred ? unstarApp(appId) : starApp(appId);
      apiCall
        .then(data => setStarredApps(new Set(data.stars)))
        .catch(() => {
          // Rollback on failure
          setStarredApps(rollback => {
            const rb = new Set(rollback);
            if (wasStarred) rb.add(appId); else rb.delete(appId);
            return rb;
          });
        });

      return next;
    });
  }, []);

  // Convert all CLI apps to AppTemplates
  const allAppTemplates = React.useMemo(() => {
    const groups = new Map(catalogGroups.map(group => [group.id, group]));
    return cliApps.map(app => cliAppToTemplate(app, groups.get(app.category)));
  }, [cliApps, catalogGroups]);

  // Filter apps based on active category and search
  const filteredApps = React.useMemo(() => {
    let apps = allAppTemplates;
    const query = searchQuery.trim();

    // Category filter — skipped while searching so search covers every tab.
    if (!query) {
      if (activeCategory === 'starred') {
        apps = apps.filter(app => {
          const cliApp = (app as AppTemplate & { _cliApp?: CLIApplication })._cliApp;
          return starredApps.has(cliApp?.id || app.name);
        });
      } else if (activeCategory !== 'all-apps' && activeCategory !== 'deployed') {
        apps = apps.filter(app => {
          const cliApp = (app as AppTemplate & { _cliApp: CLIApplication })._cliApp;
          return cliApp.category === activeCategory;
        });
      }
    }

    // Search filter
    if (query) {
      const q = query.toLowerCase();
      apps = apps.filter(app => {
        const cliApp = (app as AppTemplate & { _cliApp: CLIApplication })._cliApp;
        return (
          app.name.toLowerCase().includes(q) ||
          cliApp.id.toLowerCase().includes(q) ||
          app.description.toLowerCase().includes(q) ||
          // A popular app shows our description; the catalog's own words still find it.
          cliApp.description?.toLowerCase().includes(q) ||
          app.categoryLabel?.toLowerCase().includes(q) ||
          app.subcategoryLabel?.toLowerCase().includes(q) ||
          cliApp.category.toLowerCase().includes(q) ||
          cliApp.image.toLowerCase().includes(q)
        );
      });
    }

    return apps;
  }, [allAppTemplates, activeCategory, searchQuery, starredApps]);

  // The tabs: Deployed, Starred (when the user has stars), one per catalogue group, All Apps.
  const categoryTabs = React.useMemo(() => [
    { id: 'deployed', name: 'Deployed Apps', icon: Box },
    ...(starredApps.size > 0 ? [{ id: 'starred', name: 'Starred', icon: Star }] : []),
    ...catalogGroups.map(g => ({ id: g.id, name: g.label, icon: getGroupIcon(g.id) })),
    { id: 'all-apps', name: 'All Apps', icon: SearchIcon },
  ], [starredApps.size, catalogGroups]);

  // A new tab or search starts again from the first batch of cards.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets the rendered-card window when the list it windows changes.
    setVisibleCards(CARD_BATCH);
  }, [activeCategory, searchQuery, catalogSort]);

  const fetchContainers = useCallback(async (includeStats = false) => {
    try {
      const response = await getContainers(includeStats);
      const containers: RawContainer[] = response.containers;
      const apps: DeployedApp[] = containers.map((container: RawContainer) => {
        let deployedAt;
        try {
          const created = container.Created;
          deployedAt = typeof created === 'number'
            ? new Date(created * 1000).toISOString()
            : new Date(created as string).toISOString();
        } catch {
          deployedAt = new Date().toISOString();
        }
        const portStr = typeof container.Ports === 'string' ? container.Ports : '';
        const portMatch = portStr.match(/:(\d+)->/);
        const rawName = container.Names?.[0] || (typeof container.Names === 'string' ? container.Names : '') || '';
        return {
          id: container.Id,
          name: rawName.replace('/', ''),
          status: container.State as DeployedApp['status'],
          deployedAt,
          url: portMatch ? `http://localhost:${portMatch[1]}` : '',
          stats: container.stats
        };
      });
      setDeployedApps(apps);
    } catch (err) {
      console.warn('Container fetch failed:', err);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial container fetch + 10s/30s polling subscription; fetchContainers sets deployedApps from the Docker API on each tick.
    fetchContainers(false);
    const basicInterval = setInterval(() => fetchContainers(false), 10000);
    const statsInterval = setInterval(() => {
      if (activeCategory === 'deployed') {
        fetchContainers(true);
      }
    }, 30000);
    return () => {
      clearInterval(basicInterval);
      clearInterval(statsInterval);
    };
  }, [activeCategory, isAuthenticated, fetchContainers]);

  useEffect(() => {
    if (activeCategory === 'deployed' && deployedApps.length === 0) {
      info('No Deployed Apps', 'Deploy some applications to see them here. Browse the categories above to get started!');
    }
  }, [activeCategory, deployedApps.length, info]);

  const handleDeploy = async (appId: string, config: Record<string, string>, mode: DeploymentMode) => {
    info('Deployment Started', `Deploying ${appId} via HomelabARR CLI...`);

    try {
      const result = await deployApp(appId, config, mode);

      if (result.source === 'cli-streaming') {
        info('Real-time Deployment', `${appId} deployment started with live progress tracking`);
        if (result.deploymentId) {
          setDeployments(all => [...all, { deploymentId: result.deploymentId as string, appId: result.appId as string }]);
        }
        setSelectedApp(null);
        return result;
      } else {
        await fetchContainers();
        success('Deployment Successful', `${appId} has been deployed successfully!`);
        setSelectedApp(null);
        setActiveCategory('deployed');
        return result;
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      let errorTitle = 'Deployment Failed';
      let errorMessage = message;

      if (message.includes('CLI Bridge not available')) {
        errorTitle = 'CLI Integration Unavailable';
        errorMessage = 'HomelabARR CLI integration is not available. Please ensure the CLI is properly installed.';
      } else if (message.includes('Port conflict')) {
        errorTitle = 'Port Conflict';
        errorMessage = 'The required ports are already in use. Please stop conflicting containers or choose different ports.';
      } else if (message.includes('Application not found')) {
        errorTitle = 'Application Not Found';
        errorMessage = 'This application is not available in the CLI. Please try a different application.';
      } else if (message.includes('Docker not available') || message.includes('Docker daemon')) {
        errorTitle = 'Docker Unavailable';
        errorMessage = 'Docker is not running or accessible. Please ensure Docker is started and try again.';
      }

      showError(errorTitle, errorMessage);
      throw err;
    }
  };

  const handleAppCardDeploy = (app: AppTemplate) => {
    // Enhanced mount onboarding check
    const cliApp = (app as AppTemplate & { _cliApp?: CLIApplication })._cliApp;
    if (cliApp && cliApp.name === 'mount-enhanced') {
      setSelectedApp(app);
      return;
    }
    setSelectedApp(app);
  };

  const handleDeploySubmit = async (appId: string, config: Record<string, string>, mode: DeploymentMode) => {
    if (!selectedApp) return;

    // Enhanced mount onboarding
    if (appId.includes('mount-enhanced')) {
      setPendingDeployment({ app: selectedApp, config, mode });
      setOnboardingModalOpen(true);
      setSelectedApp(null);
      return;
    }

    setSelectedApp(null);
    await handleDeploy(appId, config, mode);
  };

  const handleOnboardingProceed = async () => {
    setOnboardingModalOpen(false);
    if (!pendingDeployment) return;
    const { app, config, mode } = pendingDeployment;
    setPendingDeployment(null);
    await handleDeploy(app.id, config, mode);
  };

  const handleOnboardingCancel = () => {
    setOnboardingModalOpen(false);
    setPendingDeployment(null);
  };

  const forgetDeployment = (deploymentId: string) =>
    setDeployments(all => all.filter(d => d.deploymentId !== deploymentId));

  const handleDeploymentComplete = async (deploymentId: string, completionSuccess: boolean, summary?: unknown) => {
    const { error: reason, check } = (summary ?? {}) as { error?: unknown; check?: { message?: string } };
    if (completionSuccess) {
      forgetDeployment(deploymentId);
      await fetchContainers();
      success('App Deployed', check?.message || 'Check the Deployed Apps tab.');
      setActiveCategory('deployed');
      return;
    }
    fetchContainers();
    // An open window already shows what went wrong, with the app's last messages.
    if (!deployments.find(d => d.deploymentId === deploymentId)?.hidden) return;
    // The backend's reason can tell the user what to do (for example, update
    // the AppArmor profile), so show it rather than a generic hint.
    forgetDeployment(deploymentId);
    showError('Deployment Failed', typeof reason === 'string' && reason ? reason : 'Check container logs for details.');
  };

  const sortedDeployedApps = [...deployedApps].sort((a, b) => {
    const direction = sortDirection === 'asc' ? 1 : -1;
    switch (sortField) {
      case 'name':
        return direction * a.name.localeCompare(b.name);
      case 'status':
        return direction * a.status.localeCompare(b.status);
      case 'deployedAt':
        return direction * (new Date(a.deployedAt).getTime() - new Date(b.deployedAt).getTime());
      case 'uptime': {
        const aUptime = a.stats?.uptime || 0;
        const bUptime = b.stats?.uptime || 0;
        return direction * (aUptime - bUptime);
      }
      default:
        return 0;
    }
  });

  const renderContent = () => {

    if (activeCategory === 'deployed') {
      const handleSort = (field: typeof sortField) => {
        if (sortField === field) {
          setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
        } else {
          setSortField(field);
          setSortDirection('asc');
        }
      };

      return (
        <div>
          <div className="mb-4 flex flex-wrap gap-2 justify-between">
            <div className="flex flex-wrap gap-2">
              <Button
                variant={sortField === 'name' ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => handleSort('name')}
                className={sortField === 'name' ? 'bg-secondary text-foreground border-border' : ''}
              >
                Name
                {sortField === 'name' && (
                  <ArrowUpDown className={`w-4 h-4 ml-1 ${sortDirection === 'desc' ? 'transform rotate-180' : ''}`} />
                )}
              </Button>
              <Button
                variant={sortField === 'status' ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => handleSort('status')}
                className={sortField === 'status' ? 'bg-secondary text-foreground border-border' : ''}
              >
                Status
                {sortField === 'status' && (
                  <ArrowUpDown className={`w-4 h-4 ml-1 ${sortDirection === 'desc' ? 'transform rotate-180' : ''}`} />
                )}
              </Button>
              <Button
                variant={sortField === 'deployedAt' ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => handleSort('deployedAt')}
                className={sortField === 'deployedAt' ? 'bg-secondary text-foreground border-border' : ''}
              >
                Deployment Date
                {sortField === 'deployedAt' && (
                  <ArrowUpDown className={`w-4 h-4 ml-1 ${sortDirection === 'desc' ? 'transform rotate-180' : ''}`} />
                )}
              </Button>
              <Button
                variant={sortField === 'uptime' ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => handleSort('uptime')}
                className={sortField === 'uptime' ? 'bg-secondary text-foreground border-border' : ''}
              >
                Uptime
                {sortField === 'uptime' && (
                  <ArrowUpDown className={`w-4 h-4 ml-1 ${sortDirection === 'desc' ? 'transform rotate-180' : ''}`} />
                )}
              </Button>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                info('Refreshing Statistics', 'Updating container statistics...');
                fetchContainers(true);
              }}
              className=""
            >
              <RefreshCw className="w-4 h-4 mr-1" />
              Refresh Stats
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {sortedDeployedApps.map(app => {
              const isEnhancedMount = app.name.includes('homelabarr-mount-enhanced') ||
                                    app.name.includes('enhanced-mount') ||
                                    app.name.includes('mount-enhanced');
              return (
                <div key={app.id} className="space-y-2">
                  <DeployedAppCard
                    app={app}
                    onViewLogs={() => setSelectedContainerLogs(app.id)}
                    onRefresh={fetchContainers}
                  />
                  {isEnhancedMount && (
                    <Button
                      onClick={() => setSelectedEnhancedMount({
                        containerId: app.id,
                        containerName: app.name
                      })}
                      className="w-full"
                    >
                      Enhanced Mount Dashboard
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    // Loading state for catalog
    if (catalogLoading) {
      return (
        <div className="flex items-center justify-center p-8">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-foreground"></div>
          <span className="ml-3 text-muted-foreground">Loading applications...</span>
        </div>
      );
    }

    // Error state
    if (catalogError) {
      return (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-6">
          <div className="flex items-center">
            <Package className="h-6 w-6 text-red-600 dark:text-red-400" />
            <div className="ml-3">
              <h3 className="text-red-800 dark:text-red-200 font-medium">Failed to load applications</h3>
              <p className="text-red-600 dark:text-red-400 text-sm mt-1">{catalogError}</p>
              <Button variant="link" onClick={loadCatalog} className="mt-2 text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-200 px-0">
                Try again
              </Button>
            </div>
          </div>
        </div>
      );
    }

    // Category header
    const activeGroup = catalogGroups.find(g => g.id === activeCategory);
    const currentCategoryInfo = activeCategory === 'all-apps'
      ? { name: 'All Apps', description: 'Every app in the catalogue', icon: SearchIcon }
      : activeGroup
        ? { name: activeGroup.label, description: activeGroup.subcategories.map(sc => sc.label).join(' · '), icon: getGroupIcon(activeGroup.id) }
        : null;

    // Cards in display order. Inside a group tab (and not searching) they fall under
    // their subcategory headings, in the order the catalogue lists them.
    const byName = (a: AppTemplate, b: AppTemplate) => {
      const cmp = a.name.localeCompare(b.name);
      return catalogSort === 'asc' ? cmp : -cmp;
    };
    const subOf = (app: AppTemplate) => (app as AppTemplate & { _cliApp?: CLIApplication })._cliApp?.subcategory || '';
    const grouped = !!activeGroup && activeGroup.subcategories.length > 0 && !searchQuery;
    // A search puts the exact id or name first, then names that start with it, then
    // other name matches, then apps that only mention it.
    const q = searchQuery.trim().toLowerCase();
    const rank = (app: AppTemplate) => {
      const id = app.id.toLowerCase();
      const name = app.name.toLowerCase();
      return id === q ? 0 : name === q ? 1 : name.startsWith(q) || id.startsWith(q) ? 2 : name.includes(q) || id.includes(q) ? 3 : 4;
    };
    const ordered = grouped
      ? activeGroup.subcategories.flatMap(sc => filteredApps.filter(app => subOf(app) === sc.id).sort(byName))
      : [...filteredApps].sort((a, b) => (q ? rank(a) - rank(b) : 0) || byName(a, b));
    const shown = ordered.slice(0, visibleCards);
    const sections: { id: string; label: string | null; apps: AppTemplate[] }[] = [];
    // Open on apps people know. They stay in the full list below as well.
    const popular = activeCategory === 'all-apps' && !q ? popularApps(filteredApps) : [];
    if (popular.length > 0) sections.push({ id: 'popular', label: 'Popular', apps: popular });
    for (const app of shown) {
      const id = grouped ? subOf(app) : '';
      let section = sections[sections.length - 1];
      if (!section || section.id !== id) {
        const label = grouped ? activeGroup.subcategories.find(sc => sc.id === id)?.label ?? null : popular.length > 0 ? 'All apps' : null;
        section = { id, label, apps: [] };
        sections.push(section);
      }
      section.apps.push(app);
    }

    return (
      <div>
        {/* Category Header */}
        {!searchQuery && currentCategoryInfo && (
          <div className="mb-6 p-6 bg-card rounded-lg border border-border">
            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <currentCategoryInfo.icon className="w-8 h-8 text-muted-foreground mr-3" />
                <div>
                  <h2 className="text-xl font-semibold text-foreground">
                    {currentCategoryInfo.name}
                  </h2>
                  <p className="text-muted-foreground mt-1">
                    {currentCategoryInfo.description}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <span className="text-2xl font-bold text-foreground">{filteredApps.length}</span>
                <p className="text-sm text-muted-foreground">applications</p>
              </div>
            </div>
          </div>
        )}

        {/* Search Results Header */}
        {searchQuery && (
          <div className="mb-6 p-4 bg-secondary rounded-lg border border-border">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  Search Results for "{searchQuery}"
                </h2>
                <p className="text-muted-foreground text-sm">
                  Found {filteredApps.length} applications matching your search
                </p>
              </div>
              <Button
                variant="link"
                onClick={() => setSearchQuery('')}
                className="text-muted-foreground hover:text-foreground px-0"
              >
                Clear search
              </Button>
            </div>
          </div>
        )}

        {/* Sort Control */}
        {filteredApps.length > 1 && (
          <div className="flex items-center justify-end mb-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCatalogSort(prev => prev === 'asc' ? 'desc' : 'asc')}
              className=""
            >
              <ArrowUpDown className="w-4 h-4 mr-1.5" />
              {catalogSort === 'asc' ? 'A → Z' : 'Z → A'}
            </Button>
          </div>
        )}

        {/* Apps Grid */}
        {filteredApps.length > 0 ? (
          <div className="space-y-8">
            {sections.map(section => (
              <section key={section.id || 'all'} aria-label={section.label || undefined}>
                {section.label && (
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground mb-3">{section.label}</h3>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                  {section.apps.map(app => (
                    <AppCard
                      key={app.id}
                      app={app}
                      onDeploy={() => handleAppCardDeploy(app)}
                      starred={starredApps.has((app as AppTemplate & { _cliApp?: CLIApplication })._cliApp?.id || app.name)}
                      onToggleStar={handleToggleStar}
                    />
                  ))}
                </div>
              </section>
            ))}
            {ordered.length > shown.length && (
              <ShowMore onShow={() => setVisibleCards(n => n + CARD_BATCH)} />
            )}
          </div>
        ) : (
          <div className="text-center py-12">
            <Search className="w-16 h-16 text-muted-foreground/30 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">
              {searchQuery ? 'No results found' : 'No applications in this category'}
            </h3>
            <p className="text-muted-foreground">
              {searchQuery
                ? 'Try different keywords or browse categories above'
                : 'Select a different category to see available applications'
              }
            </p>
          </div>
        )}
      </div>
    );
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <LoginScreen />;
  }

  return (
    <div className="min-h-screen bg-background overflow-x-hidden">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-xl border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 md:py-5 flex flex-wrap md:flex-nowrap justify-between items-center gap-2">
          <div className="flex items-center gap-2 md:gap-3 order-1 md:order-0">
            <img src="/mascot.webp" srcSet="/mascot.webp 1x, /mascot-2x.webp 2x" alt="" className="h-8 w-8 md:h-10 md:w-10 object-contain shrink-0" />
            <h1 className="text-xl md:text-2xl font-bold text-foreground">HomelabARR</h1>
            {/* Connection status indicator */}
            {!catalogLoading && (
              <span className="inline-flex items-center gap-1 md:gap-1.5 text-[10px] md:text-xs font-medium px-1.5 md:px-2.5 py-0.5 md:py-1 rounded-full bg-secondary text-secondary-foreground">
                <span className={`w-1.5 h-1.5 rounded-full ${
                  catalogSource === 'cli' ? 'bg-green-500' : 'bg-yellow-500'
                }`} />
                {catalogSource === 'cli' ? `Connected · ${cliApps.length} apps` : 'Browse Mode'}
              </span>
            )}
          </div>
          <div className="flex items-center space-x-2 md:space-x-4 order-2 md:order-0">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setPortManagerOpen(true)}
              aria-label="Port Manager"
              title="Manage Ports"
            >
              <Network className="w-5 h-5 text-muted-foreground" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setHelpModalOpen(true)}
              aria-label="Help"
            >
              <HelpCircle className="w-5 h-5 text-muted-foreground" />
            </Button>
            <ThemeToggle />

            <UserMenu onOpenSettings={() => setSettingsModalOpen(true)} onOpenApiKeys={() => setApiKeysModalOpen(true)} />
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 min-h-[calc(100vh-80px)]">

        <DeployBlockedBanner />
        <KnownPasswordBanner />

        {/* Search Bar */}
        <div className="relative mb-8">
          <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
            <Search className="h-5 w-5 text-muted-foreground" />
          </div>
          <Input
            type="text"
            placeholder="Search apps..."
            value={searchQuery}
            onChange={(e) => {
              const next = e.target.value;
              setSearchQuery(next);
              if (next.trim() && activeCategory === 'deployed') setActiveCategory('all-apps');
            }}
            className="h-auto w-full pl-12 pr-24 py-4 bg-card rounded-lg border-border transition-all duration-200 text-base"
          />
          {searchQuery && (
            <div className="absolute inset-y-0 right-0 pr-4 flex items-center">
              <span className="text-sm font-medium text-muted-foreground bg-secondary px-2.5 py-1 rounded-lg">
                {filteredApps.length} results
              </span>
            </div>
          )}
        </div>

        {/* Category Navigation */}
        <div className="mb-10">
          <Tabs value={activeCategory} onValueChange={(val) => {
            setActiveCategory(val as TabId);
            setSearchQuery('');
          }}>
            <TabsList className="flex flex-nowrap gap-2 h-auto bg-transparent px-4 py-2 w-full overflow-x-auto md:flex-wrap md:overflow-x-visible scrollbar-hide snap-x snap-mandatory md:snap-none justify-start">
              {categoryTabs.map(tab => {
                const Icon = tab.icon;
                const isActive = activeCategory === tab.id;
                return (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    className={cn(
                      "flex items-center whitespace-nowrap px-4 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 border snap-start shrink-0",
                      isActive
                        ? "bg-primary text-primary-foreground border-transparent"
                        : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <Icon className="w-4 h-4 mr-2 shrink-0" />
                    {tab.name}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        </div>

        {/* Main Content Area */}
        {renderContent()}

        {/* Deploy Modal */}
        {selectedApp && (
          <DeployModal
            app={{
              ...selectedApp,
              configFields: buildConfigFields(selectedApp),
              deploymentModes: selectedApp.deploymentModes || ['local'],
            }}
            isOpen={true}
            onClose={() => setSelectedApp(null)}
            onDeploy={handleDeploySubmit}
            loading={deploymentInProgress}
            deploymentModes={cliDeploymentModes}
            cliIntegration={true}
          />
        )}

        {/* Deployment Progress Modal */}
        {deployments.map(({ deploymentId, appId, hidden }) => (
          <DeploymentProgressModal
            key={deploymentId}
            isOpen={!hidden}
            deploymentId={deploymentId}
            appId={appId}
            onComplete={(ok, summary) => handleDeploymentComplete(deploymentId, ok, summary)}
            onClose={(finished) => finished
              ? forgetDeployment(deploymentId)
              : setDeployments(all => all.map(d => d.deploymentId === deploymentId ? { ...d, hidden: true } : d))}
          />
        ))}

        {/* Logs Modal */}
        {selectedContainerLogs && (
          <LogViewer
            containerId={selectedContainerLogs}
            onClose={() => setSelectedContainerLogs(null)}
          />
        )}

        {/* Port Manager Modal */}
        <PortManager isOpen={portManagerOpen} onClose={() => setPortManagerOpen(false)} />

        {/* Login Modal */}
        <LoginModal isOpen={loginModalOpen} onClose={() => setLoginModalOpen(false)} />
        <ApiKeysModal isOpen={apiKeysModalOpen} onClose={() => setApiKeysModalOpen(false)} />

        {/* User Settings Modal */}
        <UserSettings isOpen={settingsModalOpen} onClose={() => setSettingsModalOpen(false)} />

        {/* Enhanced Mount Onboarding Modal */}
        <EnhancedMountOnboarding
          isOpen={onboardingModalOpen}
          onClose={handleOnboardingCancel}
          onProceed={handleOnboardingProceed}
        />

        {/* Enhanced Mount Manager Modal */}
        <Dialog open={!!selectedEnhancedMount} onOpenChange={(open) => { if (!open) setSelectedEnhancedMount(null); }}>
          <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Enhanced Mount Dashboard</DialogTitle>
              <DialogDescription className="sr-only">
                Manage mount points, volumes, and bind mounts for the selected container.
              </DialogDescription>
            </DialogHeader>
            {selectedEnhancedMount && (
              <EnhancedMountManager
                containerId={selectedEnhancedMount.containerId}
                containerName={selectedEnhancedMount.containerName}
              />
            )}
          </DialogContent>
        </Dialog>

        {/* Help Modal */}
        <HelpModal isOpen={helpModalOpen} onClose={() => setHelpModalOpen(false)} />
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-border/40 bg-background/80 py-4 px-6 mt-8">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <span>Built with</span>
            <span className="text-red-500">♥</span>
            <span>by</span>
            <a href="https://imogenlabs.ai" target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground transition-colors">Imogen Labs AI</a>
          </div>
          <div className="flex items-center gap-4">
            <a href="https://wiki.homelabarr.com" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors">Docs</a>
            <a href="https://discord.gg/Pc7mXX786x" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors">Discord</a>
            <a href="https://github.com/imogenlabs/homelabarr-ce" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors">GitHub</a>
            <span>© 2026 HomelabARR</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

// Renders the next batch of cards when it scrolls into view, and stays a plain button
// for keyboards and browsers without IntersectionObserver.
function ShowMore({ onShow }: { onShow: () => void }) {
  const ref = React.useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) onShow();
    }, { rootMargin: '600px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [onShow]);
  return (
    <div className="flex justify-center">
      <Button ref={ref} variant="outline" onClick={onShow}>Show more apps</Button>
    </div>
  );
}
