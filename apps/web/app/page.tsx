'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  canApplySearchContextResponse,
  type ActiveSearchContext,
  type CardViewModel,
  type GeneralSource,
  type SearchContextEffect,
} from '@nomaps/domain';
import { EventCard } from '@nomaps/ui';

interface SearchResponseDto {
  status:
    | 'SUCCESS'
    | 'GENERAL_INFORMATION_NOT_IMPLEMENTED'
    | 'GENERAL_ANSWER'
    | 'GENERAL_NO_SOURCE'
    | 'GENERAL_FALLBACK'
    | 'EVENT_DETAIL_UNSUPPORTED'
    | 'AMBIGUOUS_FOLLOW_UP'
    | 'UNSUPPORTED_QUERY'
    | 'EMPTY_RESULTS'
    | 'ERROR';
  parserStatus?: 'PARSER_OK' | 'PARSER_FALLBACK' | 'GENERAL_INFORMATION' | 'UNSUPPORTED';
  isFallback: boolean;
  isTopicalSearch?: boolean;
  hasMoreResults?: boolean;
  totalAcceptedHits?: number;
  message?: string | null;
  totalHits: number;
  events: CardViewModel[];
  candidateEventIds?: string[];
  searchContext?: ActiveSearchContext;
  contextEffect?: SearchContextEffect;
  turnId?: string;
  answer?: string;
  sources?: GeneralSource[];
  effectiveQuery?: string;
  searchDurationMs?: number;
}

interface ChatTurn {
  id: string;
  query: string;
  timestamp: number;
  isLoading?: boolean;
  status: SearchResponseDto['status'];
  parserStatus?: string;
  isFallback: boolean;
  isTopicalSearch?: boolean;
  hasMoreResults?: boolean;
  totalAcceptedHits?: number;
  message?: string | null;
  totalHits: number;
  events: CardViewModel[];
  answer?: string;
  sources: GeneralSource[];
  reasonLoadingIds: string[];
}

const STORAGE_KEY = 'nomaps_finder_chat_v3';

interface PersistedChatState {
  version: 3;
  turns: ChatTurn[];
  activeSearchContext: ActiveSearchContext | null;
}

const SUGGESTED_QUERIES = [
  '無料で参加できるもの',
  '9/25の夕方からAI関連',
  '高校生・学生向けのセッション',
  'NoMapsとはどんなイベントですか？',
];

