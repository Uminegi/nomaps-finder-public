import { describe, it, expect } from 'vitest';
import {
  applySearchAcceptanceGate,
  type AcceptanceGateConfig,
} from '../src/acceptance-gate';
import type { HybridSearchHit } from '../src/hybrid-search-service';
import type { PublishedEvent } from '@nomaps/domain';

function createMockHit(params: {
  eventId: string;
  hybridScore: number;
  semanticScore?: number;
  lexicalScore?: number;
  preferenceScore?: number;
  title?: string;
}): HybridSearchHit {
  return {
    eventId: params.eventId,
    hybridScore: params.hybridScore,
    semanticScore: params.semanticScore ?? params.hybridScore,
    semanticRank: 1,
    lexicalScore: params.lexicalScore ?? 0,
    preferenceScore: params.preferenceScore ?? 0,
    hybridRank: 1,
    matchedHardConstraints: [],
    matchedPreferences: [],
    fallbackUsed: false,
    publishedEvent: {
      event_id: params.eventId,
      title: params.title ?? `Event ${params.eventId}`,
      official_categories: [],
      event_types: [],
      schedule: {
        start_date_raw: '2026-09-25',
        start_time_raw: '14:00',
        end_date_raw: '2026-09-25',
        end_time_raw: '15:00',
        start_datetime_utc: '2026-09-25T05:00:00Z',
        end_datetime_utc: '2026-09-25T06:00:00Z',
      },
      venue_name: 'Test Venue',
      venue_address: null,
      summary: 'Test summary',
      keywords: [],
      participation: {
        registration_status: 'UNKNOWN',
        display_pattern: 'FREE',
        price_rows: [],
        note: '無料',
        raw_label: '無料',
      },
      official_url: 'https://example.com',
      source_revision: 'rev-1',
      last_fetched_at: '2026-09-10T00:00:00Z',
    } as PublishedEvent,
  };
}

