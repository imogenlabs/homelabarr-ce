import { LucideIcon } from 'lucide-react';

export interface AppTemplate {
  id: string;
  name: string;
  description: string;
  category: AppCategory;
  categoryLabel?: string;
  subcategoryLabel?: string;
  logo: LucideIcon;
  deploymentModes: DeploymentModeType[];
  configFields?: ConfigField[];
  defaultPorts?: Record<string, number>;
  /** Names this app's own containers run under; their ports are not a conflict on a redeploy. */
  containerNames?: string[];
  requiredPorts?: string[];
  tags?: string[];
  yamlFile?: string;
  sourceDirectory?: 'traefik' | 'authelia' | 'local';
}

export type AppCategory =
  | 'media'
  | 'downloads'
  | 'monitoring'
  | 'development'
  | 'backup'
  | 'system'
  | 'selfhosted'
  | 'myapps'
  | 'all-apps';

export type DeploymentModeType = 'traefik' | 'authelia' | 'local';

export interface AppCategoryDefinition {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  color: string;
}

export interface ConfigField {
  name: string;
  label: string;
  type: 'text' | 'password' | 'number' | 'select';
  required: boolean;
  placeholder?: string;
  options?: string[];
  defaultValue?: string;
  advanced?: boolean;
  trafikOnly?: boolean;
  /** Shown only when the app is not behind Traefik. */
  standardOnly?: boolean;
  helpText?: string;
}

export interface DeploymentMode {
  type: DeploymentModeType;
  name: string;
  description: string;
  features: string[];
  icon: LucideIcon;
  yamlPath?: string;
}

export interface ContainerStats {
  cpu: number;
  memory: {
    usage: number;
    limit: number;
    percentage: number;
  };
  network: Record<string, {
    rx_bytes: number;
    tx_bytes: number;
  }>;
  uptime: number;
}

export interface DeployedApp {
  id: string;
  name: string;
  status: 'running' | 'stopped' | 'error';
  url?: string;
  deployedAt: string;
  stats?: ContainerStats;
}

// CLI Integration Types
export interface CLIApplication {
  id: string;
  name: string;
  displayName: string;
  category: string;
  description: string;
  image: string;
  ports: Record<string, number>;
  /** The port is opened only without Traefik, which otherwise serves the app itself. */
  proxyPortOnly?: boolean;
  /** The app answers DNS on port 53, which the server's own DNS service often holds. */
  usesDnsPort?: boolean;
  environment: Record<string, string>;
  // The app's own settings a user may fill in at deploy time (HLCE-373).
  variables?: { name: string; required: boolean }[];
  /** The app uses the domain in its own settings, so the dialog asks for it in every mode. */
  usesDomain?: boolean;
  containerNames?: string[];
  volumes: string[];
  networks: string[];
  labels: string[];
  filePath: string;
  healthcheck?: {
    test?: string | string[];
    interval?: string;
    timeout?: string;
    retries?: number;
    start_period?: string;
  };
  restart: string;
  requiresTraefik: boolean;
  requiresAuthelia: boolean;
  /** Catalogue apps: the subcategory folder the app sits in, shown as a heading in its tab. */
  subcategory?: string | null;
  /** Catalogue apps: where the backend serves the app's icon, relative to the API. */
  iconUrl?: string | null;
  /** Catalogue apps: the app's own project page. */
  projectUrl?: string | null;
  /** Catalogue apps: the app's folder in the public catalogue, for "Suggest a fix". */
  sourceUrl?: string | null;
}

/** One category tab: a catalogue group and its subcategories. */
export interface CatalogGroup {
  id: string;
  label: string;
  subcategories: { id: string; label: string }[];
}

export interface ApplicationCatalog {
  success: boolean;
  source: 'cli' | 'templates';
  applications?: Record<string, CLIApplication[]>;
  totalApps?: number;
  categories?: string[];
  groups?: CatalogGroup[];
  availableTemplates?: string[];
  count?: number;
  message?: string;
}