import { describe, it, expect } from 'vitest';
import { resolvePublishedEventTypes } from '@nomaps/domain';

describe('resolvePublishedEventTypes - Event Type Resolution v1', () => {
  // ============================================================================
  // 1. Confirmed Official Mappings
  // ============================================================================
  describe('Confirmed Official Mappings', () => {
    it('maps official_format_tag "カンファレンス" to SESSION', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-001',
        title: 'テストタイトル',
        officialDescription: '説明文',
        officialFormatTags: ['カンファレンス'],
      });
      expect(res.eventTypes).toContain('SESSION');
      const item = res.items.find((i) => i.type === 'SESSION');
      expect(item?.source).toBe('OFFICIAL_FORMAT_TAG');
      expect(item?.field).toBe('official_format_tags');
      expect(item?.matchedText).toBe('カンファレンス');
      expect(item?.ruleId).toBe('OFFICIAL_FORMAT_カンファレンス');
    });

    it('maps official_format_tag "展示" to EXHIBITION', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-002',
        title: 'テスト企画',
        officialDescription: '説明文',
        officialFormatTags: ['展示'],
      });
      expect(res.eventTypes).toContain('EXHIBITION');
      const item = res.items.find((i) => i.type === 'EXHIBITION');
      expect(item?.source).toBe('OFFICIAL_FORMAT_TAG');
      expect(item?.field).toBe('official_format_tags');
      expect(item?.matchedText).toBe('展示');
      expect(item?.ruleId).toBe('OFFICIAL_FORMAT_展示');
    });

    it('does NOT mechanically map official_format_tag "交流" alone to NETWORKING', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-003',
        title: '屋外企画',
        officialDescription: '街中で行われる企画です。',
        officialFormatTags: ['交流'],
      });
      // "交流" tag alone must NOT assign NETWORKING!
      expect(res.eventTypes).not.toContain('NETWORKING');
      expect(res.eventTypes).toEqual(['OTHER']);
    });

    it('assigns NETWORKING to format_tag "交流" when explicit networking source is present', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-003b',
        title: '参加者交流会',
        officialDescription: 'みんなで集まるミートアップです。',
        officialFormatTags: ['交流'],
      });
      expect(res.eventTypes).toContain('NETWORKING');
      const item = res.items.find((i) => i.type === 'NETWORKING');
      expect(item?.source).toBe('SOURCE_RULE');
      expect(item?.ruleId).toBe('SOURCE_RULE_NETWORKING');
    });

    it('maps official_category "CONFERENCE" to SESSION', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-004',
        title: 'テスト企画',
        officialDescription: null,
        officialCategories: ['CONFERENCE'],
      });
      expect(res.eventTypes).toEqual(['SESSION']);
      const item = res.items.find((i) => i.type === 'SESSION');
      expect(item?.source).toBe('OFFICIAL_CATEGORY');
      expect(item?.field).toBe('official_categories');
      expect(item?.matchedText).toBe('CONFERENCE');
      expect(item?.ruleId).toBe('OFFICIAL_CAT_CONFERENCE');
    });

    it('maps official_category "MEET UP" to NETWORKING', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-005',
        title: 'テスト企画',
        officialDescription: null,
        officialCategories: ['MEET UP'],
      });
      expect(res.eventTypes).toEqual(['NETWORKING']);
      const item = res.items.find((i) => i.type === 'NETWORKING');
      expect(item?.source).toBe('OFFICIAL_CATEGORY');
      expect(item?.field).toBe('official_categories');
      expect(item?.matchedText).toBe('MEET UP');
      expect(item?.ruleId).toBe('OFFICIAL_CAT_MEET_UP');
    });

    it('does NOT mechanically map ambiguous tags like "イベント" or "実験"', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-006',
        title: 'あいまいな企画',
        officialDescription: '特別な何かの企画です。',
        officialFormatTags: ['イベント', '実験'],
      });
      expect(res.items.some((i) => i.source === 'OFFICIAL_FORMAT_TAG')).toBe(false);
      expect(res.eventTypes).toEqual(['OTHER']);
    });
  });

  // ============================================================================
  // 2. Real-World Specific Cases (ZUMBA, 親子ライブ, 官民ちゃんぽんないと)
  // ============================================================================
  describe('Specific Event Cases', () => {
    it('resolves ZUMBA to PARTICIPATORY and does NOT assign NETWORKING from "交流" tag', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'dc35937f-139d-4ec7-aca6-8eb4f1a61edd',
        title: '2026 NoMaps WELLNESS ZUMBA',
        officialDescription:
          '『架空の歩行者天国でZUMBAを楽しもう！年齢を問わず誰でも楽しめるZUMBA。出入り自由、見るだけでもOK！音楽に合わせて体を動かし、架空の街を一緒に盛り上げよう！』',
        officialCategories: ['SPORTS', 'WELLNESS'],
        officialFormatTags: ['イベント', '交流'],
        generatedEventTypes: ['PARTICIPATORY'],
      });
      expect(res.eventTypes).toEqual(['PARTICIPATORY']);
      expect(res.eventTypes).not.toContain('NETWORKING');
      const item = res.items.find((i) => i.type === 'PARTICIPATORY');
      expect(item?.field).toBe('title');
      expect(item?.matchedText).toBe('ZUMBA');
    });

    it('resolves 親子ライブ to PARTICIPATORY and does NOT assign NETWORKING from "交流" tag', () => {
      const res = resolvePublishedEventTypes({
        eventId: '05afc154-9fca-4bb2-add5-ffd4aad0befd',
        title: 'WELLNESS×KIDS コラボステージEverZOne HIROKI の親子で楽しむ参加型ライブ',
        officialDescription:
          '子どもから大人まで、初めての方でも楽しめる架空の体験型ライブです。歌ったり踊ったりしながら、親子で一緒に楽しめます。架空のアーティストによる参加型のステージです。',
        officialCategories: ['KIDS', 'WELLNESS'],
        officialFormatTags: ['イベント', '交流'],
        generatedEventTypes: ['PARTICIPATORY'],
      });
      expect(res.eventTypes).toEqual(['PARTICIPATORY']);
      expect(res.eventTypes).not.toContain('NETWORKING');
      const item = res.items.find((i) => i.type === 'PARTICIPATORY');
      expect(item?.source).toBe('SOURCE_RULE');
      expect(item?.field).toBe('title');
      expect(item?.matchedText).toBe('参加型');
    });

    it('resolves 官民ちゃんぽんないと to NETWORKING and does NOT assign SESSION despite "本音トーク"', () => {
      const res = resolvePublishedEventTypes({
        eventId: '4999f76e-36bc-41d7-a484-7cdae06dfc48',
        title: '官民ちゃんぽんないと',
        officialDescription:
          '一夜限りの架空のネットワーキングイベントです。【肩書を外した本音トーク】 所属の垣根を越え、参加者同士がフラットに語り合えます。',
        officialCategories: ['連携事業'],
        officialFormatTags: [],
        generatedEventTypes: ['NETWORKING'],
      });
      expect(res.eventTypes).toEqual(['NETWORKING']);
      expect(res.eventTypes).not.toContain('SESSION');
      const item = res.items.find((i) => i.type === 'NETWORKING');
      expect(item?.source).toBe('SOURCE_RULE');
      expect(item?.matchedText).toBe('ちゃんぽんないと');
    });

    it('resolves NoMaps Meeeeeeeet!! (MEET UP category) to NETWORKING only and does NOT merge SESSION from "セッションで出会った人"', () => {
      const res = resolvePublishedEventTypes({
        eventId: '9a69a7e5-8c2d-422b-8522-45e072cb30dc',
        title: '【9月25日開催】NoMaps Meeeeeeeet!! supported by 株式会社デジタルガレージ',
        officialDescription:
          'ここから新しいつながりが生まれる架空の交流イベントです。立場を問わず、架空の企画の参加者が集まるミートアップです。前のセッションで出会った人と再会したり、初めての人とつながったりできます。',
        officialCategories: ['MEET UP'],
        officialFormatTags: [],
        generatedEventTypes: ['NETWORKING'],
      });
      expect(res.eventTypes).toEqual(['NETWORKING']);
      expect(res.eventTypes).not.toContain('SESSION');
      const item = res.items.find((i) => i.type === 'NETWORKING');
      expect(item?.source).toBe('OFFICIAL_CATEGORY');
      expect(item?.ruleId).toBe('OFFICIAL_CAT_MEET_UP');
    });

    it('resolves "地域について語り合う交流会" to NETWORKING and does not assign SESSION', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-kouryu-01',
        title: '地域について語り合う交流会',
        officialDescription: '市民と行政が集い、ざっくばらんに語り合う交流会です。',
        officialCategories: ['SOCIAL'],
      });
      expect(res.eventTypes).toEqual(['NETWORKING']);
      expect(res.eventTypes).not.toContain('SESSION');
    });

    it('resolves "専門家2名が課題について語るトークセッション" to SESSION', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-session-01',
        title: '未来戦略の展望',
        officialDescription: '専門家2名が課題について語るトークセッションです。',
      });
      expect(res.eventTypes).toEqual(['SESSION']);
      const item = res.items.find((i) => i.type === 'SESSION');
      expect(item?.source).toBe('SOURCE_RULE');
      expect(item?.matchedText).toBe('トークセッション');
    });

    it('resolves "○○について議論するワークショップ" to PARTICIPATORY and does not add SESSION solely based on "議論"', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-workshop-01',
        title: 'デザイン思考ワークショップ',
        officialDescription: '参加者全員で社会課題について議論するワークショップです。',
      });
      expect(res.eventTypes).toEqual(['PARTICIPATORY']);
      expect(res.eventTypes).not.toContain('SESSION');
    });
  });

  // ============================================================================
  // 3. Negative Context Rules (False-Positive Prevention)
  // ============================================================================
  describe('Negative Context Rules (False-Positive Prevention)', () => {
    it('does NOT assign PARTICIPATORY to "起業の実体験を語るセッション"', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-201',
        title: '起業家セッション',
        officialDescription: '起業の実体験を語るセッションです。4人の学生起業家が登壇します。',
      });
      expect(res.eventTypes).toContain('SESSION');
      expect(res.eventTypes).not.toContain('PARTICIPATORY');
    });

    it('does NOT assign PARTICIPATORY to "海外での体験談を紹介"', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-202',
        title: 'グローバルキャリアトークセッション',
        officialDescription: '海外での体験談を紹介し、これからの働き方を語ります。',
      });
      expect(res.eventTypes).toContain('SESSION');
      expect(res.eventTypes).not.toContain('PARTICIPATORY');
    });

    it('does NOT automatically assign NETWORKING to "地域交流について議論するセッション"', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-203',
        title: '地域活性化フォーラム',
        officialDescription: '地域交流について議論するセッションです。',
      });
      expect(res.eventTypes).toContain('SESSION');
      expect(res.eventTypes).not.toContain('NETWORKING');
    });

    it('does NOT automatically assign EXHIBITION to "展示の未来について語るトークセッション"', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-204',
        title: 'アート＆テックトークセッション',
        officialDescription: '展示の未来について語るトークセッションです。',
      });
      expect(res.eventTypes).toContain('SESSION');
      expect(res.eventTypes).not.toContain('EXHIBITION');
    });
  });

  // ============================================================================
  // 4. Real-World Case: Wadaiko Performance without Manual Override
  // ============================================================================
  describe('Real-World Wadaiko Performance without Manual Override', () => {
    it('resolves "架空の高校太鼓部によるスペシャルステージ！" with generated=PARTICIPATORY to OTHER without manual override', () => {
      const res = resolvePublishedEventTypes({
        eventId: '0bf65ac0-b3af-490b-b93f-cd51dd0c3084',
        title: '札幌創成高校太鼓部　和太鼓演奏',
        officialDescription: '架空の高校太鼓部によるスペシャルステージ！',
        officialCategories: ['SPORTS'],
        officialFormatTags: [],
        generatedEventTypes: ['PARTICIPATORY'],
        manualOverridePatch: null, // NO manual override!
      });

      // Evidence gate rejects PARTICIPATORY because no participatory evidence exists in source
      expect(res.rejectedGeneratedTypes.some((r) => r.type === 'PARTICIPATORY')).toBe(true);
      expect(res.eventTypes).toEqual(['OTHER']);
      expect(res.items.some((i) => i.source === 'FALLBACK_OTHER')).toBe(true);
      expect(res.items[0].ruleId).toBe('FALLBACK_NO_TYPES');
    });
  });

  // ============================================================================
  // 5. Multi-Type Combinations & Exclusivity
  // ============================================================================
  describe('Multi-Type Combinations & Exclusivity', () => {
    it('resolves combination of EXHIBITION and PARTICIPATORY', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-301',
        title: 'Deathフェス POP UP in NoMaps 札幌',
        officialDescription: '体験ブースと展示企画を行います。',
        officialFormatTags: ['展示'],
      });
      expect(res.eventTypes).toContain('EXHIBITION');
      expect(res.eventTypes).toContain('PARTICIPATORY');
      expect(res.eventTypes).not.toContain('OTHER');
    });

    it('drops OTHER when concrete types are present', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-302',
        title: '未来セッション',
        officialDescription: '本セッションでは未来を語ります。',
        generatedEventTypes: ['OTHER'],
      });
      expect(res.eventTypes).toEqual(['SESSION']);
      expect(res.eventTypes).not.toContain('OTHER');
    });
  });

  // ============================================================================
  // 6. Manual Override Absolute Priority
  // ============================================================================
  describe('Manual Override Absolute Priority', () => {
    it('strictly respects manual override regardless of source rules or official tags', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-401',
        title: '超大型カンファレンス＆展示会',
        officialDescription: 'セッションと展示ブースがあります。',
        officialFormatTags: ['カンファレンス', '展示'],
        manualOverridePatch: {
          event_types: ['OTHER'],
        },
      });
      expect(res.eventTypes).toEqual(['OTHER']);
      expect(res.items[0].source).toBe('MANUAL_OVERRIDE');
      expect(res.items[0].field).toBe('manual_override');
      expect(res.items[0].ruleId).toBe('MANUAL_OVERRIDE_PATCH');
    });
  });

  // ============================================================================
  // 7. Provenance Consistency Check
  // ============================================================================
  describe('Provenance Consistency', () => {
    it('ensures all concrete types contain non-empty field, matchedText, ruleId, and evidence', () => {
      const res = resolvePublishedEventTypes({
        eventId: 'evt-501',
        title: 'AIカンファレンス＆体験ブース',
        officialDescription: '展示を行います。また参加者同士のミートアップもあります。',
        officialFormatTags: ['カンファレンス'],
      });
      for (const item of res.items) {
        expect(item.evidence).toBeTruthy();
        expect(item.field).toBeTruthy();
        expect(item.ruleId).toBeTruthy();
        if (item.type !== 'OTHER') {
          expect(item.matchedText).toBeTruthy();
        }
      }
    });
  });
});
