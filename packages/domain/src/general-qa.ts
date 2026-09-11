import { z } from 'zod';
import type { ActiveSearchContext } from './query-parser-models';

export const GeneralKnowledgeStatusSchema = z.enum(['DRAFT', 'APPROVED', 'RETIRED']);
export type GeneralKnowledgeStatus = z.infer<typeof GeneralKnowledgeStatusSchema>;

export const GeneralKnowledgeCategorySchema = z.enum([
  'about',
  'edition',
  'ticket',
  'official_meetup',
  'student_passport',
  'side_events',
  'participation',
  'venues',
  'support',
]);
export type GeneralKnowledgeCategory = z.infer<typeof GeneralKnowledgeCategorySchema>;

export const GeneralKnowledgeDocumentSchema = z.object({
  id: z.string().min(1).max(128).regex(/^[a-z0-9][a-z0-9_-]*$/),
  category: GeneralKnowledgeCategorySchema,
  editionYear: z.number().int().min(2026).max(2100),
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1),
  sources: z.array(z.string().url()),
  checkedAt: z.string().datetime({ offset: true }).nullable(),
  status: GeneralKnowledgeStatusSchema,
  contentHash: z.string().min(1).max(128),
  version: z.number().int().positive(),
  dependentRuleIds: z.array(z.string().min(1).max(128)),
});
export type GeneralKnowledgeDocument = z.infer<typeof GeneralKnowledgeDocumentSchema>;

export const GeneralSourceSchema = z.object({
  title: z.string().min(1),
  url: z.string().url(),
});
export type GeneralSource = z.infer<typeof GeneralSourceSchema>;

export const GENERAL_KNOWLEDGE_SOURCE_HOSTS = [
  'no-maps.jp',
  'www.no-maps.jp',
  'nomaps.4s.link',
] as const;

export function isManagedGeneralSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      GENERAL_KNOWLEDGE_SOURCE_HOSTS.includes(
        url.hostname as (typeof GENERAL_KNOWLEDGE_SOURCE_HOSTS)[number]
      )
    );
  } catch {
    return false;
  }
}

export const SearchContextEffectSchema = z.enum(['REPLACE', 'PRESERVE']);
export type SearchContextEffect = z.infer<typeof SearchContextEffectSchema>;

export const GeneralQaStatusSchema = z.enum([
  'GENERAL_ANSWER',
  'GENERAL_NO_SOURCE',
  'GENERAL_FALLBACK',
  'EVENT_DETAIL_UNSUPPORTED',
]);
export type GeneralQaStatus = z.infer<typeof GeneralQaStatusSchema>;

export const GeneralQaResponseSchema = z.object({
  status: GeneralQaStatusSchema,
  intent: z.enum(['GENERAL_INFORMATION', 'EVENT_DETAIL_REFERENCE']),
  answer: z.string(),
  sources: z.array(GeneralSourceSchema),
  turnId: z.string(),
  contextEffect: z.literal('PRESERVE'),
});
export type GeneralQaResponse = z.infer<typeof GeneralQaResponseSchema>;

const EVENT_REFERENCE_PATTERNS = [
  /(?:この|その|あの|さっきの|先ほどの|前の)\s*(?:イベント|プログラム|セッション)/u,
  /(?:前|さっき|先ほど|直前)の\s*\d+\s*番/u,
  /\d+\s*(?:つ|個)?目/u,
  /(?:最初|最後)の\s*(?:イベント|プログラム|セッション)/u,
];

const EVENT_DETAIL_PATTERNS = [
  /(?:いくら|料金|値段|無料|有料)/u,
  /(?:いつ|何時|時間|日程)/u,
  /(?:どこ|会場|場所)/u,
  /(?:どう参加|参加方法|申込|申し込|登録|チケット)/u,
  /(?:形式|種別|event\s*type)/iu,
];

/**
 * Prevents unresolved card/event references from entering General Knowledge or an answer LLM.
 * v1 deliberately does not resolve ordinals or pronouns to event IDs.
 */
export function isEventDetailReferenceQuery(query: string): boolean {
  const normalized = query.normalize('NFKC').trim();
  if (!normalized) return false;
  const hasReference = EVENT_REFERENCE_PATTERNS.some((pattern) => pattern.test(normalized));
  if (!hasReference) return false;
  const hasDetailQuestion = EVENT_DETAIL_PATTERNS.some((pattern) => pattern.test(normalized));
  return hasDetailQuestion || normalized.length <= 24;
}

export const EVENT_DETAIL_UNSUPPORTED_MESSAGE =
  'イベントを指定した詳しい質問には現在対応していません。表示されたカードの「詳細」から公式情報をご確認ください。';

export interface SearchContextTransitionInput {
  parserStatus?: 'PARSER_OK' | 'PARSER_FALLBACK' | 'GENERAL_INFORMATION' | 'UNSUPPORTED';
  searchStatus: string;
  contextAction?: string;
  nextContext?: ActiveSearchContext;
}

export interface SearchContextTransition {
  effect: SearchContextEffect;
  context?: ActiveSearchContext;
}

/**
 * A completed Event Search replaces context even when it returns zero events.
 * Non-search, ambiguous, fallback and error turns always preserve the last valid state.
 */
export function decideSearchContextTransition(
  input: SearchContextTransitionInput
): SearchContextTransition {
  const isCompletedEventSearch =
    input.parserStatus === 'PARSER_OK' &&
    input.contextAction !== 'AMBIGUOUS_FOLLOW_UP' &&
    (input.searchStatus === 'SUCCESS' || input.searchStatus === 'EMPTY_RESULTS') &&
    Boolean(input.nextContext);

  return isCompletedEventSearch
    ? { effect: 'REPLACE', context: input.nextContext }
    : { effect: 'PRESERVE' };
}

export function canApplySearchContextResponse(input: {
  responseTurnId: string;
  expectedTurnId: string;
  responseSequence: number;
  lastAppliedSequence: number;
  effect: SearchContextEffect;
  hasContext: boolean;
}): boolean {
  return (
    input.effect === 'REPLACE' &&
    input.hasContext &&
    input.responseTurnId === input.expectedTurnId &&
    input.responseSequence >= input.lastAppliedSequence
  );
}

export function applySearchContextTransition(
  current: ActiveSearchContext | null,
  transition: SearchContextTransition
): ActiveSearchContext | null {
  return transition.effect === 'REPLACE' && transition.context
    ? transition.context
    : current;
}
