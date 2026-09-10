import type {
  RegistrationStatus,
  ParticipationDisplayPattern,
  PriceRow,
  ParticipationDisplay,
} from './index';

export interface NormalizedParticipation {
  registration_status: RegistrationStatus;
  display_pattern: ParticipationDisplayPattern;
  price_rows: PriceRow[];
  note: string | null;
  rule_id: string;
  rule_version: number;
  needs_review: boolean;
}

export interface ParticipationResolutionInput {
  participationRaw: string;
  title?: string;
  officialDescription?: string | null;
  officialCategories?: string[];
}

/**
 * Pure deterministic resolver for event participation conditions.
 *
 * Invariants:
 * 1. ZERO LLM calls - strictly deterministic rules derived from official Source Facts.
 * 2. Never fabricate NOT_REQUIRED when registration is unstated.
 * 3. Never treat tickets/passports or paid items as FREE.
 * 4. Safe fallback to UNKNOWN / needs_review: true when facts are ambiguous.
 * 5. Deterministic Ticket Policy v2 (NoMaps 2026 official ticket policy):
 *    - Note: If NoMaps official ticket policy changes in future editions, update this rule and bump rule_version.
 *    - Uses officialCategories + participationRaw (NEVER title string heuristics).
 *    - 'MEET UP' category -> OFFICIAL_MEETUP (3 price tiers + passport conditions)
 *    - 'SOCIAL' | 'CAREER' | 'GLOBAL' | 'FOOD' -> PASS_OR_TICKET (Single ticket 2,000 JPY or Passport)
 *    - Other categories (CONFERENCE, etc.) -> PASSPORT_ONLY (No individual tickets sold)
 */
