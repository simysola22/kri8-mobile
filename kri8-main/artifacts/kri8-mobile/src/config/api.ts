/**
 * The single source of the API address for the mobile app.
 *
 * Only a build labelled `production` may use the production API. Development,
 * preview and unlabelled builds must name another API explicitly; otherwise
 * the app shows a setup screen and every request goes to an unresolvable host,
 * so testing can never read or change production data by accident.
 */

const PRODUCTION_API_HOSTS = ['kri8-obvh.onrender.com', 'kri8.space'];

/** Reserved by RFC 2606: never resolves, so requests fail without leaving the device. */
const UNCONFIGURED_API_URL = 'https://api-not-configured.invalid';

export interface ApiConfig {
  baseUrl: string;
  /** Developer-facing reason the app cannot be used, or null when configured. */
  error: string | null;
}

function isProductionHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return PRODUCTION_API_HOSTS.some((production) => host === production || host.endsWith(`.${production}`));
}

export function resolveApiConfig(rawUrl: string | undefined, rawAppEnv: string | undefined): ApiConfig {
  const fail = (error: string): ApiConfig => ({ baseUrl: UNCONFIGURED_API_URL, error });
  const appEnv = rawAppEnv?.trim().toLowerCase() || 'development';
  const value = rawUrl?.trim();
  if (!value) return fail(`EXPO_PUBLIC_API_BASE_URL is not set for this ${appEnv} build.`);

  // Parsed by hand because React Native's built-in URL class is incomplete.
  const match = /^(https?):\/\/([a-z0-9.-]+)(:\d+)?\/*$/i.exec(value);
  if (!match) {
    return fail('EXPO_PUBLIC_API_BASE_URL must be a plain origin such as https://api.example.com.');
  }
  const [, scheme, host, port = ''] = match as unknown as [string, string, string, string?];

  if (appEnv !== 'production' && isProductionHost(host)) {
    return fail(`This ${appEnv} build points at the production API. Use a local or staging API instead.`);
  }
  if (appEnv !== 'development' && scheme.toLowerCase() !== 'https') {
    return fail(`EXPO_PUBLIC_API_BASE_URL must use https in ${appEnv} builds.`);
  }
  return { baseUrl: `${scheme.toLowerCase()}://${host.toLowerCase()}${port}`, error: null };
}

// Expo inlines these variables only when they are written out in full.
const config = resolveApiConfig(
  process.env.EXPO_PUBLIC_API_BASE_URL,
  process.env.EXPO_PUBLIC_APP_ENV,
);

export const API_BASE_URL = config.baseUrl;
export const API_CONFIG_ERROR = config.error;
