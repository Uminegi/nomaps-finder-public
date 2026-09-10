import type { EventType } from './index';

export type ResolutionSource =
  | 'MANUAL_OVERRIDE'
  | 'OFFICIAL_FORMAT_TAG'
  | 'OFFICIAL_CATEGORY'
  | 'SOURCE_RULE'
  | 'GENERATED_VALIDATED'
  | 'FALLBACK_OTHER';

export interface EventTypeResolutionItem {
  type: EventType;
  source: ResolutionSource;
  evidence: string;
  field?:
    | 'manual_override'
    | 'official_format_tags'
    | 'official_categories'
    | 'title'
    | 'official_description'
    | 'generated_fallback';
  matchedText?: string;
  ruleId?: string;
}

export interface RejectedGeneratedType {
  type: EventType;
  reason: string;
}

export interface EventTypeResolutionResult {
  eventTypes: EventType[];
  items: EventTypeResolutionItem[];
  rejectedGeneratedTypes: RejectedGeneratedType[];
}

export interface EventTypeResolutionInput {
  eventId: string;
  title: string;
  officialDescription: string | null;
  officialCategories?: string[];
  officialFormatTags?: string[];
  generatedEventTypes?: EventType[];
  manualOverridePatch?: { event_types?: EventType[] } | null;
}

// -----------------------------------------------------------------------------
// Negative Exclusion Patterns (Prevent False Positives)
// -----------------------------------------------------------------------------
const NEGATIVE_PARTICIPATORY_PATTERN =
  /(?:実体験|体験談|体験を語る|体験から学ぶ|体験をもとに|体験を共有|体験を振り返る|体験に基づく|体験の共有|貴重な体験)/;

const NEGATIVE_NETWORKING_PATTERN =
  /(?:交流について議論|地域交流を考える|交流の場づくり|国際交流の推進|交流人口|世代間交流の課題|交流の意義|交流の促進|交流を考える|交流のあり方|交流を促進)/;

const NEGATIVE_EXHIBITION_PATTERN =
  /(?:展示について語る|展示手法|展示の未来|展示を見学|展示会ビジネス|展示関連|展示を考える|展示のあり方)/;

const NEGATIVE_SESSION_PATTERN =
  /(?:本音トーク|トークについて研究|議論するワークショップ|議論する体験|語り合う交流会|語り合うネットワーキング|フリートーク|セッションで出会)/;

// -----------------------------------------------------------------------------
// Positive Source Rule Patterns (Strict format identifiers)
// -----------------------------------------------------------------------------
const POSITIVE_SESSION_PATTERN =
  /(?:本セッション|セッション|トークセッション|クロストーク|トークイベント|トークショー|ライブトーク|キーノートトーク|レジェンドトーク|カンファレンス|パネルディスカッション|基調講演|講演|シンポジウム|フォーラム|講義|対談|ピッチコンテスト|ピッチアリーナ|成果報告会|特別講座)/;

const POSITIVE_PARTICIPATORY_PATTERN =
  /(?:体験ブース|体験会|体験コーナー|ワークショップ|実際に体験|直接体験|参加型|お試し|試し履き|体験できます|体験を行います|体験していただけます|体験できる|体験！|体験する|手拍子|大運動会|ティラノサウルスレース|プロギング体験)/;

const POSITIVE_EXHIBITION_PATTERN =
  /(?:【展示企画】|展示ブース|展示・解説|展示コーナー|展示します|展示を行います|展示企画|ギャラリー|展覧会|POP UP|ポップアップ|写真展|作品展示|パネル展示|標本|見本市|マルシェ|クリエイティブマーケット)/;

const POSITIVE_NETWORKING_PATTERN =
  /(?:交流会|ミートアップ|懇親会|ネットワーキング|名刺交換会|懇談会|アフターパーティ|交流ブース|マッチングの場|ちゃんぽんないと)/;