export function resolveNormalizedParticipation(
  input: ParticipationResolutionInput
): NormalizedParticipation {
  const raw = (input.participationRaw ?? '').trim();
  const desc = input.officialDescription ?? '';
  const cats = input.officialCategories ?? [];

  // Rule 1: Exact "無料" (59 events in NoMaps 2026)
  if (raw === '無料') {
    // 1a. Explicit "事前申込不要" in official description
    // Pattern strictly matching general attendance conditions (not speaker recruitment)
    const isExplicitNoReg =
      /事前申込不要|申込不要|参加自由|事前登録不要|入退場自由/.test(desc);

    if (isExplicitNoReg) {
      return {
        registration_status: 'NOT_REQUIRED',
        display_pattern: 'FREE',
        price_rows: [],
        note: '無料（申込不要）',
        rule_id: 'RULE_FREE_EXPLICIT_NO_REG',
        rule_version: 1,
        needs_review: false,
      };
    }

    // 1b. Explicit attendance registration requirement in official description
    // Strict pattern for audience/participant required registration
    const isExplicitRequiredReg =
      /(?:観覧には事前申込が必要です|参加申込締切|参加には事前(?:登録|申込)が必要です|事前のお申し込みが必要です)/.test(
        desc
      );

    if (isExplicitRequiredReg) {
      return {
        registration_status: 'REQUIRED',
        display_pattern: 'FREE_REGISTRATION',
        price_rows: [],
        note: '無料（要事前申込）',
        rule_id: 'RULE_FREE_EXPLICIT_REQUIRES_REG',
        rule_version: 1,
        needs_review: false,
      };
    }

    // 1c. Free confirmed, but registration requirement is unstated in source facts
    // Do NOT fabricate NOT_REQUIRED! Keep registration_status as UNKNOWN.
    return {
      registration_status: 'UNKNOWN',
      display_pattern: 'FREE',
      price_rows: [],
      note: '無料',
      rule_id: 'RULE_FREE_REG_UNSTATED',
      rule_version: 1,
      needs_review: false,
    };
  }

  // Rule 2: Exact "要チケット・パスポート" (57 events in NoMaps 2026)
  // Evaluated deterministically against officialCategories and NoMaps 2026 Ticket Policy.
  // Invariant: NEVER use title heuristics (e.g. title.includes("Meeeeeeeet")).
  if (raw === '要チケット・パスポート') {
    const isExplicitRequiredReg =
      /(?:観覧には事前申込が必要です|参加申込締切|参加には事前(?:登録|申込)が必要です|事前のお申し込みが必要です)/.test(
        desc
      );
    const regStatus: RegistrationStatus = isExplicitRequiredReg ? 'REQUIRED' : 'UNKNOWN';

    // 2a. Official Meetup: 'MEET UP' category (2 events)
    if (cats.includes('MEET UP')) {
      const priceRows: PriceRow[] = [
        { label: '一般', value: '6,000円', amount: 6000, currency: 'JPY' },
        { label: 'U35', value: '5,000円', amount: 5000, currency: 'JPY' },
        { label: '学生', value: '2,000円', amount: 2000, currency: 'JPY' },
      ];
      return {
        registration_status: regStatus,
        display_pattern: 'OFFICIAL_MEETUP',
        price_rows: priceRows,
        note: '公式Meetup（ギャラクシーパスポート：全回参加可 / NoMapsパスポート：1回参加可 / 学生パスポート：別途学生チケット2,000円が必要 / パスなし：一般6,000円・U35 5,000円・学生2,000円）',
        rule_id: 'RULE_TICKET_POLICY_OFFICIAL_MEETUP',
        rule_version: 2,
        needs_review: false,
      };
    }

    // 2b. CONFERENCE category (21 events, including multi-category sessions such as CONFERENCE+SOCIAL)
    // Conference sessions strictly require a NoMaps passport; no individual tickets are available for Conference.
    if (cats.includes('CONFERENCE')) {
      return {
        registration_status: regStatus,
        display_pattern: 'PASSPORT_ONLY',
        price_rows: [],
        note: 'NoMapsパスポートが必要（個別チケットなし）',
        rule_id: 'RULE_TICKET_POLICY_PASSPORT_ONLY',
        rule_version: 2,
        needs_review: false,
      };
    }

    // 2c. Separate category ticket: SOCIAL, CAREER, GLOBAL, FOOD (18 events)
    // Official Ticket Policy: Category tickets priced at 2,000 yen each.
    // Invariant: Do NOT use generic "単券" or imply session-specific individual tickets.
    // Use official category ticket names: "NoMaps SOCIALチケット", "NoMaps CAREERチケット", "NoMaps GLOBALチケット", "NoMaps FOODチケット".
    const categoryTicketMap: Record<string, string> = {
      SOCIAL: 'NoMaps SOCIALチケット',
      CAREER: 'NoMaps CAREERチケット',
      GLOBAL: 'NoMaps GLOBALチケット',
      FOOD: 'NoMaps FOODチケット',
    };
    const matchedCategory = ['SOCIAL', 'CAREER', 'GLOBAL', 'FOOD'].find((c) =>
      cats.includes(c)
    );
    if (matchedCategory) {
      const ticketLabel = categoryTicketMap[matchedCategory];
      const priceRows: PriceRow[] = [
        { label: ticketLabel, value: '2,000円', amount: 2000, currency: 'JPY' },
      ];
      return {
        registration_status: regStatus,
        display_pattern: 'PASS_OR_TICKET',
        price_rows: priceRows,
        note: `パスポートまたは${ticketLabel}（2,000円）が必要`,
        rule_id: 'RULE_TICKET_POLICY_PASS_OR_TICKET',
        rule_version: 2,
        needs_review: false,
      };
    }

    // 2d. Passport Only: All other categories without separate ticket sales (16 events: GOVERNMENT, STARTUP, etc.)
    // Official Ticket Policy: "こちらの一覧に記載のあるカテゴリー以外については、個別チケットのご用意はございません。ご参加を希望される場合は、各種パスポートをお買い求めください。"
    return {
      registration_status: regStatus,
      display_pattern: 'PASSPORT_ONLY',
      price_rows: [],
      note: 'NoMapsパスポートが必要（個別チケットなし）',
      rule_id: 'RULE_TICKET_POLICY_PASSPORT_ONLY',
      rule_version: 2,
      needs_review: false,
    };
  }

  // Rule 3: Mixed Municipal Free (2 events)
  // "■ 市町村職員の方：無料（※別途ご案内する研修申込が必要です）　  ■ その他の方：要チケット・パスポート"
  if (
    raw.includes('市町村職員の方：無料') &&
    raw.includes('要チケット・パスポート')
  ) {
    return {
      registration_status: 'PARTIAL',
      display_pattern: 'PARTIAL_REGISTRATION',
      price_rows: [],
      note: '市町村職員：無料（要研修申込） / その他：要チケット・パスポート',
      rule_id: 'RULE_PARTIAL_MUNICIPAL_FREE',
      rule_version: 1,
      needs_review: false,
    };
  }

  // Rule 4: Explicit Paid Ticket with Price Row (1 event)
  // "前売りチケット ¥3,000 (Peatixにて販売)"
  if (raw === '前売りチケット ¥3,000 (Peatixにて販売)') {
    const priceRows: PriceRow[] = [
      {
        label: '前売りチケット',
        value: '¥3,000',
        amount: 3000,
        currency: 'JPY',
      },
    ];
    return {
      registration_status: 'REQUIRED',
      display_pattern: 'SPECIAL',
      price_rows: priceRows,
      note: '前売りチケット ¥3,000 (Peatixにて販売)',
      rule_id: 'RULE_EXPLICIT_PAID_TICKET',
      rule_version: 1,
      needs_review: false,
    };
  }

  // Rule 5: Age restriction & registration (2 events)
  // "原則18歳以上、要申込"
  if (raw === '原則18歳以上、要申込') {
    return {
      registration_status: 'REQUIRED',
      display_pattern: 'UNKNOWN',
      price_rows: [],
      note: '原則18歳以上、要申込（参加条件・料金は詳細をご確認ください）',
      rule_id: 'RULE_AGE_LIMIT_REGISTRATION',
      rule_version: 1,
      needs_review: true, // Pricing unverified
    };
  }

  // Rule 6: Registration or external link only, pricing unknown (9 events)
  const isExternalRegOnly =
    /別途申込必要|フォームより申込|参加フォームより申込|Peatixイベントページより事前申し込み|別途申込が必要|要事前申し込み|https?:\/\//.test(
      raw
    );
  if (isExternalRegOnly) {
    return {
      registration_status: 'REQUIRED',
      display_pattern: 'UNKNOWN',
      price_rows: [],
      note: '別途申込が必要（参加条件・料金は詳細をご確認ください）',
      rule_id: 'RULE_EXTERNAL_REGISTRATION_ONLY',
      rule_version: 1,
      needs_review: true, // Pricing unverified
    };
  }

  // Rule 7: Explicit "その他" (7 events)
  if (raw === 'その他') {
    return {
      registration_status: 'UNKNOWN',
      display_pattern: 'UNKNOWN',
      price_rows: [],
      note: '参加条件は詳細をご確認ください',
      rule_id: 'RULE_EXPLICIT_OTHER',
      rule_version: 1,
      needs_review: true,
    };
  }

  // Fallback: Unknown raw string
  return {
    registration_status: 'UNKNOWN',
    display_pattern: 'UNKNOWN',
    price_rows: [],
    note: raw || '参加条件は詳細をご確認ください',
    rule_id: 'RULE_SAFE_FALLBACK',
    rule_version: 1,
    needs_review: true,
  };
}

