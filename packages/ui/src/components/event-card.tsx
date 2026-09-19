import React from 'react';
import type { CardViewModel } from '@nomaps/domain';
import { getParticipationDisplayText } from '@nomaps/domain';

export interface EventCardProps {
  card: CardViewModel;
  isReasonLoading?: boolean;
  className?: string;
}

const JAPANESE_WEEKDAYS = new Set(['日', '月', '火', '水', '木', '金', '土']);
const JST_WEEKDAY_FORMATTER = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  weekday: 'short',
});

function getJapaneseWeekdayFromInstant(instant: string): string | null {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return null;

  const weekday = JST_WEEKDAY_FORMATTER.format(date);
  return JAPANESE_WEEKDAYS.has(weekday) ? weekday : null;
}

function getJapaneseWeekdayFromRawDate(rawDate: string): string | null {
  const match = rawDate.trim().match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  const weekday = JST_WEEKDAY_FORMATTER.format(
    new Date(
      `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00+09:00`
    )
  );
  return JAPANESE_WEEKDAYS.has(weekday) ? weekday : null;
}

function appendJapaneseWeekday(rawDate: string, instant: string | null): string {
  if (!rawDate) return rawDate;

  const weekday =
    instant !== null
      ? getJapaneseWeekdayFromInstant(instant)
      : getJapaneseWeekdayFromRawDate(rawDate);
  return weekday ? `${rawDate}(${weekday})` : rawDate;
}

/**
 * Builds a Google Maps search URL from exactly one stored venue fact.
 *
 * Deterministic selection order (venue_address and venue_name are never concatenated):
 * 1. venue_address, when it is non-blank and does not start with "http".
 * 2. venue_name, otherwise.
 * 3. null when neither yields a non-blank value, so no link is rendered.
 *
 * No further interpretation of the value is performed.
 */
function buildVenueMapUrl(
  venueName: string | null | undefined,
  venueAddress: string | null | undefined
): string | null {
  const address = (venueAddress ?? '').trim();
  const name = (venueName ?? '').trim();

  const query = address && !address.toLowerCase().startsWith('http') ? address : name;
  if (!query) return null;

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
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
  const hiddenKeywordCount = Math.max(0, card.keywords.length - 3);
  const venueMapUrl = buildVenueMapUrl(card.venue_name, card.venue_address);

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
  const startDateText = appendJapaneseWeekday(
    card.schedule.start_date_raw,
    card.schedule.start_at
  );
  const endDateText = appendJapaneseWeekday(
    card.schedule.end_date_raw,
    card.schedule.end_at
  );
  const scheduleText =
    card.schedule.start_date_raw && card.schedule.start_time_raw && card.schedule.end_time_raw
      ? card.schedule.start_date_raw === card.schedule.end_date_raw || !card.schedule.end_date_raw
        ? `${startDateText} ${card.schedule.start_time_raw}〜${card.schedule.end_time_raw}`
        : `${startDateText} ${card.schedule.start_time_raw} 〜 ${endDateText} ${card.schedule.end_time_raw}`
      : startDateText || '日時未定';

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
          {venueMapUrl && (
            <a
              href={venueMapUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="event-venue-map-link"
            >
              地図 ↗
            </a>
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
            {hiddenKeywordCount > 0 && (
              <span className="event-keyword-more">+{hiddenKeywordCount}</span>
            )}
          </div>
        </div>
      )}

      {/* Participation Method & Price Info */}
      {card.participation.display_pattern === 'PASS_OR_TICKET' ? (
        <div className="event-price-container">
          <span className="event-price-label">参加方法:</span>
          <div className="event-price-grid">
            <div className="event-price-row">
              <span className="price-row-label">パスポート</span>
              <span className="price-row-val text-emerald-700">参加可能</span>
            </div>
            {card.participation.price_rows.map((p, idx) => (
              <div key={idx} className="event-price-row">
                <span className="price-row-label">{p.label}</span>
                <span className="price-row-val">{p.value}</span>
              </div>
            ))}
          </div>
        </div>
      ) : card.participation.display_pattern === 'OFFICIAL_MEETUP' ? (
        <div className="event-price-container">
          <span className="event-price-label">参加方法:</span>
          <div className="event-meetup-methods">
            <div className="event-meetup-tier">
              <span className="meetup-tier-name">ギャラクシーパスポート</span>
              <span className="meetup-tier-desc text-emerald-700">すべての公式Meetupがパスに含まれる</span>
            </div>
            <div className="event-meetup-tier">
              <span className="meetup-tier-name">NoMapsパスポート</span>
              <span className="meetup-tier-desc">公式Meetup 1回分がパスに含まれる（2回目以降はMeetupチケットが必要）</span>
            </div>
            <div className="event-meetup-tier">
              <span className="meetup-tier-name">学生パスポート</span>
              <span className="meetup-tier-desc">Meetupはパス対象外（学生チケット 2,000円）</span>
            </div>
            <div className="event-meetup-tier">
              <span className="meetup-tier-name">パスポートなし</span>
              <span className="meetup-tier-desc">
                {card.participation.price_rows.length > 0
                  ? card.participation.price_rows.map((p) => `${p.label} ${p.value}`).join(' / ')
                  : '一般 6,000円 / U35 5,000円 / 学生 2,000円'}
              </span>
            </div>
          </div>
        </div>
      ) : card.participation.price_rows.length > 0 ? (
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
      ) : null}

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