describe('Search Result Acceptance Gate (applySearchAcceptanceGate)', () => {
  const customConfig: AcceptanceGateConfig = {
    minTop1HybridScore: 0.28,
    minTop1LexicalRescue: 0.40,
    relativeFloor: 0.60,
    maxAdjacentGap: 0.10,
  };

  describe('Broad Discovery Mode (isTopical = false)', () => {
    it('bypasses threshold filtering completely and preserves all candidates within limit', () => {
      // 35 candidates with low scores and arbitrary drops
      const hits = Array.from({ length: 35 }, (_, idx) =>
        createMockHit({
          eventId: `broad-${idx + 1}`,
          hybridScore: 0.25 - idx * 0.005,
        })
      );

      const result = applySearchAcceptanceGate(hits, {
        isTopical: false,
        limit: 30,
        config: customConfig,
      });

      expect(result.acceptanceApplied).toBe(false);
      expect(result.acceptedHits.length).toBe(30);
      expect(result.totalAcceptedBeforeLimit).toBe(35);
      expect(result.hasMoreResults).toBe(true);

      // Verify exact ranking order preserved
      expect(result.acceptedHits[0].eventId).toBe('broad-1');
      expect(result.acceptedHits[0].hybridRank).toBe(1);
      expect(result.acceptedHits[29].eventId).toBe('broad-30');
      expect(result.acceptedHits[29].hybridRank).toBe(30);
    });

    it('sets hasMoreResults to false when count <= limit', () => {
      const hits = Array.from({ length: 25 }, (_, idx) =>
        createMockHit({
          eventId: `broad-${idx + 1}`,
          hybridScore: 0.20 - idx * 0.002,
        })
      );

      const result = applySearchAcceptanceGate(hits, {
        isTopical: false,
        limit: 30,
      });

      expect(result.acceptedHits.length).toBe(25);
      expect(result.hasMoreResults).toBe(false);
    });
  });

  describe('Topical Search Mode (isTopical = true)', () => {
    it('cuts off tail when a sharp elbow (adjacent gap >= maxAdjacentGap) occurs', () => {
      // Simulates "理不尽" pattern: #1 is strong (0.42), #2 drops to 0.18 (gap 0.24)
      const hits = [
        createMockHit({ eventId: 'ev-1', hybridScore: 0.4219, lexicalScore: 0.8 }),
        createMockHit({ eventId: 'ev-2', hybridScore: 0.1836, lexicalScore: 0.0 }),
        createMockHit({ eventId: 'ev-3', hybridScore: 0.1705, lexicalScore: 0.0 }),
        createMockHit({ eventId: 'ev-4', hybridScore: 0.1571, lexicalScore: 0.0 }),
      ];

      const result = applySearchAcceptanceGate(hits, {
        isTopical: true,
        limit: 30,
        config: customConfig,
      });

      expect(result.acceptanceApplied).toBe(true);
      expect(result.acceptedHits.length).toBe(1);
      expect(result.acceptedHits[0].eventId).toBe('ev-1');
      expect(result.acceptedHits[0].hybridRank).toBe(1);
      expect(result.hasMoreResults).toBe(false);
    });

    it('cuts off candidates when score drops below relativeFloor (60% of top 1)', () => {
      // Top 1 is 0.50. Relative floor (0.60) is 0.30.
      // Small adjacent gaps of 0.05 (well below 0.10 gap), but drops from 0.50 -> 0.45 -> 0.40 -> 0.35 -> 0.30 -> 0.25 (below floor)
      const hits = [
        createMockHit({ eventId: 'ev-1', hybridScore: 0.50 }),
        createMockHit({ eventId: 'ev-2', hybridScore: 0.45 }),
        createMockHit({ eventId: 'ev-3', hybridScore: 0.40 }),
        createMockHit({ eventId: 'ev-4', hybridScore: 0.35 }),
        createMockHit({ eventId: 'ev-5', hybridScore: 0.30 }),
        createMockHit({ eventId: 'ev-6', hybridScore: 0.25 }), // 0.25 < 0.30 -> cutoff
        createMockHit({ eventId: 'ev-7', hybridScore: 0.20 }),
      ];

      const result = applySearchAcceptanceGate(hits, {
        isTopical: true,
        limit: 30,
        config: customConfig,
      });

      expect(result.acceptedHits.length).toBe(5);
      expect(result.acceptedHits.map((h) => h.eventId)).toEqual([
        'ev-1',
        'ev-2',
        'ev-3',
        'ev-4',
        'ev-5',
      ]);
      expect(result.hasMoreResults).toBe(false);
    });

    it('returns 0 hits when top 1 score is below minimum threshold and has no strong lexical anchor', () => {
      // Simulates non-existent topic (Negative Control): Top1 is 0.20 < 0.28, lexical is 0
      const hits = [
        createMockHit({ eventId: 'neg-1', hybridScore: 0.2001, lexicalScore: 0.0 }),
        createMockHit({ eventId: 'neg-2', hybridScore: 0.1985, lexicalScore: 0.0 }),
        createMockHit({ eventId: 'neg-3', hybridScore: 0.1970, lexicalScore: 0.0 }),
      ];

      const result = applySearchAcceptanceGate(hits, {
        isTopical: true,
        limit: 30,
        config: customConfig,
      });

      expect(result.acceptedHits.length).toBe(0);
      expect(result.acceptanceApplied).toBe(true);
      expect(result.hasMoreResults).toBe(false);
    });

    it('rescues top 1 if lexical score is >= minTop1LexicalRescue even if hybrid score is lower', () => {
      const hits = [
        createMockHit({ eventId: 'ev-1', hybridScore: 0.24, lexicalScore: 0.50 }), // lexical >= 0.40
        createMockHit({ eventId: 'ev-2', hybridScore: 0.22, lexicalScore: 0.0 }),
      ];

      const result = applySearchAcceptanceGate(hits, {
        isTopical: true,
        limit: 30,
        config: customConfig,
      });

      expect(result.acceptedHits.length).toBe(2);
      expect(result.acceptedHits[0].eventId).toBe('ev-1');
    });

    it('preserves exact ranking order and recalculates 1-based hybridRank', () => {
      const hits = [
        createMockHit({ eventId: 'ev-a', hybridScore: 0.55 }),
        createMockHit({ eventId: 'ev-b', hybridScore: 0.50 }),
        createMockHit({ eventId: 'ev-c', hybridScore: 0.45 }),
      ];

      const result = applySearchAcceptanceGate(hits, {
        isTopical: true,
        limit: 30,
        config: customConfig,
      });

      expect(result.acceptedHits[0].eventId).toBe('ev-a');
      expect(result.acceptedHits[0].hybridRank).toBe(1);
      expect(result.acceptedHits[1].eventId).toBe('ev-b');
      expect(result.acceptedHits[1].hybridRank).toBe(2);
      expect(result.acceptedHits[2].eventId).toBe('ev-c');
      expect(result.acceptedHits[2].hybridRank).toBe(3);
    });

    it('handles empty input gracefully', () => {
      const result = applySearchAcceptanceGate([], {
        isTopical: true,
        limit: 30,
      });

      expect(result.acceptedHits).toEqual([]);
      expect(result.hasMoreResults).toBe(false);
    });
  });
});