/**
 * Deterministic human-readable display string for public EventCard presentation.
 */
export function getParticipationDisplayText(
  p: Pick<ParticipationDisplay, 'display_pattern' | 'note' | 'price_rows'>
): string {
  switch (p.display_pattern) {
    case 'FREE':
      return p.note ?? '無料';
    case 'FREE_REGISTRATION':
      return p.note ?? '無料（要事前申込）';
    case 'PASS_OR_TICKET':
      if (p.price_rows && p.price_rows.length > 0) {
        const primary = p.price_rows[0];
        const shortTicket = primary.label.replace(/^NoMaps\s*/i, '');
        return `パスポートまたは${shortTicket}（${primary.value}）`;
      }
      return p.note ?? 'パスポートまたはカテゴリチケットが必要';
    case 'PASSPORT_ONLY':
      return p.note ?? 'パスポートが必要（個別チケットなし）';
    case 'PARTIAL_REGISTRATION':
      return p.note ?? '条件付き無料（一部要パス）';
    case 'SPECIAL':
      if (p.price_rows && p.price_rows.length > 0) {
        return p.price_rows.map((r) => `${r.label} ${r.value}`).join(' / ');
      }
      return p.note ?? '特別参加条件';
    case 'OFFICIAL_MEETUP':
      if (p.price_rows && p.price_rows.length > 0) {
        const prices = p.price_rows.map((r) => `${r.label} ${r.value}`).join(' / ');
        return `公式Meetup（${prices} ※パス種別に応じた適用あり）`;
      }
      return p.note ?? '公式Meetup';
    case 'UNKNOWN':
    default:
      return p.note ?? '参加条件は詳細をご確認ください';
  }
}

export interface ExistingParticipationDbState {
  registration_status?: string | null;
  registrationStatus?: string | null;
  display_pattern?: string | null;
  displayPattern?: string | null;
  price_rows?: any;
  priceRows?: any;
  note?: string | null;
  rule_id?: string | null;
  ruleId?: string | null;
  rule_version?: number | null;
  ruleVersion?: number | null;
  needs_review?: boolean | null;
  needsReview?: boolean | null;
}

/**
 * Checks whether the current database normalized state exactly matches the newly resolved normalized state.
 * Returns true if all 7 normalized fields are equal (idempotent no-op), false if there is any difference.
 */
export function isParticipationFactEqual(
  current: ExistingParticipationDbState,
  next: NormalizedParticipation
): boolean {
  const curReg = current.registration_status ?? current.registrationStatus ?? null;
  if (curReg !== next.registration_status) return false;

  const curPat = current.display_pattern ?? current.displayPattern ?? null;
  if (curPat !== next.display_pattern) return false;

  const curNote = current.note ?? null;
  const nextNote = next.note ?? null;
  if (curNote !== nextNote) return false;

  const curRuleId = current.rule_id ?? current.ruleId ?? null;
  const nextRuleId = next.rule_id ?? null;
  if (curRuleId !== nextRuleId) return false;

  const curRuleVer = current.rule_version ?? current.ruleVersion ?? null;
  const nextRuleVer = next.rule_version ?? null;
  if (curRuleVer !== nextRuleVer) return false;

  const curNeedsReview = Boolean(current.needs_review ?? current.needsReview);
  const nextNeedsReview = Boolean(next.needs_review);
  if (curNeedsReview !== nextNeedsReview) return false;

  // JSON comparison for price_rows
  const rawCurRows = current.price_rows ?? current.priceRows;
  const curRows = Array.isArray(rawCurRows) ? rawCurRows : [];
  const nextRows = Array.isArray(next.price_rows) ? next.price_rows : [];
  if (curRows.length !== nextRows.length) return false;
  if (JSON.stringify(curRows) !== JSON.stringify(nextRows)) return false;

  return true;
}