// -----------------------------------------------------------------------------
// Evidence Gate Patterns (for LLM Generated Fallback)
// -----------------------------------------------------------------------------
const EVIDENCE_GATE_PATTERNS: Record<EventType, RegExp | null> = {
  SESSION:
    /(?:セッション|トークセッション|クロストーク|トークイベント|トークショー|ライブトーク|キーノートトーク|レジェンドトーク|講演|対談|講義|ディスカッション|シンポジウム|フォーラム|ピッチ|発表|報告会|講座|カンファレンス|登壇|登壇者|パネリスト|パネラー|講師|ゲスト|モデレーター|進行役|進行|キーノート|語り尽く|語ります|語る|話せる|話します|対話|スピーチ|議論します|議論する)/,
  PARTICIPATORY:
    /(?:体験|ワークショップ|参加型|実際に|手を動かす|プレイ|ゲーム|試乗|試着|試し|遊ぼう|楽しもう|カラオケ|ZUMBA|ズンバ|レース|運動会|大縄跳び|クイズ|飛ばそう|作戦)/,
  EXHIBITION:
    /(?:展示|ブース|ギャラリー|展覧|POP UP|ポップアップ|見学|標本|模型|パネル|おもちゃ|マルシェ|見本市|マーケット|ポスター)/,
  NETWORKING:
    /(?:交流会|ミートアップ|懇親|ネットワーキング|アフターパーティ|名刺交換|マッチング|合宿|ちゃんぽんないと|ごちゃまぜランチ|つながる交流|交流イベント|交流ブース)/,
  OTHER: null,
};

/**
 * Resolves final Published Event Types through a multi-tier deterministic pipeline:
 * 1. Manual Override (Absolute priority)
 * 2. Confirmed Official Mapping (official_format_tags & official_categories)
 *    - Note: format_tag '交流' is explicitly NOT mapped to NETWORKING as it is too broad.
 * 3. Deterministic Source Rules (Positive title/description patterns minus negative context)
 * 4. LLM Generated Event Types (Evidence-Gated Fallback)
 * 5. Default Fallback to ['OTHER']
 *
 * Exclusivity rule: 'OTHER' cannot coexist with concrete event types.
 */
