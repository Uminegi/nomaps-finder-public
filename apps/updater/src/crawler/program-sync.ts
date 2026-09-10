import { randomUUID } from 'node:crypto';
import type {
  FetchedDetailPageResult,
  ParsedProgramListItem,
} from '@nomaps/domain';
import {
  fetchProgramListPage,
  type FetchedListPageResult,
  DEFAULT_LIST_URL,
} from '../fetcher/list-fetcher';
import { fetchDetailPage } from '../fetcher/detail-fetcher';
import { parseDetailPage } from '../parser/detail-parser';
import { buildEventSourceCandidate } from '../ingestion/event-source-builder';
import {
  persistEventSource,
  EventIdentityConflictError,
} from '../persistence/persist-event-source';
import type {
  EventSourceRepository,
  InsertUpdateRun,
  UpdateRun,
} from '../persistence/event-source-repository';

export interface FullSyncDependencies {
  repo: EventSourceRepository;
  fetchListFn?: (url: string, options?: any) => Promise<FetchedListPageResult>;
  fetchDetailFn?: (url: string, options?: any) => Promise<FetchedDetailPageResult>;
  sleepFn?: (ms: number) => Promise<void>;
  now?: () => Date;
  logger?: (msg: string) => void;
}

export interface FullSyncOptions {
  listingUrl?: string;
  sourceKind?: string;
  editionYear?: number;
  maxEvents?: number; // Bounded run limit (e.g. 5)
  intervalMs?: number; // Request interval (default: 2000ms)
  actorId?: string;
  environment?: string;
  anomalyThresholdRatio?: number; // Default 0.5 (count dropping below 50% triggers anomaly gate)
}

export interface FullSyncResult {
  runId: string;
  status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED';
  isBounded: boolean;
  totalListingCards: number;
  uniqueEventCount: number;
  processedCount: number;
  counts: {
    listing_cards: number;
    unique_events: number;
    discovered: number;
    created: number;
    updated: number;
    unchanged: number;
    failed: number; // Total failed items (includes needs_review as a sub-count)
    needs_review: number; // Sub-count of failed for identity conflicts
  };
  disappearedCandidatesCount: number;
  reappearedCount: number;
  warnings: string[];
  errorSummary?: string;
  startedAt: string;
  finishedAt: string;
}

/**
 * Normalizes list_title strictly for comparison between duplicate cards.
 * Rules:
 * - Unicode NFKC
 * - trim
 * - collapse consecutive whitespace to a single space
 * - case-sensitive
 * Note: Raw list_title itself is never mutated or converted.
 */
export function normalizeListTitleForComparison(title: string): string {
  return title
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ');
}

export interface DeduplicatedListing {
  items: ParsedProgramListItem[];
  conflicts: Array<{ url: string; titles: string[] }>;
  totalCardCount: number;
  uniqueEventCount: number;
}

/**
 * Deduplicates listing cards by discovered_detail_url.
 * - If titles match under NFKC comparison, merges tags into a single unified item.
 * - If titles differ under NFKC comparison, flags as LISTING_IDENTITY_CONFLICT.
 */