export default function HomePage() {
  const [inputQuery, setInputQuery] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [activeSearchContext, setActiveSearchContext] = useState<ActiveSearchContext | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const activeSearchContextRef = useRef<ActiveSearchContext | null>(null);
  const requestSequenceRef = useRef(0);
  const contextSequenceRef = useRef(0);

  // Restore chat history from sessionStorage on initial client mount
  useEffect(() => {
    setIsMounted(true);
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as PersistedChatState;
        if (parsed?.version === 3 && Array.isArray(parsed.turns)) {
          // Safety: sanitize any leftover in-flight loading turns so they never hang on restore
          const sanitized = parsed.turns.map((t: ChatTurn) =>
            t.isLoading
              ? {
                  ...t,
                  isLoading: false,
                  status: 'ERROR' as const,
                  message: 'ページの再読み込みにより検索が中断されました。再度お試しください。',
                }
              : t
          );
          setTurns(sanitized);
          const restoredContext = parsed.activeSearchContext ?? null;
          setActiveSearchContext(restoredContext);
          activeSearchContextRef.current = restoredContext;
        }
      }
    } catch (e) {
      console.warn('[SessionStorage] Failed to restore conversation history:', e);
    }
  }, []);

  // Persist chat history to sessionStorage whenever turns change
  // In-flight loading turns are omitted from persistence to guarantee clean reload state
  useEffect(() => {
    if (!isMounted) return;
    try {
      const completedTurns = turns.filter((t) => !t.isLoading);
      const persisted: PersistedChatState = {
        version: 3,
        turns: completedTurns,
        activeSearchContext,
      };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch (e) {
      console.warn('[SessionStorage] Failed to save conversation history:', e);
    }
  }, [turns, activeSearchContext, isMounted]);

  const latestTurnRef = useRef<HTMLDivElement>(null);
  const isInitialMount = useRef(true);

  // Scroll to start of the newly added turn when search finishes
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    if (turns.length > 0) {
      // Scroll to beginning of newest turn so user starts reading from top of results
      latestTurnRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, [turns.length]);

  const handleClearHistory = () => {
    setTurns([]);
    setActiveSearchContext(null);
    activeSearchContextRef.current = null;
    contextSequenceRef.current = 0;
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      console.warn('[SessionStorage] Failed to clear history:', e);
    }
  };

  const executeSearch = async (queryText: string) => {
    const q = queryText.trim();
    if (!q || isSearching) return;

    const turnId = `turn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const requestSequence = ++requestSequenceRef.current;
    setIsSearching(true);
    setInputQuery('');

    // Optimistically add user turn with loading state immediately
    const optimisticTurn: ChatTurn = {
      id: turnId,
      query: q,
      timestamp: Date.now(),
      isLoading: true,
      status: 'SUCCESS',
      isFallback: false,
      totalHits: 0,
      events: [],
      sources: [],
      reasonLoadingIds: [],
    };
    setTurns((prev) => [...prev, optimisticTurn]);

    const contextToSend = activeSearchContextRef.current ?? undefined;

    try {
      const searchStart = Date.now();
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          turnId,
          context: contextToSend,
        }),
      });

      const data: SearchResponseDto = await res.json();
      const searchElapsed = Date.now() - searchStart;

      if (!res.ok || data.status === 'ERROR') {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  isLoading: false,
                  status: 'ERROR',
                  isFallback: false,
                  message:
                    data.message ||
                    '検索処理中にエラーが発生しました。時間をおいて再度お試しください。',
                  totalHits: 0,
                  events: [],
                  reasonLoadingIds: [],
                }
              : t
          )
        );
        setIsSearching(false);
        return;
      }

      if (
        data.searchContext &&
        canApplySearchContextResponse({
          responseTurnId: data.turnId ?? '',
          expectedTurnId: turnId,
          responseSequence: requestSequence,
          lastAppliedSequence: contextSequenceRef.current,
          effect: data.contextEffect ?? 'PRESERVE',
          hasContext: true,
        })
      ) {
        activeSearchContextRef.current = data.searchContext;
        contextSequenceRef.current = requestSequence;
        setActiveSearchContext(data.searchContext);
      }

      // Identify candidates for recommendation reasons (top 3)
      const topCandidates = (
        data.candidateEventIds || data.events.slice(0, 3).map((e) => e.event_id)
      ).slice(0, 3);

      // Update the optimistic turn with real search results in-place
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                isLoading: false,
                status: data.status,
                parserStatus: data.parserStatus,
                isFallback: data.isFallback,
                isTopicalSearch: data.isTopicalSearch,
                hasMoreResults: data.hasMoreResults,
                totalAcceptedHits: data.totalAcceptedHits,
                message: data.message,
                totalHits: data.totalHits,
                events: data.events,
                answer: data.answer,
                sources: data.sources ?? [],
                reasonLoadingIds:
                  data.status === 'SUCCESS' && data.events.length > 0 ? topCandidates : [],
              }
            : t
        )
      );
      setIsSearching(false);

      console.log(
        `[UX Progressive] Step 1 Cards Rendered in ${searchElapsed}ms for turn ${turnId} (${data.events.length} hits)`
      );

      // 2. If valid candidate events exist, fetch recommendation reasons asynchronously
      if (data.status === 'SUCCESS' && topCandidates.length > 0) {
        fetchRecommendationReasons(turnId, q, topCandidates);
      }
    } catch {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                isLoading: false,
                status: 'ERROR',
                isFallback: false,
                message:
                  'サーバーとの通信に失敗しました。接続環境をご確認の上、再度お試しください。',
                totalHits: 0,
                events: [],
                reasonLoadingIds: [],
              }
            : t
        )
      );
      setIsSearching(false);
    }
  };

  /**
   * Asynchronously fetches recommendation reasons and merges strictly into the matching turnId.
   * Race-condition safe: ignores or correctly updates even if user sends subsequent queries.
   */
  const fetchRecommendationReasons = async (
    targetTurnId: string,
    query: string,
    eventIds: string[]
  ) => {
    const reasonStart = Date.now();
    try {
      const res = await fetch('/api/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, eventIds }),
      });

      if (!res.ok) {
        throw new Error(`Recommendations API returned status ${res.status}`);
      }

      const data: { recommendations: Array<{ eventId: string; reason: string }>; durationMs?: number } =
        await res.json();
      const reasonMap = new Map(data.recommendations.map((r) => [r.eventId, r.reason]));
      const reasonElapsed = Date.now() - reasonStart;

      console.log(
        `[UX Progressive] Step 2 Reasons Fetched in ${reasonElapsed}ms for turn ${targetTurnId} (${data.recommendations.length} reasons)`
      );

      // Merge reasons strictly into matching turn
      setTurns((prevTurns) =>
        prevTurns.map((turn) => {
          if (turn.id !== targetTurnId) return turn;

          const updatedEvents = turn.events.map((event) => {
            const reason = reasonMap.get(event.event_id);
            if (reason) {
              return { ...event, recommendation_reason: reason };
            }
            return event;
          });

          return {
            ...turn,
            events: updatedEvents,
            reasonLoadingIds: [], // clear loading indicators
          };
        })
      );
    } catch (err) {
      console.warn(`[UX Progressive] Reason fetch fallback for turn ${targetTurnId}:`, err);
      // On failure or timeout, gracefully clear loading indicators without removing cards
      setTurns((prevTurns) =>
        prevTurns.map((turn) => {
          if (turn.id !== targetTurnId) return turn;
          return {
            ...turn,
            reasonLoadingIds: [],
          };
        })
      );
    }
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeSearch(inputQuery);
  };

  const onSuggestedClick = (suggested: string) => {
    executeSearch(suggested);
  };

  return (
    <div className="chat-app-root">
      {/* Top Compact Header */}
      <header className="chat-header">
        <div className="chat-header-inner">
          <div className="chat-brand">
            <span className="chat-logo-icon">🔍</span>
            <h1 className="chat-title">NoMaps Finder</h1>
            <span className="chat-unofficial-tag">非公式</span>
          </div>
          {turns.length > 0 && (
            <button
              type="button"
              onClick={handleClearHistory}
              className="chat-clear-btn"
              title="会話履歴をクリアします"
            >
              履歴クリア
            </button>
          )}
        </div>
      </header>

      {/* Main Conversation Area */}
      <main className="chat-conversation-area">
        <div className="chat-conversation-inner">
          {/* Empty State: Initial greeting & suggestions */}
          {turns.length === 0 && (
            <div className="chat-welcome-container">
              <div className="chat-welcome-card">
                <div className="chat-welcome-badge">NoMaps 2026 プログラム探索</div>
                <h2 className="chat-welcome-title">どんなイベントをお探しですか？</h2>
                <p className="chat-welcome-desc">
                  日程、時間帯、参加条件（無料・要パス）、気になるテーマやキーワードなど、
                  日常の言葉で入力してプログラムを探せます。
                </p>

                <div className="chat-notice-box">
                  💡 <strong>検索のヒント:</strong>{' '}
                  前の検索条件を引き継いで、「この中で無料だけ」のように続けて絞り込めます。
                </div>

                <div className="chat-suggestions-section">
                  <span className="chat-suggestions-label">おすすめの質問例:</span>
                  <div className="chat-suggestions-list">
                    {SUGGESTED_QUERIES.map((suggested) => (
                      <button
                        key={suggested}
                        type="button"
                        className="chat-suggestion-chip"
                        onClick={() => onSuggestedClick(suggested)}
                        disabled={isSearching}
                      >
                        {suggested}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Conversation History Turns */}
          {turns.map((turn, idx) => (
            <div
              key={turn.id}
              ref={idx === turns.length - 1 ? latestTurnRef : null}
              className="chat-turn-block"
              data-turn-id={turn.id}
            >
              {/* User Bubble (Right-aligned) */}
              <div className="chat-user-row">
                <div className="chat-user-bubble">{turn.query}</div>
              </div>

              {/* Finder Assistant Response (Left-aligned) */}
              <div className="chat-assistant-row">
                <div className="chat-assistant-avatar">🤖</div>
                <div className="chat-assistant-content">
                  {turn.isLoading ? (
                    <div className="chat-searching-box">
                      <span className="chat-spinner"></span>
                      <span>NoMaps 2026 公式プログラムを検索しています…</span>
                    </div>
                  ) : (
                    <>
                      {/* Status Banner / Messages */}
                      {turn.status === 'ERROR' && (
                        <div className="chat-status-banner banner-error">
                          <strong>エラー:</strong> {turn.message}
                        </div>
                      )}

                      {(turn.status === 'GENERAL_ANSWER' ||
                        turn.status === 'GENERAL_NO_SOURCE' ||
                        turn.status === 'GENERAL_FALLBACK') && (
                        <div className="chat-status-banner banner-info">
                          <div className="banner-title">ℹ️ 一般質問について</div>
                          <p>{turn.answer ?? turn.message}</p>
                          {turn.sources.length > 0 && (
                            <div className="general-answer-sources">
                              <span>確認済みの公式情報:</span>
                              <ul>
                                {turn.sources.map((source) => (
                                  <li key={`${source.title}:${source.url}`}>
                                    <a href={source.url} target="_blank" rel="noopener noreferrer">
                                      {source.title}
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}

                      {turn.status === 'EVENT_DETAIL_UNSUPPORTED' && (
                        <div className="chat-status-banner banner-info">
                          <div className="banner-title">ℹ️ イベント詳細の質問について</div>
                          <p>{turn.answer ?? turn.message}</p>
                        </div>
                      )}

                      {turn.status === 'AMBIGUOUS_FOLLOW_UP' && (
                        <div className="chat-status-banner banner-ambiguous">
                          <div className="banner-title">検索条件をもう少し指定してください</div>
                          <p>{turn.message}</p>
                        </div>
                      )}

                      {turn.status === 'UNSUPPORTED_QUERY' && (
                        <div className="chat-status-banner banner-unsupported">
                          <div className="banner-title">⚠️ 検索対象外の入力</div>
                          <p>
                            NoMaps 2026 のイベントやセッションに関するご質問や検索条件を入力してください。
                          </p>
                        </div>
                      )}

                      {turn.status === 'EMPTY_RESULTS' && (
                        <div className="chat-status-banner banner-empty">
                          <div className="banner-title">該当するイベントが見つかりませんでした</div>
                          <p>
                            条件に一致するプログラムがありませんでした。日程や時間帯の指定を広げるか、別のキーワードでお試しください。
                          </p>
                        </div>
                      )}

                      {turn.status === 'SUCCESS' && (
                        <>
                          {turn.isFallback && (
                            <div className="chat-status-banner banner-fallback">
                              <span>ℹ️ 条件をキーワード検索に切り替えて探しました。</span>
                            </div>
                          )}

                          {turn.totalHits === 0 ? (
                            <div className="chat-status-banner banner-empty">
                              <div className="banner-title">該当するイベントが見つかりませんでした</div>
                              <p>
                                条件に一致するプログラムがありませんでした。日程や時間帯の指定を広げるか、別のキーワードでお試しください。
                              </p>
                            </div>
                          ) : (
                            <>
                              <div className="chat-results-summary">
                                {turn.isTopicalSearch ? (
                                  <>
                                    <strong>{turn.totalHits}件</strong>の関連イベントが見つかりました
                                  </>
                                ) : turn.hasMoreResults ? (
                                  <>
                                    条件に一致するイベントを<strong>{turn.totalHits}件</strong>表示しています
                                  </>
                                ) : (
                                  <>
                                    条件に一致するイベントが<strong>{turn.totalHits}件</strong>見つかりました
                                  </>
                                )}
                              </div>

                              {/* Event Cards Grid */}
                              <div className="chat-cards-grid">
                                {turn.events.map((event) => (
                                  <EventCard
                                    key={event.event_id}
                                    card={event}
                                    isReasonLoading={turn.reasonLoadingIds.includes(event.event_id)}
                                  />
                                ))}
                              </div>
                            </>
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}

          <div ref={messagesEndRef} />
        </div>
      </main>

      {/* Bottom-Fixed Composer */}
      <footer className="chat-composer-container">
        <div className="chat-composer-inner">
          <form onSubmit={onSubmit} className="chat-composer-form">
            <input
              id="search-input"
              type="text"
              className="chat-composer-input"
              placeholder="例: 無料で参加できるもの、9/25の夕方からAI関連、展示..."
              value={inputQuery}
              onChange={(e) => setInputQuery(e.target.value)}
              disabled={isSearching}
              autoFocus
            />
            <button
              id="search-submit-btn"
              type="submit"
              className="chat-composer-submit-btn"
              disabled={isSearching || !inputQuery.trim()}
            >
              {isSearching ? '検索中' : '送信'}
            </button>
          </form>
          <div className="chat-composer-footnote">
            NoMaps 2026 公式情報を検索します（非公式サービス）。最新情報は各公式詳細ページをご確認ください。
          </div>
        </div>
      </footer>
    </div>
  );
}