export function resolvePublishedEventTypes(
  input: EventTypeResolutionInput
): EventTypeResolutionResult {
  const {
    title,
    officialDescription,
    officialCategories = [],
    officialFormatTags = [],
    generatedEventTypes = [],
    manualOverridePatch,
  } = input;

  // 1. Manual Override takes ultimate precedence
  if (manualOverridePatch?.event_types && manualOverridePatch.event_types.length > 0) {
    return {
      eventTypes: manualOverridePatch.event_types,
      items: manualOverridePatch.event_types.map((t) => ({
        type: t,
        source: 'MANUAL_OVERRIDE',
        evidence: `manual_override:${t}`,
        field: 'manual_override',
        matchedText: t,
        ruleId: 'MANUAL_OVERRIDE_PATCH',
      })),
      rejectedGeneratedTypes: [],
    };
  }

  const items: EventTypeResolutionItem[] = [];
  const rejectedGeneratedTypes: RejectedGeneratedType[] = [];
  const addedTypes = new Set<EventType>();

  // Helper to add unique type
  function addType(
    type: EventType,
    source: ResolutionSource,
    evidence: string,
    field: EventTypeResolutionItem['field'],
    matchedText: string,
    ruleId: string
  ) {
    if (!addedTypes.has(type)) {
      addedTypes.add(type);
      items.push({ type, source, evidence, field, matchedText, ruleId });
    }
  }

  // Helper to check text matches against title and officialDescription
  function checkMatch(
    positiveRegex: RegExp,
    negativeRegex?: RegExp
  ): { field: 'title' | 'official_description'; matchedText: string } | null {
    // Check title first
    if (positiveRegex.test(title)) {
      const cleanTitle = negativeRegex ? title.replace(new RegExp(negativeRegex, 'g'), '') : title;
      if (positiveRegex.test(cleanTitle)) {
        return { field: 'title', matchedText: cleanTitle.match(positiveRegex)![0] };
      }
    }
    // Check description second
    if (officialDescription && positiveRegex.test(officialDescription)) {
      const cleanDesc = negativeRegex
        ? officialDescription.replace(new RegExp(negativeRegex, 'g'), '')
        : officialDescription;
      if (positiveRegex.test(cleanDesc)) {
        return { field: 'official_description', matchedText: cleanDesc.match(positiveRegex)![0] };
      }
    }
    return null;
  }

  // 2. Confirmed Official Mapping
  // A. Format tags (Only 2026 confirmed: 'カンファレンス' and '展示'. '交流' is NOT hard-mapped!)
  for (const tag of officialFormatTags) {
    if (tag === 'カンファレンス') {
      addType(
        'SESSION',
        'OFFICIAL_FORMAT_TAG',
        'format_tag:カンファレンス',
        'official_format_tags',
        tag,
        'OFFICIAL_FORMAT_カンファレンス'
      );
    } else if (tag === '展示') {
      addType(
        'EXHIBITION',
        'OFFICIAL_FORMAT_TAG',
        'format_tag:展示',
        'official_format_tags',
        tag,
        'OFFICIAL_FORMAT_展示'
      );
    }
    // '交流' is intentionally excluded from hard mapping
  }

  // B. Categories (Only 2026 confirmed: 'CONFERENCE' and 'MEET UP')
  for (const cat of officialCategories) {
    if (cat === 'CONFERENCE') {
      addType(
        'SESSION',
        'OFFICIAL_CATEGORY',
        'category:CONFERENCE',
        'official_categories',
        cat,
        'OFFICIAL_CAT_CONFERENCE'
      );
    } else if (cat === 'MEET UP') {
      addType(
        'NETWORKING',
        'OFFICIAL_CATEGORY',
        'category:MEET UP',
        'official_categories',
        cat,
        'OFFICIAL_CAT_MEET_UP'
      );
    }
  }

  // 3. Deterministic Source Rules
  // SESSION
  const sessionMatch = checkMatch(POSITIVE_SESSION_PATTERN, NEGATIVE_SESSION_PATTERN);
  if (sessionMatch) {
    addType(
      'SESSION',
      'SOURCE_RULE',
      `source_rule:${sessionMatch.matchedText}`,
      sessionMatch.field,
      sessionMatch.matchedText,
      'SOURCE_RULE_SESSION'
    );
  }

  // PARTICIPATORY
  const participatoryMatch = checkMatch(POSITIVE_PARTICIPATORY_PATTERN, NEGATIVE_PARTICIPATORY_PATTERN);
  if (participatoryMatch) {
    addType(
      'PARTICIPATORY',
      'SOURCE_RULE',
      `source_rule:${participatoryMatch.matchedText}`,
      participatoryMatch.field,
      participatoryMatch.matchedText,
      'SOURCE_RULE_PARTICIPATORY'
    );
  }

  // EXHIBITION
  const exhibitionMatch = checkMatch(POSITIVE_EXHIBITION_PATTERN, NEGATIVE_EXHIBITION_PATTERN);
  if (exhibitionMatch) {
    addType(
      'EXHIBITION',
      'SOURCE_RULE',
      `source_rule:${exhibitionMatch.matchedText}`,
      exhibitionMatch.field,
      exhibitionMatch.matchedText,
      'SOURCE_RULE_EXHIBITION'
    );
  }

  // NETWORKING
  const networkingMatch = checkMatch(POSITIVE_NETWORKING_PATTERN, NEGATIVE_NETWORKING_PATTERN);
  if (networkingMatch) {
    addType(
      'NETWORKING',
      'SOURCE_RULE',
      `source_rule:${networkingMatch.matchedText}`,
      networkingMatch.field,
      networkingMatch.matchedText,
      'SOURCE_RULE_NETWORKING'
    );
  }

  // 4. Evidence-Gated Fallback for LLM Generated Types
  for (const genType of generatedEventTypes) {
    if (addedTypes.has(genType)) continue;

    if (genType === 'OTHER') {
      continue;
    }

    const gate = EVIDENCE_GATE_PATTERNS[genType];
    if (gate) {
      let negPattern: RegExp | undefined;
      if (genType === 'SESSION') negPattern = NEGATIVE_SESSION_PATTERN;
      else if (genType === 'PARTICIPATORY') negPattern = NEGATIVE_PARTICIPATORY_PATTERN;
      else if (genType === 'NETWORKING') negPattern = NEGATIVE_NETWORKING_PATTERN;
      else if (genType === 'EXHIBITION') negPattern = NEGATIVE_EXHIBITION_PATTERN;

      const gateMatch = checkMatch(gate, negPattern);
      if (gateMatch) {
        addType(
          genType,
          'GENERATED_VALIDATED',
          `generated_evidence:${gateMatch.matchedText}`,
          gateMatch.field,
          gateMatch.matchedText,
          `EVIDENCE_GATE_${genType}`
        );
      } else {
        rejectedGeneratedTypes.push({
          type: genType,
          reason: `Rejected by Evidence Gate: no factual evidence found in source text supporting ${genType}`,
        });
      }
    }
  }

  // 5. Fallback to OTHER if no types accumulated
  if (items.length === 0) {
    items.push({
      type: 'OTHER',
      source: 'FALLBACK_OTHER',
      evidence: 'no_supported_event_types',
      field: 'generated_fallback',
      matchedText: undefined,
      ruleId: 'FALLBACK_NO_TYPES',
    });
    addedTypes.add('OTHER');
  }

  // 6. Ensure OTHER exclusivity: drop OTHER if concrete types exist
  let finalTypes = items.map((i) => i.type);
  if (finalTypes.length > 1 && finalTypes.includes('OTHER')) {
    finalTypes = finalTypes.filter((t) => t !== 'OTHER');
  }

  return {
    eventTypes: finalTypes,
    items,
    rejectedGeneratedTypes,
  };
}
