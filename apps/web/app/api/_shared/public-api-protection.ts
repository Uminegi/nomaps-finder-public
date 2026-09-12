const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const MAX_REQUESTS_PER_MINUTE = 10;
const MAX_REQUESTS_PER_HOUR = 100;

const FALLBACK_CLIENT_KEY = 'unknown-client';

type RateLimitEntry = {
  requestTimes: number[];
};

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

// Best-effort only: serverless instances do not share memory, so this cannot provide a
// globally consistent limit. It still bounds repeated requests handled by each warm instance.
const requestHistoryByClient = new Map<string, RateLimitEntry>();

export const PUBLIC_API_LIMITS = {
  maxQueryLength: 500,
  maxTurnIdLength: 100,
  maxEventIdLength: 200,
} as const;

export const SERVICE_DISABLED_MESSAGE =
  '現在メンテナンス中です。時間をおいて再度お試しください。';

export const RATE_LIMIT_MESSAGE =
  'リクエストが多すぎます。時間をおいて再度お試しください。';

export function isServiceDisabled(): boolean {
  const value = process.env.SERVICE_DISABLED?.trim().toLowerCase();
  return value === '1' || value === 'true';
}

export function getClientRateLimitKey(headers: Headers): string {
  const firstForwardedAddress = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return firstForwardedAddress || FALLBACK_CLIENT_KEY;
}

function discardExpiredEntries(now: number): void {
  const hourCutoff = now - HOUR_MS;

  for (const [clientKey, entry] of requestHistoryByClient) {
    entry.requestTimes = entry.requestTimes.filter((timestamp) => timestamp > hourCutoff);
    if (entry.requestTimes.length === 0) {
      requestHistoryByClient.delete(clientKey);
    }
  }
}

export function consumePublicApiRateLimit(
  headers: Headers,
  now = Date.now()
): RateLimitResult {
  discardExpiredEntries(now);

  const clientKey = getClientRateLimitKey(headers);
  const entry = requestHistoryByClient.get(clientKey) ?? { requestTimes: [] };
  const minuteCutoff = now - MINUTE_MS;
  const minuteRequests = entry.requestTimes.filter((timestamp) => timestamp > minuteCutoff);

  const minuteExceeded = minuteRequests.length >= MAX_REQUESTS_PER_MINUTE;
  const hourExceeded = entry.requestTimes.length >= MAX_REQUESTS_PER_HOUR;

  if (minuteExceeded || hourExceeded) {
    const minuteRetryAt = minuteExceeded ? minuteRequests[0] + MINUTE_MS : now;
    const hourRetryAt = hourExceeded ? entry.requestTimes[0] + HOUR_MS : now;
    const retryAt = Math.max(minuteRetryAt, hourRetryAt);

    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((retryAt - now) / 1000)),
    };
  }

  entry.requestTimes.push(now);
  requestHistoryByClient.set(clientKey, entry);
  return { allowed: true };
}

export function isValidQueryValue(value: unknown): value is string {
  return typeof value === 'string' && value.length <= PUBLIC_API_LIMITS.maxQueryLength;
}

export function isValidOptionalTurnId(value: unknown, isPresent: boolean): value is string | undefined {
  return (
    !isPresent ||
    (typeof value === 'string' && value.length <= PUBLIC_API_LIMITS.maxTurnIdLength)
  );
}

export function isValidEventIdList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (eventId) =>
        typeof eventId === 'string' &&
        eventId.trim().length > 0 &&
        eventId.length <= PUBLIC_API_LIMITS.maxEventIdLength
    )
  );
}
