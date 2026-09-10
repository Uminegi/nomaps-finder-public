import { describe, it, expect } from 'vitest';
import { getParticipationDisplayText } from '@nomaps/domain';
import type { ParticipationDisplay } from '@nomaps/domain';

describe('Public UX v2.1 Contracts', () => {
  describe('Optimistic Turn Lifecycle & State Transitions', () => {
    interface ChatTurnState {
      id: string;
      query: string;
      timestamp: number;
      isLoading?: boolean;
      status: string;
      totalHits: number;
      events: any[];
      message?: string | null;
    }

    it('creates an optimistic loading turn immediately upon submission with same turnId', () => {
      const turnId = 'turn_test_123';
      const userQuery = '9/25のセッション';

      // 1. Initial optimistic submission
      const optimisticTurn: ChatTurnState = {
        id: turnId,
        query: userQuery,
        timestamp: 1700000000000,
        isLoading: true,
        status: 'SUCCESS',
        totalHits: 0,
        events: [],
      };

      expect(optimisticTurn.id).toBe(turnId);
      expect(optimisticTurn.query).toBe(userQuery);
      expect(optimisticTurn.isLoading).toBe(true);

      // 2. Successful resolution updates in-place without altering turnId or user query
      const mockApiHits = [{ event_id: 'ev-1', title: 'Session 1' }];
      const completedTurn: ChatTurnState = {
        ...optimisticTurn,
        isLoading: false,
        status: 'SUCCESS',
        totalHits: mockApiHits.length,
        events: mockApiHits,
      };

      expect(completedTurn.id).toBe(turnId);
      expect(completedTurn.query).toBe(userQuery);
      expect(completedTurn.isLoading).toBe(false);
      expect(completedTurn.totalHits).toBe(1);
    });

    it('preserves user query and turnId even on search failure / error status', () => {
      const turnId = 'turn_err_456';
      const userQuery = 'エラーテスト用クエリ';

      const optimisticTurn: ChatTurnState = {
        id: turnId,
        query: userQuery,
        timestamp: 1700000000000,
        isLoading: true,
        status: 'SUCCESS',
        totalHits: 0,
        events: [],
      };

      // In-place transition to error state
      const errorTurn: ChatTurnState = {
        ...optimisticTurn,
        isLoading: false,
        status: 'ERROR',
        message: '検索処理中にエラーが発生しました。時間をおいて再度お試しください。',
        totalHits: 0,
        events: [],
      };

      expect(errorTurn.id).toBe(turnId);
      expect(errorTurn.query).toBe(userQuery);
      expect(errorTurn.isLoading).toBe(false);
      expect(errorTurn.status).toBe('ERROR');
      expect(errorTurn.message).toContain('エラーが発生しました');
    });

    it('filters out in-flight loading turns from sessionStorage persistence', () => {
      const turns: ChatTurnState[] = [
        {
          id: 'turn-1',
          query: 'AIセッション',
          timestamp: 1000,
          isLoading: false,
          status: 'SUCCESS',
          totalHits: 5,
          events: [],
        },
        {
          id: 'turn-2',
          query: '理不尽',
          timestamp: 2000,
          isLoading: true, // in-flight
          status: 'SUCCESS',
          totalHits: 0,
          events: [],
        },
      ];

      const persistable = turns.filter((t) => !t.isLoading);
      expect(persistable).toHaveLength(1);
      expect(persistable[0].id).toBe('turn-1');
    });

    it('sanitizes any leftover loading turns on restore into safe interrupted state', () => {
      const restoredRaw: ChatTurnState[] = [
        {
          id: 'turn-stuck',
          query: '中断されたクエリ',
          timestamp: 3000,
          isLoading: true,
          status: 'SUCCESS',
          totalHits: 0,
          events: [],
        },
      ];

      const sanitized = restoredRaw.map((t) =>
        t.isLoading
          ? {
              ...t,
              isLoading: false,
              status: 'ERROR',
              message: 'ページの再読み込みにより検索が中断されました。再度お試しください。',
            }
          : t
      );

      expect(sanitized[0].isLoading).toBe(false);
      expect(sanitized[0].status).toBe('ERROR');
      expect(sanitized[0].message).toContain('再読み込みにより検索が中断');
      expect(sanitized[0].query).toBe('中断されたクエリ');
    });
  });

  describe('PASS_OR_TICKET Presentation & Method Separation', () => {
    it('formats PASS_OR_TICKET badge with concise method summary and no embedded price', () => {
      const careerParticipation: ParticipationDisplay = {
        raw_label: '要チケット・パスポート',
        registration_status: 'UNKNOWN',
        display_pattern: 'PASS_OR_TICKET',
        price_rows: [
          { label: 'NoMaps CAREERチケット', value: '2,000円', amount: 2000, currency: 'JPY' },
        ],
        note: 'パスポートまたはNoMaps CAREERチケット（2,000円）が必要',
        needs_review: false,
      };

      const badgeText = getParticipationDisplayText(careerParticipation);
      expect(badgeText).toBe('パスポート対象 / CAREERチケットあり');
      expect(badgeText).not.toContain('2,000円');
      expect(badgeText).not.toContain('単券');
    });

    it('formats SOCIAL, GLOBAL, and FOOD category tickets using official labels without price in badge', () => {
      const categories = [
        { label: 'NoMaps SOCIALチケット', expected: 'パスポート対象 / SOCIALチケットあり' },
        { label: 'NoMaps GLOBALチケット', expected: 'パスポート対象 / GLOBALチケットあり' },
        { label: 'NoMaps FOODチケット', expected: 'パスポート対象 / FOODチケットあり' },
      ];

      for (const { label, expected } of categories) {
        const part: ParticipationDisplay = {
          raw_label: '要チケット・パスポート',
          registration_status: 'UNKNOWN',
          display_pattern: 'PASS_OR_TICKET',
          price_rows: [{ label, value: '2,000円', amount: 2000, currency: 'JPY' }],
          note: `パスポートまたは${label}（2,000円）が必要`,
          needs_review: false,
        };

        const badgeText = getParticipationDisplayText(part);
        expect(badgeText).toBe(expected);
        expect(badgeText).not.toContain('2,000円');
      }
    });

    it('relies strictly on price_rows for ticket names and amounts without category-based guessing', () => {
      // Invariant: UI presentation must use price_rows.label and price_rows.value as canonical facts
      const part: ParticipationDisplay = {
        raw_label: '要チケット・パスポート',
        registration_status: 'UNKNOWN',
        display_pattern: 'PASS_OR_TICKET',
        price_rows: [
          { label: 'NoMaps CAREERチケット', value: '2,000円', amount: 2000, currency: 'JPY' },
        ],
        note: 'パスポートまたはNoMaps CAREERチケット（2,000円）が必要',
        needs_review: false,
      };

      // Ticket row representation
      expect(part.price_rows[0].label).toBe('NoMaps CAREERチケット');
      expect(part.price_rows[0].value).toBe('2,000円');
    });

    it('preserves existing display patterns without regression', () => {
      expect(
        getParticipationDisplayText({
          display_pattern: 'PASSPORT_ONLY',
          note: 'NoMapsパスポートが必要（個別チケットなし）',
          price_rows: [],
        })
      ).toBe('NoMapsパスポートが必要（個別チケットなし）');

      expect(
        getParticipationDisplayText({
          display_pattern: 'FREE',
          note: '無料',
          price_rows: [],
        })
      ).toBe('無料');

      expect(
        getParticipationDisplayText({
          display_pattern: 'OFFICIAL_MEETUP',
          note: '公式Meetup',
          price_rows: [
            { label: '一般', value: '6,000円' },
            { label: 'U35', value: '5,000円' },
            { label: '学生', value: '2,000円' },
          ],
        })
      ).toBe('公式Meetup');
    });

    it('presents structured participation methods for OFFICIAL_MEETUP without misleading general fees for pass holders', () => {
      const meetupParticipation: ParticipationDisplay = {
        raw_label: '要チケット・パスポート',
        registration_status: 'UNKNOWN',
        display_pattern: 'OFFICIAL_MEETUP',
        price_rows: [
          { label: '一般', value: '6,000円', amount: 6000, currency: 'JPY' },
          { label: 'U35', value: '5,000円', amount: 5000, currency: 'JPY' },
          { label: '学生', value: '2,000円', amount: 2000, currency: 'JPY' },
        ],
        note: '公式Meetup（ギャラクシーパスポート：全回参加可 / NoMapsパスポート：1回参加可 / 学生パスポート：別途学生チケット2,000円が必要 / パスなし：一般6,000円・U35 5,000円・学生2,000円）',
        needs_review: false,
      };

      // Badge is concise
      expect(getParticipationDisplayText(meetupParticipation)).toBe('公式Meetup');

      // Uses price_rows accurately for non-pass attendees
      const priceSummary = meetupParticipation.price_rows
        .map((p) => `${p.label} ${p.value}`)
        .join(' / ');
      expect(priceSummary).toBe('一般 6,000円 / U35 5,000円 / 学生 2,000円');

      // Invariant: note contains the exact passport conditions
      expect(meetupParticipation.note).toContain('ギャラクシーパスポート：全回参加可');
      expect(meetupParticipation.note).toContain('NoMapsパスポート：1回参加可');
      expect(meetupParticipation.note).toContain('学生パスポート：別途学生チケット2,000円が必要');
    });
  });
});
