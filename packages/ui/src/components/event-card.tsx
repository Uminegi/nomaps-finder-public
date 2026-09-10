import React from 'react';
import type { CardViewModel } from '@nomaps/domain';
import { getParticipationDisplayText } from '@nomaps/domain';

export interface EventCardProps {
  card: CardViewModel;
  className?: string;
}

/**
 * EventCard - Pure presentation component used identically in apps/web and apps/admin preview.
 * Strictly decoupled from database queries, search logic, LLM calls, and scrapers.
 */
export const EventCard: React.FC<EventCardProps> = ({ card, className = '' }) => {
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
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {card.ordinal !== undefined && (
          <span className="font-bold px-2 py-0.5 bg-neutral-800 text-white rounded event-ordinal-badge">
            #{card.ordinal}
          </span>
        )}
        {card.official_categories.map((cat) => (
          <span
            key={cat}
            className="px-2 py-0.5 bg-blue-50 text-blue-700 font-medium rounded border border-blue-100 event-category-badge"
          >
            {cat}
          </span>
        ))}
        {card.event_types.map((type) => (
          <span
            key={type}
            className="px-2 py-0.5 bg-neutral-100 text-neutral-600 rounded event-type-badge"
          >
            {type}
          </span>
        ))}
        <span
          className={`ml-auto font-medium px-2 py-0.5 rounded text-xs event-participation-badge ${partBadgeClass}`}
          title={card.participation.raw_label}
        >
          {participationText}
        </span>
      </div>

      {/* Title */}
      <h3 className="text-lg font-bold text-neutral-900 leading-snug event-title">
        {card.title}
      </h3>

      {/* Schedule & Venue */}
      <div className="text-sm text-neutral-700 space-y-1 event-meta">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-neutral-500 meta-label">日時:</span>
          <span className="event-schedule-text">{scheduleText}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-neutral-500 meta-label">会場:</span>
          <span className="event-venue-text">{card.venue_name}</span>
          {card.venue_address && (
            <span className="text-neutral-400 text-xs event-address-text">({card.venue_address})</span>
          )}
        </div>
      </div>

      {/* Pre-generated Objective Summary */}
      <p className="text-sm text-neutral-800 leading-relaxed">
        {card.summary}
      </p>

      {/* Keywords */}
      {card.keywords.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {card.keywords.map((kw) => (
            <span
              key={kw}
              className="text-xs px-2 py-0.5 bg-neutral-100 text-neutral-700 rounded-full"
            >
              #{kw}
            </span>
          ))}
        </div>
      )}

      {/* Participation & Price Info */}
      {card.participation.price_rows.length > 0 && (
        <div className="text-xs border-t border-neutral-100 pt-2 space-y-1">
          <span className="font-semibold text-neutral-500">料金・参加条件:</span>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            {card.participation.price_rows.map((p, idx) => (
              <div key={idx} className="flex justify-between">
                <span className="text-neutral-600">{p.label}</span>
                <span className="font-medium text-neutral-900">{p.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dynamic Recommendation Reason (if available) */}
      {card.recommendation_reason && (
        <div className="bg-amber-50 border border-amber-200 rounded p-3 text-xs text-amber-900">
          <span className="font-bold">推薦理由: </span>
          {card.recommendation_reason}
        </div>
      )}

      {/* Actions */}
      <div className="flex items-center gap-3 pt-2 border-t border-neutral-100 text-xs">
        <a
          href={card.detail_url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 hover:underline font-medium"
        >
          公式詳細ページ ↗
        </a>
        {card.calendar_available && card.calendar_url && (
          <a
            href={card.calendar_url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-neutral-600 hover:text-neutral-900 hover:underline"
          >
            Googleカレンダーに追加 ↗
          </a>
        )}
      </div>
    </article>
  );
};

