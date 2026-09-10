import { describe, it, expect } from 'vitest';
import {
  resolveNormalizedParticipation,
  getParticipationDisplayText,
  isParticipationFactEqual,
  type NormalizedParticipation,
  type ExistingParticipationDbState,
} from '@nomaps/domain';

describe('Participation Resolver (packages/domain)', () => {
  describe('Rule 1: Exact "無料" (59 events)', () => {
    it('classifies as FREE / NOT_REQUIRED when explicit "事前申込不要" is in official description', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '無料',
        title: '暮らしの主体性を取り戻す旅へ',
        officialDescription: '※ 参加無料、事前申込不要 当日会場に直接お越しください',
      });

      expect(res.display_pattern).toBe('FREE');
      expect(res.registration_status).toBe('NOT_REQUIRED');
      expect(res.price_rows).toEqual([]);
      expect(res.note).toBe('無料（申込不要）');
      expect(res.rule_id).toBe('RULE_FREE_EXPLICIT_NO_REG');
      expect(res.needs_review).toBe(false);
      expect(getParticipationDisplayText(res)).toBe('無料（申込不要）');
    });

    it('classifies as FREE_REGISTRATION / REQUIRED when explicit audience registration is required in description', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '無料',
        title: '生産者「想い」のピッチコンテスト',
        officialDescription: '▼こちらの観覧には事前申込が必要です（無料 / 定員30名）\n申込はこちら',
      });

      expect(res.display_pattern).toBe('FREE_REGISTRATION');
      expect(res.registration_status).toBe('REQUIRED');
      expect(res.price_rows).toEqual([]);
      expect(res.note).toBe('無料（要事前申込）');
      expect(res.rule_id).toBe('RULE_FREE_EXPLICIT_REQUIRES_REG');
      expect(res.needs_review).toBe(false);
      expect(getParticipationDisplayText(res)).toBe('無料（要事前申込）');
    });

    it('classifies as FREE / UNKNOWN when registration condition is unstated (NEVER fabricates NOT_REQUIRED)', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '無料',
        title: '一般セッション',
        officialDescription: '北海道の未来について語り合います。',
      });

      expect(res.display_pattern).toBe('FREE');
      expect(res.registration_status).toBe('UNKNOWN');
      expect(res.price_rows).toEqual([]);
      expect(res.note).toBe('無料');
      expect(res.rule_id).toBe('RULE_FREE_REG_UNSTATED');
      expect(res.needs_review).toBe(false);
      expect(getParticipationDisplayText(res)).toBe('無料');
    });

    it('does NOT misclassify speaker/corporate recruitment as audience required registration (カラオケ選手権 case)', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '無料',
        title: '企業対抗カラオケ選手権 in NoMaps2026',
        officialDescription:
          '企業と企業が競い合う新感覚カラオケバトル！\n企画詳細・参加メニュー・問い合わせ先資料はこちら\nお申込みはこちら',
      });

      // Attendance registration is unstated -> falls back safely to UNKNOWN, not FREE_REGISTRATION
      expect(res.display_pattern).toBe('FREE');
      expect(res.registration_status).toBe('UNKNOWN');
      expect(res.rule_id).toBe('RULE_FREE_REG_UNSTATED');
    });
  });

  describe('Rule 2: Exact "要チケット・パスポート" with Ticket Policy v2 (57 events)', () => {
    it('classifies CONFERENCE as PASSPORT_ONLY / UNKNOWN (no separate tickets sold)', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: 'ひろゆきさん、私たちの未来はどうなるの？',
        officialDescription: 'AI前提社会で仕掛ける、私たちの未来のビジネスプラン',
        officialCategories: ['CONFERENCE'],
      });

      expect(res.display_pattern).toBe('PASSPORT_ONLY');
      expect(res.registration_status).toBe('UNKNOWN');
      expect(res.price_rows).toEqual([]);
      expect(res.note).toBe('NoMapsパスポートが必要（個別チケットなし）');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_PASSPORT_ONLY');
      expect(res.rule_version).toBe(2);
      expect(res.needs_review).toBe(false);
      expect(getParticipationDisplayText(res)).toBe('NoMapsパスポートが必要（個別チケットなし）');
    });

    it('classifies multi-category sessions with CONFERENCE (e.g. CONFERENCE + SOCIAL) as PASSPORT_ONLY', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: 'NoMaps SOCIAL Presents エネルギー貧困を 北海道から動かす',
        officialDescription: '福祉・住まい・エネルギーを繋ぎ、暮らしを支える仕組みを実装する',
        officialCategories: ['CONFERENCE', 'SOCIAL'],
      });

      expect(res.display_pattern).toBe('PASSPORT_ONLY');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_PASSPORT_ONLY');
      expect(res.rule_version).toBe(2);
    });

    it('classifies non-separate-ticket categories (e.g. GOVERNMENT, STARTUP) as PASSPORT_ONLY', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: '官民連携の舞台裏～私たちの共創ロードマップ～',
        officialDescription: '行政と民間の共創事例について語ります。',
        officialCategories: ['GOVERNMENT'],
      });

      expect(res.display_pattern).toBe('PASSPORT_ONLY');
      expect(res.registration_status).toBe('UNKNOWN');
      expect(res.price_rows).toEqual([]);
      expect(res.note).toBe('NoMapsパスポートが必要（個別チケットなし）');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_PASSPORT_ONLY');
      expect(res.rule_version).toBe(2);
    });

    it('classifies SOCIAL category as PASS_OR_TICKET + NoMaps SOCIALチケット 2,000円', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: 'バスク州×札幌市 〜バスクに学ぶ、札幌の未来戦略〜',
        officialDescription: '札幌の未来戦略を議論します。',
        officialCategories: ['SOCIAL'],
      });

      expect(res.display_pattern).toBe('PASS_OR_TICKET');
      expect(res.registration_status).toBe('UNKNOWN');
      expect(res.price_rows).toEqual([
        { label: 'NoMaps SOCIALチケット', value: '2,000円', amount: 2000, currency: 'JPY' },
      ]);
      expect(res.note).toBe('パスポートまたはNoMaps SOCIALチケット（2,000円）が必要');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_PASS_OR_TICKET');
      expect(res.rule_version).toBe(2);
      expect(getParticipationDisplayText(res)).toBe('パスポートまたはSOCIALチケット（2,000円）');
    });

    it('classifies CAREER category as PASS_OR_TICKET + NoMaps CAREERチケット 2,000円', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: '越境人材〜個人の成長と組織の変革〜',
        officialCategories: ['CAREER'],
      });

      expect(res.display_pattern).toBe('PASS_OR_TICKET');
      expect(res.price_rows).toEqual([
        { label: 'NoMaps CAREERチケット', value: '2,000円', amount: 2000, currency: 'JPY' },
      ]);
      expect(res.note).toBe('パスポートまたはNoMaps CAREERチケット（2,000円）が必要');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_PASS_OR_TICKET');
      expect(getParticipationDisplayText(res)).toBe('パスポートまたはCAREERチケット（2,000円）');
    });

    it('classifies GLOBAL category as PASS_OR_TICKET + NoMaps GLOBALチケット 2,000円', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: '北海道とアジアは、もっと近くなれる。',
        officialCategories: ['GLOBAL'],
      });

      expect(res.display_pattern).toBe('PASS_OR_TICKET');
      expect(res.price_rows).toEqual([
        { label: 'NoMaps GLOBALチケット', value: '2,000円', amount: 2000, currency: 'JPY' },
      ]);
      expect(res.note).toBe('パスポートまたはNoMaps GLOBALチケット（2,000円）が必要');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_PASS_OR_TICKET');
      expect(getParticipationDisplayText(res)).toBe('パスポートまたはGLOBALチケット（2,000円）');
    });

    it('classifies FOOD category as PASS_OR_TICKET + NoMaps FOODチケット 2,000円', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: 'なぜ日本の食産業は、世界に勝てないのか',
        officialCategories: ['FOOD'],
      });

      expect(res.display_pattern).toBe('PASS_OR_TICKET');
      expect(res.price_rows).toEqual([
        { label: 'NoMaps FOODチケット', value: '2,000円', amount: 2000, currency: 'JPY' },
      ]);
      expect(res.note).toBe('パスポートまたはNoMaps FOODチケット（2,000円）が必要');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_PASS_OR_TICKET');
      expect(getParticipationDisplayText(res)).toBe('パスポートまたはFOODチケット（2,000円）');
    });

    it('never generates generic "単券" label in any price_rows or notes', () => {
      const testCategories = [['SOCIAL'], ['CAREER'], ['GLOBAL'], ['FOOD']];
      for (const cat of testCategories) {
        const res = resolveNormalizedParticipation({
          participationRaw: '要チケット・パスポート',
          title: `Test ${cat[0]} event`,
          officialCategories: cat,
        });
        for (const row of res.price_rows) {
          expect(row.label).not.toBe('単券');
          expect(row.label).not.toContain('単券');
        }
        expect(res.note).not.toContain('単券');
        expect(getParticipationDisplayText(res)).not.toContain('単券');
      }
    });

    it('classifies MEET UP category as OFFICIAL_MEETUP + 3 price tiers + comprehensive passport conditions note', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: '【9月25日開催】NoMaps Meeeeeeeet!! supported by 株式会社デジタルガレージ',
        officialDescription: 'NoMaps公式ミートアップ。交流を楽しみましょう。',
        officialCategories: ['MEET UP'],
      });

      expect(res.display_pattern).toBe('OFFICIAL_MEETUP');
      expect(res.registration_status).toBe('UNKNOWN');
      expect(res.price_rows).toEqual([
        { label: '一般', value: '6,000円', amount: 6000, currency: 'JPY' },
        { label: 'U35', value: '5,000円', amount: 5000, currency: 'JPY' },
        { label: '学生', value: '2,000円', amount: 2000, currency: 'JPY' },
      ]);
      expect(res.note).toContain('ギャラクシーパスポート：全回参加可');
      expect(res.note).toContain('NoMapsパスポート：1回参加可');
      expect(res.note).toContain('学生パスポート：別途学生チケット2,000円が必要');
      expect(res.note).toContain('パスなし：一般6,000円・U35 5,000円・学生2,000円');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_OFFICIAL_MEETUP');
      expect(res.rule_version).toBe(2);
      expect(getParticipationDisplayText(res)).toBe(
        '公式Meetup（一般 6,000円 / U35 5,000円 / 学生 2,000円 ※パス種別に応じた適用あり）'
      );
    });

    it('preserves REQUIRED registration_status when explicit audience registration is in description', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: '特別ワークショップ',
        officialDescription: '参加には事前申込が必要です。パスポート持参の上ご参加ください。',
        officialCategories: ['CONFERENCE'],
      });

      expect(res.display_pattern).toBe('PASSPORT_ONLY');
      expect(res.registration_status).toBe('REQUIRED');
    });

    it('NEVER uses title string heuristics to fabricate OFFICIAL_MEETUP if category is not MEET UP', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '要チケット・パスポート',
        title: '”働く”のリアルを知る〜大学1・2年生のための社会人ミートアップ〜',
        officialCategories: ['STUDENTS'],
      });

      // STUDENTS category -> PASSPORT_ONLY, NOT OFFICIAL_MEETUP
      expect(res.display_pattern).toBe('PASSPORT_ONLY');
      expect(res.rule_id).toBe('RULE_TICKET_POLICY_PASSPORT_ONLY');
    });
  });

  describe('Rule 3: Mixed Municipal Free (2 events)', () => {
    it('classifies as PARTIAL_REGISTRATION / PARTIAL', () => {
      const res = resolveNormalizedParticipation({
        participationRaw:
          '■ 市町村職員の方：無料（※別途ご案内する研修申込が必要です）　  ■ その他の方：要チケット・パスポート',
        title: '自治体における生成AI活用の現在地',
        officialDescription: '生成AIが進化するなか...',
      });

      expect(res.display_pattern).toBe('PARTIAL_REGISTRATION');
      expect(res.registration_status).toBe('PARTIAL');
      expect(res.price_rows).toEqual([]);
      expect(res.note).toBe(
        '市町村職員：無料（要研修申込） / その他：要チケット・パスポート'
      );
      expect(res.rule_id).toBe('RULE_PARTIAL_MUNICIPAL_FREE');
      expect(res.needs_review).toBe(false);
    });
  });

  describe('Rule 4: Explicit Paid Ticket (1 event)', () => {
    it('extracts structured price row and marks as SPECIAL', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '前売りチケット ¥3,000 (Peatixにて販売)',
        title: 'SECRET ART BASE in NoMaps',
        officialDescription: '表現者が交差し、カルチャーが生まれる夜...',
      });

      expect(res.display_pattern).toBe('SPECIAL');
      expect(res.registration_status).toBe('REQUIRED');
      expect(res.price_rows).toEqual([
        {
          label: '前売りチケット',
          value: '¥3,000',
          amount: 3000,
          currency: 'JPY',
        },
      ]);
      expect(res.note).toBe('前売りチケット ¥3,000 (Peatixにて販売)');
      expect(res.rule_id).toBe('RULE_EXPLICIT_PAID_TICKET');
      expect(res.needs_review).toBe(false);
      expect(getParticipationDisplayText(res)).toBe('前売りチケット ¥3,000');
    });
  });

  describe('Rule 5: Age restriction & registration (2 events)', () => {
    it('marks as UNKNOWN display_pattern with needs_review: true due to unverified price', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '原則18歳以上、要申込',
        title: 'ASICSプロギング体験',
        officialDescription: 'ジョギングとゴミ拾い...',
      });

      expect(res.display_pattern).toBe('UNKNOWN');
      expect(res.registration_status).toBe('REQUIRED');
      expect(res.needs_review).toBe(true);
      expect(res.rule_id).toBe('RULE_AGE_LIMIT_REGISTRATION');
    });
  });

  describe('Rule 6: Registration or external link only (9 events)', () => {
    it.each([
      ['別途申込必要'],
      ['フォームより申込'],
      ['参加フォームより申込'],
      ['Peatixイベントページより事前申し込み'],
      ['別途申込が必要(ページ内のリンクよりお申込ください)'],
      ['https://teket.jp/5114/74903'],
      ['要事前申し込み、詳細は【PLAY THE DANCE LIFE（公式LINE）】から！'],
    ])('marks "%s" as UNKNOWN display_pattern with needs_review: true', (raw) => {
      const res = resolveNormalizedParticipation({
        participationRaw: raw,
        title: '連携イベント',
        officialDescription: '詳細はこちら...',
      });

      expect(res.display_pattern).toBe('UNKNOWN');
      expect(res.registration_status).toBe('REQUIRED');
      expect(res.needs_review).toBe(true);
      expect(res.rule_id).toBe('RULE_EXTERNAL_REGISTRATION_ONLY');
    });
  });

  describe('Rule 7: Explicit "その他" (7 events)', () => {
    it('marks as UNKNOWN / UNKNOWN with needs_review: true', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: 'その他',
        title: '官民共創合宿',
        officialDescription: '合宿イベント...',
      });

      expect(res.display_pattern).toBe('UNKNOWN');
      expect(res.registration_status).toBe('UNKNOWN');
      expect(res.needs_review).toBe(true);
      expect(res.rule_id).toBe('RULE_EXPLICIT_OTHER');
    });
  });

  describe('Fallback: Unknown raw value', () => {
    it('falls back safely to UNKNOWN / UNKNOWN with needs_review: true', () => {
      const res = resolveNormalizedParticipation({
        participationRaw: '謎の参加条件ABC',
        title: '未確認イベント',
      });

      expect(res.display_pattern).toBe('UNKNOWN');
      expect(res.registration_status).toBe('UNKNOWN');
      expect(res.needs_review).toBe(true);
      expect(res.rule_id).toBe('RULE_SAFE_FALLBACK');
    });
  });

  describe('DB Idempotency & Equality Check (isParticipationFactEqual)', () => {
    const canonicalNormalized: NormalizedParticipation = {
      registration_status: 'NOT_REQUIRED',
      display_pattern: 'FREE',
      price_rows: [],
      note: '無料（申込不要）',
      rule_id: 'RULE_FREE_EXPLICIT_NO_REG',
      rule_version: 1,
      needs_review: false,
    };

    it('returns true (update不要 / idempotent no-op) when DB state already matches normalized resolver result', () => {
      // snake_case DB state
      const dbStateSnake: ExistingParticipationDbState = {
        registration_status: 'NOT_REQUIRED',
        display_pattern: 'FREE',
        price_rows: [],
        note: '無料（申込不要）',
        rule_id: 'RULE_FREE_EXPLICIT_NO_REG',
        rule_version: 1,
        needs_review: false,
      };
      expect(isParticipationFactEqual(dbStateSnake, canonicalNormalized)).toBe(true);

      // camelCase DB state (as returned by Drizzle ORM select)
      const dbStateCamel: ExistingParticipationDbState = {
        registrationStatus: 'NOT_REQUIRED',
        displayPattern: 'FREE',
        priceRows: [],
        note: '無料（申込不要）',
        ruleId: 'RULE_FREE_EXPLICIT_NO_REG',
        ruleVersion: 1,
        needsReview: false,
      };
      expect(isParticipationFactEqual(dbStateCamel, canonicalNormalized)).toBe(true);
    });

    it('returns false (update必要) when DB state has legacy UNKNOWN or different fields', () => {
      // Legacy un-backfilled state in DB
      const legacyDbState: ExistingParticipationDbState = {
        registration_status: 'UNKNOWN',
        display_pattern: 'UNKNOWN',
        price_rows: [],
        note: null,
        rule_id: null,
        rule_version: null,
        needs_review: true,
      };
      expect(isParticipationFactEqual(legacyDbState, canonicalNormalized)).toBe(false);
    });

    it('returns false when registration_status differs', () => {
      const dbState: ExistingParticipationDbState = {
        registration_status: 'REQUIRED', // differs
        display_pattern: 'FREE',
        price_rows: [],
        note: '無料（申込不要）',
        rule_id: 'RULE_FREE_EXPLICIT_NO_REG',
        rule_version: 1,
        needs_review: false,
      };
      expect(isParticipationFactEqual(dbState, canonicalNormalized)).toBe(false);
    });

    it('returns false when display_pattern differs', () => {
      const dbState: ExistingParticipationDbState = {
        registration_status: 'NOT_REQUIRED',
        display_pattern: 'PASS_OR_TICKET', // differs
        price_rows: [],
        note: '無料（申込不要）',
        rule_id: 'RULE_FREE_EXPLICIT_NO_REG',
        rule_version: 1,
        needs_review: false,
      };
      expect(isParticipationFactEqual(dbState, canonicalNormalized)).toBe(false);
    });

    it('returns false when note differs', () => {
      const dbState: ExistingParticipationDbState = {
        registration_status: 'NOT_REQUIRED',
        display_pattern: 'FREE',
        price_rows: [],
        note: '無料（旧ノート）', // differs
        rule_id: 'RULE_FREE_EXPLICIT_NO_REG',
        rule_version: 1,
        needs_review: false,
      };
      expect(isParticipationFactEqual(dbState, canonicalNormalized)).toBe(false);
    });

    it('returns false when rule_id or rule_version differs', () => {
      const diffRule: ExistingParticipationDbState = {
        registration_status: 'NOT_REQUIRED',
        display_pattern: 'FREE',
        price_rows: [],
        note: '無料（申込不要）',
        rule_id: 'RULE_OLD_VERSION', // differs
        rule_version: 1,
        needs_review: false,
      };
      expect(isParticipationFactEqual(diffRule, canonicalNormalized)).toBe(false);

      const diffVer: ExistingParticipationDbState = {
        registration_status: 'NOT_REQUIRED',
        display_pattern: 'FREE',
        price_rows: [],
        note: '無料（申込不要）',
        rule_id: 'RULE_FREE_EXPLICIT_NO_REG',
        rule_version: 2, // differs
        needs_review: false,
      };
      expect(isParticipationFactEqual(diffVer, canonicalNormalized)).toBe(false);
    });

    it('returns false when needs_review differs', () => {
      const dbState: ExistingParticipationDbState = {
        registration_status: 'NOT_REQUIRED',
        display_pattern: 'FREE',
        price_rows: [],
        note: '無料（申込不要）',
        rule_id: 'RULE_FREE_EXPLICIT_NO_REG',
        rule_version: 1,
        needs_review: true, // differs
      };
      expect(isParticipationFactEqual(dbState, canonicalNormalized)).toBe(false);
    });

    it('handles price_rows comparison accurately for special paid events', () => {
      const paidNormalized: NormalizedParticipation = {
        registration_status: 'REQUIRED',
        display_pattern: 'SPECIAL',
        price_rows: [
          {
            label: '前売りチケット',
            value: '¥3,000',
            amount: 3000,
            currency: 'JPY',
          },
        ],
        note: '前売りチケット ¥3,000 (Peatixにて販売)',
        rule_id: 'RULE_EXPLICIT_PAID_TICKET',
        rule_version: 1,
        needs_review: false,
      };

      const matchedDbState: ExistingParticipationDbState = {
        registration_status: 'REQUIRED',
        display_pattern: 'SPECIAL',
        price_rows: [
          {
            label: '前売りチケット',
            value: '¥3,000',
            amount: 3000,
            currency: 'JPY',
          },
        ],
        note: '前売りチケット ¥3,000 (Peatixにて販売)',
        rule_id: 'RULE_EXPLICIT_PAID_TICKET',
        rule_version: 1,
        needs_review: false,
      };
      expect(isParticipationFactEqual(matchedDbState, paidNormalized)).toBe(true);

      const diffPriceDbState: ExistingParticipationDbState = {
        ...matchedDbState,
        price_rows: [
          {
            label: '当日チケット',
            value: '¥3,500',
            amount: 3500,
            currency: 'JPY',
          },
        ],
      };
      expect(isParticipationFactEqual(diffPriceDbState, paidNormalized)).toBe(false);
    });
  });
});

