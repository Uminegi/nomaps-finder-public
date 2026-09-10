import type { HybridSearchHit } from './hybrid-search-service';

export interface AcceptanceGateConfig {
  /** Minimum hybrid score required for top 1 to be accepted in topical mode. Defaults to 0.28. */
  minTop1HybridScore?: number;
  /** Minimum lexical score that rescues a lower hybrid score for top 1. Defaults to 0.40. */
  minTop1LexicalRescue?: number;
  /** Minimum ratio of candidate score relative to top 1 score. Defaults to 0.60. */
  relativeFloor?: number;
  /** Maximum allowable adjacent score drop between consecutive ranks. Defaults to 0.10. */
  maxAdjacentGap?: number;
}

export interface AcceptanceGateOptions {
  /** Whether the query is topical (topic/keyword intent). If false (broad discovery), gate is bypassed. */
  isTopical: boolean;
  /** Maximum number of results to return. Defaults to 30. */
  limit?: number;
  /** Custom thresholds for testing or tuning. */
  config?: AcceptanceGateConfig;
}

export interface AcceptanceGateResult {
  acceptedHits: HybridSearchHit[];
  acceptanceApplied: boolean;
  /** True strictly when accepted results before final limit slice exceeded limit. */
  hasMoreResults: boolean;
  totalAcceptedBeforeLimit: number;
}

export const DEFAULT_ACCEPTANCE_GATE_CONFIG: Required<AcceptanceGateConfig> = {
  minTop1HybridScore: 0.28,
  minTop1LexicalRescue: 0.40,
  relativeFloor: 0.60,
  maxAdjacentGap: 0.10,
};

/**
 * Pure function: Evaluates ranked candidate hits against acceptance criteria.
 * Preserves the exact input ranking order of surviving candidates.
 *
 * Broad Discovery (isTopical = false):
 * - Bypasses threshold filtering completely.
 * - Slices up to limit directly.
 *
 * Topical Search (isTopical = true):
 * - Verifies top 1 relevance threshold (minTop1HybridScore or minTop1LexicalRescue).
 * - Scans candidates consecutively, breaking cleanly when an elbow (adjacent gap)
 *   or relative score drop (relativeFloor) is encountered.
 */
export function applySearchAcceptanceGate(
  rankedHits: HybridSearchHit[],
  options: AcceptanceGateOptions
): AcceptanceGateResult {
  const limit = options.limit ?? 30;
  const config = { ...DEFAULT_ACCEPTANCE_GATE_CONFIG, ...options.config };

  // Mode 1: Broad Discovery (e.g. date-only, free-only, category-only without specific topic)
  if (!options.isTopical) {
    const totalAcceptedBeforeLimit = rankedHits.length;
    const hasMoreResults = totalAcceptedBeforeLimit > limit;
    const acceptedHits = rankedHits.slice(0, limit).map((hit, idx) => ({
      ...hit,
      hybridRank: idx + 1,
    }));

    return {
      acceptedHits,
      acceptanceApplied: false,
      hasMoreResults,
      totalAcceptedBeforeLimit,
    };
  }

  // Mode 2: Topical Search
  if (rankedHits.length === 0) {
    return {
      acceptedHits: [],
      acceptanceApplied: true,
      hasMoreResults: false,
      totalAcceptedBeforeLimit: 0,
    };
  }

  const top1 = rankedHits[0];
  const top1Qualified =
    top1.hybridScore >= config.minTop1HybridScore ||
    top1.lexicalScore >= config.minTop1LexicalRescue;

  if (!top1Qualified) {
    return {
      acceptedHits: [],
      acceptanceApplied: true,
      hasMoreResults: false,
      totalAcceptedBeforeLimit: 0,
    };
  }

  const acceptedCandidates: HybridSearchHit[] = [top1];
  let prevScore = top1.hybridScore;

  for (let i = 1; i < rankedHits.length; i++) {
    const current = rankedHits[i];
    const gap = prevScore - current.hybridScore;
    const ratio = current.hybridScore / top1.hybridScore;

    // Clean cutoff: break when an adjacent elbow or relative floor drop occurs
    if (gap >= config.maxAdjacentGap || ratio < config.relativeFloor) {
      break;
    }

    acceptedCandidates.push(current);
    prevScore = current.hybridScore;
  }

  const totalAcceptedBeforeLimit = acceptedCandidates.length;
  const hasMoreResults = totalAcceptedBeforeLimit > limit;
  const acceptedHits = acceptedCandidates.slice(0, limit).map((hit, idx) => ({
    ...hit,
    hybridRank: idx + 1,
  }));

  return {
    acceptedHits,
    acceptanceApplied: true,
    hasMoreResults,
    totalAcceptedBeforeLimit,
  };
}
