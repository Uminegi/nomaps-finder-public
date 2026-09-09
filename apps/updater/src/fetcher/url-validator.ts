export type UrlValidationFailureReason =
  | 'INVALID_SYNTAX'
  | 'DISALLOWED_SCHEME'
  | 'DISALLOWED_ORIGIN'
  | 'NON_STANDARD_PORT'
  | 'CREDENTIALS_DISALLOWED'
  | 'LOOPBACK_OR_PRIVATE_IP';

export interface UrlValidationResult {
  valid: boolean;
  url?: URL;
  reason?: UrlValidationFailureReason;
  message?: string;
}

export interface UrlValidationOptions {
  allowedOrigins?: readonly string[];
}

/**
 * Currently verified official origin for NoMaps 2026.
 * Note: Subdomains like www.no-maps.jp are not verified and are not included by default.
 */
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = Object.freeze([
  'https://no-maps.jp',
]);

/**
 * Validates whether a given URL string is an allowed official NoMaps URL.
 *
 * Rules:
 * - Scheme must be https:
 * - Origin must match allowedOrigins (default: https://no-maps.jp)
 * - Port must be standard HTTPS port (443 or empty)
 * - Must not contain username or password
 * - Must not target localhost, loopback, or private IP addresses
 * - Preserves abnormal paths (e.g. https/no-mapsjp) without guessing or modifying
 */
export function validateNoMapsUrl(
  urlString: string,
  options?: UrlValidationOptions
): UrlValidationResult {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return {
      valid: false,
      reason: 'INVALID_SYNTAX',
      message: `Failed to parse URL: "${urlString}"`,
    };
  }

  // 1. Credentials check
  if (url.username || url.password) {
    return {
      valid: false,
      reason: 'CREDENTIALS_DISALLOWED',
      message: 'URLs containing username or password are strictly disallowed.',
    };
  }

  // 2. Scheme check
  if (url.protocol !== 'https:') {
    return {
      valid: false,
      reason: 'DISALLOWED_SCHEME',
      message: `Protocol must be "https:", got "${url.protocol}".`,
    };
  }

  // 3. Port check (must be default 443)
  if (url.port !== '' && url.port !== '443') {
    return {
      valid: false,
      reason: 'NON_STANDARD_PORT',
      message: `Non-standard port "${url.port}" is disallowed.`,
    };
  }

  // 4. Loopback / localhost / private IP defensive check
  const hostname = url.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname.startsWith('10.') ||
    hostname.startsWith('192.168.') ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(hostname)
  ) {
    return {
      valid: false,
      reason: 'LOOPBACK_OR_PRIVATE_IP',
      message: `Localhost or private IP address "${hostname}" is disallowed.`,
    };
  }

  // 5. Origin check against allowlist
  const allowed = options?.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
  if (!allowed.includes(url.origin)) {
    return {
      valid: false,
      reason: 'DISALLOWED_ORIGIN',
      message: `Origin "${url.origin}" is not in allowed origins: [${allowed.join(', ')}].`,
    };
  }

  return {
    valid: true,
    url,
  };
}
