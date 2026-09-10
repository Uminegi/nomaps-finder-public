import React from 'react';
import type { CardViewModel } from '@nomaps/domain';
import { getParticipationDisplayText } from '@nomaps/domain';

export interface EventCardProps {
  card: CardViewModel;
  isReasonLoading?: boolean;
  className?: string;
}

/**
 * EventCard - Pure presentation component used identically in apps/web and apps/admin preview.
 * Strictly decoupled from database queries, search logic, LLM calls, and scrapers.
 */
export const EventCard: React.FC<EventCardProps> = ({
  card,
  isReasonLoading = false,
  className = '',
}) => {
  const participationText = getParticipationDisplayText(card.participation);

  // Determine participation badge style based on canonical display_pattern
  let partBadgeClass = 'part-badge-default';
  if (card.participation.display_pattern === 'FREE') {
    partBadgeClass = 'part-badge-free';
  } else if (card.participation.display_pattern === 'FREE_REGISTRATION') {
    partBadgeClass = 'part-badge-free-reg';
  } else if (card.participation.display_pattern === 'PASS_OR_TICKET') {
    partBadgeClass = 'part-badge-ticket';
  } else if (card.participation.display_pattern === 'PARTIAL_REGISTRATION') {
    partBadgeClass = 'part-badge-partial';
  } else if (card.participation.display_pattern === 'SPECIAL') {
    partBadgeClass = 'part-badge-special';
  }

  // Format schedule text deterministically using Asia/Tokyo Source Facts
  const scheduleText =
    card.schedule.start_date_raw && card.schedule.start_time_raw && card.schedule.end_time_raw
      ? card.schedule.start_date_raw === card.schedule.end_date_raw || !card.schedule.end_date_raw
        ? `${card.schedule.start_date_raw} ${card.schedule.start_time_raw}〜${card.schedule.end_time_raw}`
        : `${card.schedule.start_date_raw} ${card.schedule.start_time_raw} 〜 ${card.schedule.end_date_raw} ${card.schedule.end_time_raw}`
      : card.schedule.start_date_raw || '日時未定';

  return (
    <article
      className={`event-card-container border border-neutral-200 rounded-lg p-5 bg-white shadow-sm space-y-4 ${className}`}
      data-event-id={card.event_id}
    >
      {/* Header: Ordinal, Categories, Event Types & Normalized Participation Status */}
      <div className="event-header-badges">
        {card.ordinal !== undefined && (
          <span className="event-ordinal-badge">
            #{card.ordinal}
          </span>
        )}
        {card.official_categories.map((cat) => (
          <span key={cat} className="event-category-badge">
            {cat}
          </span>
        ))}
        {card.event_types.map((type) => (
          <span key={type} className="event-type-badge">
            {type}
          </span>
        ))}
        <span
          className={`event-participation-badge ${partBadgeClass}`}
          title={card.participation.raw_label}
        >
          {participationText}
        </span>
      </div>

      {/* Title */}
      <h3 className="event-title">
        {card.title}
      </h3>

      {/* Schedule & Venue */}
      <div className="event-meta">
        <div className="event-meta-row">
          <span className="meta-label">日時:</span>
          <span className="event-schedule-text">{scheduleText}</span>
        </div>
        <div className="event-meta-row">
          <span className="meta-label">会場:</span>
          <span className="event-venue-text">{card.venue_name}</span>
          {card.venue_address && (
            <span className="event-address-text">({card.venue_address})</span>
          )}
        </div>
      </div>

      {/* Pre-generated Objective Summary */}
      <p className="event-summary-text">
        {card.summary}
      </p>

      {/* Keywords with Explicit Label and Individual Chips without # */}
      {card.keywords.length > 0 && (
        <div className="event-keywords-container">
          <span className="event-keywords-label">キーワード:</span>
          <div className="event-keywords-list">
            {card.keywords.map((kw) => (
              <span key={kw} className="event-keyword-chip">
                {kw}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Participation & Price Info */}
      {card.participation.price_rows.length > 0 && (
        <div className="event-price-container">
          <span className="event-price-label">料金・参加条件:</span>
          <div className="event-price-grid">
            {card.participation.price_rows.map((p, idx) => (
              <div key={idx} className="event-price-row">
                <span className="price-row-label">{p.label}</span>
                <span className="price-row-val">{p.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dynamic Recommendation Reason (Pre-allocated box prevents layout shift) */}
      {(card.recommendation_reason || isReasonLoading) && (
        <div className={`event-reason-box ${isReasonLoading ? 'is-loading' : 'is-ready'}`}>
          <div className="event-reason-label">推薦理由</div>
          {card.recommendation_reason ? (
            <div className="event-reason-text">
              {card.recommendation_reason}
            </div>
          ) : (
            <div className="event-reason-skeleton">
              <div className="skeleton-line skeleton-w-full"></div>
              <div className="skeleton-line skeleton-w-short"></div>
              <span className="skeleton-hint">AIが検索条件との合致理由を確認中…</span>
            </div>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-neutral-100 text-xs event-card-actions">
        <a
          href={card.detail_url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 hover:underline font-medium event-action-link"
        >
          公式詳細ページ ↗
        </a>
        {card.calendar_available && card.calendar_url && (
          <a
            href={card.calendar_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded transition font-medium event-calendar-link"
          >
            <span>📅</span>
            <span>Googleカレンダーに追加 ↗</span>
          </a>
        )}
      </div>
    </article>
  );
};

