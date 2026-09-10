'use client';

import React, { useState } from 'react';
import type { CardViewModel } from '@nomaps/domain';
import { EventCard } from '@nomaps/ui';

interface SearchResponseDto {
  status:
    | 'SUCCESS'
    | 'GENERAL_INFORMATION_NOT_IMPLEMENTED'
    | 'UNSUPPORTED_QUERY'
    | 'EMPTY_RESULTS'
    | 'ERROR';
  parserStatus?: 'PARSER_OK' | 'PARSER_FALLBACK' | 'GENERAL_INFORMATION' | 'UNSUPPORTED';
  isFallback: boolean;
  message?: string | null;
  totalHits: number;
  events: CardViewModel[];
}

const SUGGESTED_QUERIES = [
  '今日これから参加できるイベント',
  '夕方から行けるAI関連のイベント',
  '無料で参加できるもの',
  '展示を見たい',
];

export default function HomePage() {
  const [query, setQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<SearchResponseDto | null>(null);

  const handleSearch = async (targetQuery: string) => {
    const q = targetQuery.trim();
    if (!q || isLoading) return;

    setIsLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q }),
      });

      const data: SearchResponseDto = await res.json();

      if (!res.ok || data.status === 'ERROR') {
        setError(data.message || '検索処理中にエラーが発生しました。時間をおいて再度お試しください。');
        setSearchResult(null);
      } else {
        setSearchResult(data);
      }
    } catch {
      setError('サーバーとの通信に失敗しました。接続環境をご確認の上、再度お試しください。');
      setSearchResult(null);
    } finally {
      setIsLoading(false);
    }
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSearch(query);
  };

  const onSuggestedClick = (suggested: string) => {
    setQuery(suggested);
    handleSearch(suggested);
  };

  return (
    <div className="app-container">
      {/* Header */}
      <header className="app-header">
        <h1 className="app-title">
          NoMaps Finder
          <span className="app-badge-unofficial">非公式</span>
        </h1>
        <p className="app-subtitle">
          NoMaps 2026 公式プログラムを興味・日時・テーマから探す検索サービスです。
        </p>
      </header>

      {/* Search & Suggestions Box */}
      <section className="search-box-card" aria-label="検索フォーム">
        <form onSubmit={onSubmit} className="search-form">
          <input
            type="text"
            className="search-input"
            placeholder="例: 無料で参加できるもの、9/25の夕方からAI関連、展示..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={isLoading}
            autoFocus
          />
          <button
            type="submit"
            className="search-submit-btn"
            disabled={isLoading || !query.trim()}
          >
            {isLoading ? '検索中...' : '検索'}
          </button>
        </form>

        {/* Suggested Queries */}
        <div className="suggested-queries-section">
          <span className="suggested-queries-label">おすすめの質問例:</span>
          <div className="suggested-tags-container">
            {SUGGESTED_QUERIES.map((sq) => (
              <button
                key={sq}
                type="button"
                className="suggested-tag-btn"
                onClick={() => onSuggestedClick(sq)}
                disabled={isLoading}
              >
                {sq}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Dynamic Results & Status Area */}
      <main className="main-content-area" aria-live="polite">
        {/* Loading Spinner */}
        {isLoading && (
          <div className="loading-box">
            <div className="spinner" />
            <p>セッション情報を検索・照合しています...</p>
          </div>
        )}

        {/* Network / Unexpected Error */}
        {!isLoading && error && (
          <div className="status-banner status-banner-error" role="alert">
            <span>⚠️ {error}</span>
          </div>
        )}

        {/* Search Results Display */}
        {!isLoading && searchResult && (
          <div className="results-wrapper space-y-4">
            {/* 1. General Information Query */}
            {searchResult.status === 'GENERAL_INFORMATION_NOT_IMPLEMENTED' && (
              <div className="status-banner status-banner-info">
                <span>
                  💡 NoMaps全般に関する質問（概要・アクセス・開催趣旨など）への回答機能は現在準備中です。
                  気になるセッションやイベントの検索をお試しください。
                </span>
              </div>
            )}

            {/* 2. Unsupported Query */}
            {searchResult.status === 'UNSUPPORTED_QUERY' && (
              <div className="status-banner status-banner-warning">
                <span>
                  ⚠️ 入力された質問はNoMapsプログラム検索として認識できませんでした。
                  イベント名、テーマ（AI、食、まちづくり等）、日時（9/25午後等）などを入力してお試しください。
                </span>
              </div>
            )}

            {/* 3. Empty Results */}
            {(searchResult.status === 'EMPTY_RESULTS' ||
              (searchResult.status === 'SUCCESS' && searchResult.events.length === 0)) && (
              <div className="status-banner status-banner-info">
                <span>
                  🔍 指定された条件に一致するセッションが見つかりませんでした。
                  日時や条件を少し広げて再度お試しください。
                </span>
              </div>
            )}

            {/* 4. Parser Fallback Notice */}
            {searchResult.status === 'SUCCESS' &&
              (searchResult.isFallback || searchResult.parserStatus === 'PARSER_FALLBACK') && (
                <div className="status-banner status-banner-fallback">
                  <span>
                    ℹ️ キーワード類似検索結果を表示しています（複雑な条件の自動解析がスキップされました）。
                  </span>
                </div>
              )}

            {/* 5. Success EventCard List */}
            {searchResult.status === 'SUCCESS' && searchResult.events.length > 0 && (
              <div className="results-container space-y-3">
                <div className="results-header">
                  <span className="results-count">
                    該当イベント: {searchResult.totalHits}件
                  </span>
                </div>

                <div className="results-list">
                  {searchResult.events.map((card) => (
                    <EventCard key={card.event_id} card={card} />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="app-footer">
        <p>NoMaps 2026 非公式プログラム探索サービス (Thin UI v1)</p>
      </footer>
    </div>
  );
}