export function deduplicateListingCards(
  items: ParsedProgramListItem[]
): DeduplicatedListing {
  const groups = new Map<string, ParsedProgramListItem[]>();
  for (const item of items) {
    if (!groups.has(item.discovered_detail_url)) {
      groups.set(item.discovered_detail_url, []);
    }
    groups.get(item.discovered_detail_url)!.push(item);
  }

  const dedupedItems: ParsedProgramListItem[] = [];
  const conflicts: Array<{ url: string; titles: string[] }> = [];

  for (const [url, cardList] of groups.entries()) {
    if (cardList.length === 1) {
      dedupedItems.push(cardList[0]);
      continue;
    }

    // Multiple cards with same discovered_detail_url
    const normTitles = cardList.map((c) =>
      normalizeListTitleForComparison(c.list_title)
    );
    const firstNorm = normTitles[0];
    const allMatch = normTitles.every((t) => t === firstNorm);

    if (!allMatch) {
      // Titles differ even under NFKC normalization -> LISTING_IDENTITY_CONFLICT
      conflicts.push({
        url,
        titles: cardList.map((c) => c.list_title),
      });
      continue;
    }

    // Titles match under NFKC comparison -> merge tags stably without loss
    const rawTagsUnion = Array.from(new Set(cardList.flatMap((c) => c.raw_tags)));
    const categoriesUnion = Array.from(
      new Set(cardList.flatMap((c) => c.official_categories))
    );
    const formatTagsUnion = Array.from(
      new Set(cardList.flatMap((c) => c.official_format_tags))
    );
    const unclassifiedUnion = Array.from(
      new Set(cardList.flatMap((c) => c.unclassified_tags))
    );

    dedupedItems.push({
      discovered_detail_url: url,
      list_title: cardList[0].list_title, // Preserve raw list_title
      raw_tags: rawTagsUnion,
      official_categories: categoriesUnion,
      official_format_tags: formatTagsUnion,
      unclassified_tags: unclassifiedUnion,
    });
  }

  return {
    items: dedupedItems,
    conflicts,
    totalCardCount: items.length,
    uniqueEventCount: groups.size,
  };
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Executes a full synchronization run of the NoMaps 2026 program schedule.
 *
 * Invariant Rules:
 * 1. Sequential execution: Concurrency = 1.
 * 2. Rate limiting: Default interval >= 2000ms between requests.
 * 3. Fault tolerance: Individual event failures (404, 500, timeout, conflict) do NOT abort the run.
 * 4. Failure retention: For existing events, detail fetch failure updates last_fetch_attempt_at and
 *    records validation_issues, but preserves previous official data, revisions, and last_fetched_at.
 * 5. Listing seen tracking: last_seen_at reflects confirmed presence in a complete full listing.
 *    If an event is seen in listing, last_seen_at updates even if its detail fetch failed.
 * 6. Bounded safety: Bounded runs (maxEvents) NEVER perform disappearance checks.
 * 7. Completeness gate: Anomaly guard prevents mass disappearance if listing count drops drastically.
 * 8. Disappearance transition: Only transitions to 'DISAPPEARED_CANDIDATE' (never deleted or hidden).
 * 9. Reappearance: Reverts 'DISAPPEARED_CANDIDATE' to 'ACTIVE' when present in full listing.
 */
export async function runFullProgramSync(
  deps: FullSyncDependencies,
  options: FullSyncOptions = {}
): Promise<FullSyncResult> {
  const { repo } = deps;
  const fetchList = deps.fetchListFn ?? fetchProgramListPage;
  const fetchDetail = deps.fetchDetailFn ?? fetchDetailPage;
  const sleep = deps.sleepFn ?? defaultSleep;
  const getNow = deps.now ?? (() => new Date());
  const log = deps.logger ?? (() => {});

  const listingUrl = options.listingUrl ?? DEFAULT_LIST_URL;
  const sourceKind = options.sourceKind ?? 'nomaps_official';
  const intervalMs = options.intervalMs ?? 2000;
  const actorId = options.actorId ?? 'crawler-sync';
  const environment = options.environment ?? 'development';
  const anomalyThreshold = options.anomalyThresholdRatio ?? 0.5;

  const runId = randomUUID();
  const startTime = getNow();
  const warnings: string[] = [];

  // 1. Initial UpdateRun record in QUEUED / RUNNING status
  const initialRun: InsertUpdateRun = {
    id: runId,
    jobType: 'FULL_SYNC',
    environment,
    requestedBy: actorId,
    triggerKind: 'MANUAL',
    status: 'RUNNING',
    settingsRevision: 1,
    counts: {},
    warnings: [],
    startedAt: startTime,
    requestedAt: startTime,
  };
  await repo.insertUpdateRun(initialRun);

  // 2. Fetch Listing Page
  let listResult: FetchedListPageResult;
  try {
    listResult = await fetchList(listingUrl);
  } catch (err: unknown) {
    const errorMsg = `Listing fetch failed: ${
      err instanceof Error ? err.message : String(err)
    }`;
    const finishTime = getNow();
    await repo.updateUpdateRun(runId, {
      status: 'FAILED',
      finishedAt: finishTime,
      errorSummary: errorMsg,
      warnings: [errorMsg],
    });

    return {
      runId,
      status: 'FAILED',
      isBounded: false,
      totalListingCards: 0,
      uniqueEventCount: 0,
      processedCount: 0,
      counts: {
        listing_cards: 0,
        unique_events: 0,
        discovered: 0,
        created: 0,
        updated: 0,
        unchanged: 0,
        failed: 1,
        needs_review: 0,
      },
      disappearedCandidatesCount: 0,
      reappearedCount: 0,
      warnings: [errorMsg],
      errorSummary: errorMsg,
      startedAt: startTime.toISOString(),
      finishedAt: finishTime.toISOString(),
    };
  }

  const allCards = listResult.items;
  const {
    items: uniqueListingItems,
    conflicts: listingConflicts,
    totalCardCount,
    uniqueEventCount,
  } = deduplicateListingCards(allCards);

  const listingSeenAtIso = listResult.fetched_at;
  const listingSeenAtDate = new Date(listingSeenAtIso);

  // 3. Completeness Gate & Anomaly Check
  let countAnomaly = false;
  if (totalCardCount === 0 || uniqueEventCount === 0) {
    const errorMsg = `Listing completeness gate failed: 0 program items found at ${listingUrl}`;
    const finishTime = getNow();
    await repo.updateUpdateRun(runId, {
      status: 'FAILED',
      finishedAt: finishTime,
      errorSummary: errorMsg,
      counts: {
        listing_cards: 0,
        unique_events: 0,
        discovered: 0,
        created: 0,
        updated: 0,
        unchanged: 0,
        failed: 1,
        needs_review: 0,
      },
    });
    return {
      runId,
      status: 'FAILED',
      isBounded: false,
      totalListingCards: 0,
      uniqueEventCount: 0,
      processedCount: 0,
      counts: {
        listing_cards: 0,
        unique_events: 0,
        discovered: 0,
        created: 0,
        updated: 0,
        unchanged: 0,
        failed: 1,
        needs_review: 0,
      },
      disappearedCandidatesCount: 0,
      reappearedCount: 0,
      warnings: [errorMsg],
      errorSummary: errorMsg,
      startedAt: startTime.toISOString(),
      finishedAt: finishTime.toISOString(),
    };
  }

  const prevRun = await repo.getPreviousSuccessfulFullSync(sourceKind);
  if (prevRun && prevRun.counts?.discovered) {
    const prevCount = prevRun.counts.discovered;
    if (uniqueEventCount < prevCount * anomalyThreshold) {
      countAnomaly = true;
      const warn = `LISTING_COUNT_ANOMALY: Current unique event count (${uniqueEventCount}) dropped significantly below previous run count (${prevCount}). Disappearance check skipped for safety.`;
      warnings.push(warn);
    }
  }

  // 4. Handle any listing conflicts immediately
  for (const conflict of listingConflicts) {
    const warn = `LISTING_IDENTITY_CONFLICT on "${conflict.url}": conflicting list_titles ("${conflict.titles.join('" vs "')}") across duplicate listing cards`;
    warnings.push(warn);
    log(`  -> ${warn}`);

    try {
      const existing =
        (await repo.findByDiscoveredDetailUrl(sourceKind, conflict.url)) ??
        (await repo.findByOfficialUrl(sourceKind, conflict.url));
      if (existing && existing.id) {
        await repo.recordFetchAttemptFailure(existing.id, getNow(), warn);
        if (options.maxEvents === undefined) {
          await repo.markEventSeenInListing(existing.id, listingSeenAtDate);
        }
      }
    } catch {
      // Failure handling should not crash the orchestrator
    }
  }

  // 5. Determine items to process (Bounded run vs full)
  const isBounded =
    options.maxEvents !== undefined && options.maxEvents < uniqueListingItems.length;
  const itemsToProcess = isBounded
    ? uniqueListingItems.slice(0, options.maxEvents)
    : uniqueListingItems;

  const counts = {
    listing_cards: totalCardCount,
    unique_events: uniqueEventCount,
    discovered: uniqueEventCount,
    created: 0,
    updated: 0,
    unchanged: 0,
    // Note: failed includes listingConflicts.length and any subsequent detail failures.
    // needs_review is a sub-count of failed for conflicts requiring manual intervention.
    failed: listingConflicts.length,
    needs_review: listingConflicts.length,
  };

  const discoveredUrls = new Set<string>([
    ...uniqueListingItems.map((it) => it.discovered_detail_url),
    ...listingConflicts.map((c) => c.url),
  ]);
  let reappearedCount = 0;
  let disappearedCandidatesCount = 0;

  // 5. Sequential item processing loop (Concurrency = 1)
  for (let i = 0; i < itemsToProcess.length; i++) {
    const item = itemsToProcess[i];

    // Rate limiting interval between requests (after the first one)
    if (i > 0 && intervalMs > 0) {
      await sleep(intervalMs);
    }

    log(`[${i + 1}/${itemsToProcess.length}] ${item.list_title} (${item.discovered_detail_url})`);

    try {
      // 5.a Fetch Detail
      const fetchedDetail = await fetchDetail(item.discovered_detail_url);

      // 5.b Parse Detail
      const parsedDetail = parseDetailPage(fetchedDetail.html);

      // 5.c Build Candidate
      const candidate = buildEventSourceCandidate({
        listItem: item,
        fetched: fetchedDetail,
        detail: parsedDetail,
      });

      // 5.d Check existing state for reappearance
      const existing = await repo.findByOfficialUrl(
        candidate.source_kind,
        candidate.official_url
      );

      // 5.e Persist Event Source
      // Invariant: Bounded runs do NOT pass listingSeenAt to prevent premature last_seen_at updates
      const persistResult = await persistEventSource(repo, {
        candidate,
        context: {
          runId,
          actorId,
          listingSeenAt: isBounded ? undefined : listingSeenAtIso,
        },
      });

      if (persistResult.status === 'NEW') {
        counts.created++;
      } else if (persistResult.status === 'CHANGED') {
        counts.updated++;
      } else if (persistResult.status === 'UNCHANGED') {
        counts.unchanged++;
      }

      // 5.f Reappearance check: if previously marked DISAPPEARED_CANDIDATE, restore to ACTIVE
      if (existing && existing.id) {
        const existingSummaryList = await repo.getAllEventsForSourceKind(sourceKind);
        const match = existingSummaryList.find((e) => e.id === existing.id);
        if (match && match.disappearanceState === 'DISAPPEARED_CANDIDATE') {
          await repo.updateDisappearanceState(existing.id, 'ACTIVE');
          reappearedCount++;
        }
      }
    } catch (err: unknown) {
      if (err instanceof EventIdentityConflictError) {
        counts.failed++;
        counts.needs_review++;
        warnings.push(`Identity conflict on "${item.discovered_detail_url}": ${err.message}`);
      } else {
        counts.failed++;
        const errorDetail = err instanceof Error ? err.message : String(err);
        warnings.push(`Failed processing "${item.discovered_detail_url}": ${errorDetail}`);

        // Invariant: If detail fetch fails on an existing event, preserve official data,
        // update last_fetch_attempt_at, record issue, and update last_seen_at (if full listing).
        try {
          const existing = await repo.findByDiscoveredDetailUrl(
            sourceKind,
            item.discovered_detail_url
          );
          if (existing) {
            if (!isBounded) {
              await repo.markEventSeenInListing(existing.id, listingSeenAtDate);
            }
            await repo.recordFetchAttemptFailure(
              existing.id,
              getNow(),
              `FETCH_FAILED: ${errorDetail}`
            );
          }
        } catch {
          // Failure handling should not crash the orchestrator
        }
      }
    }
  }

  // 6. Disappearance Detection Gate
  // Invariant: NEVER run disappearance check on bounded runs, listing failures, or count anomalies
  if (!isBounded && !countAnomaly) {
    const allExisting = await repo.getAllEventsForSourceKind(sourceKind);
    for (const evt of allExisting) {
      const isPresent =
        (evt.discoveredDetailUrl && discoveredUrls.has(evt.discoveredDetailUrl)) ||
        discoveredUrls.has(evt.officialUrl);

      if (!isPresent) {
        // Only transition ACTIVE events to DISAPPEARED_CANDIDATE
        // (Do NOT overwrite manual CONFIRMED_REMOVED)
        if (evt.disappearanceState === 'ACTIVE') {
          await repo.updateDisappearanceState(evt.id, 'DISAPPEARED_CANDIDATE');
          disappearedCandidatesCount++;
        }
      }
    }
  }

  // 7. Determine final status and save update_runs record
  const finishTime = getNow();
  let finalStatus: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' = 'SUCCEEDED';
  if (counts.failed > 0 || counts.needs_review > 0) {
    if (counts.created > 0 || counts.updated > 0 || counts.unchanged > 0) {
      finalStatus = 'PARTIAL';
    } else {
      finalStatus = 'FAILED';
    }
  }

  await repo.updateUpdateRun(runId, {
    status: finalStatus,
    finishedAt: finishTime,
    counts,
    warnings,
  });

  return {
    runId,
    status: finalStatus,
    isBounded,
    totalListingCards: totalCardCount,
    uniqueEventCount,
    processedCount: itemsToProcess.length,
    counts,
    disappearedCandidatesCount,
    reappearedCount,
    warnings,
    startedAt: startTime.toISOString(),
    finishedAt: finishTime.toISOString(),
  };
}
