import { useTranslation } from 'react-i18next';
import { clubBadgeUrl } from '../api/endpoints.ts';

export function PositionTag({ position }: { position: string }) {
  const { t } = useTranslation();
  const known = ['GK', 'DF', 'MF', 'FW'].includes(position);
  return (
    <span className={`pos pos-${position.toLowerCase()}`} title={known ? t(`positions.${position}`) : position}>
      {known ? t(`positions.short.${position}`) : position}
    </span>
  );
}

export function ClubBadge({ clubId, name, size = 32 }: { clubId: number; name: string; size?: number }) {
  const { t } = useTranslation();
  return (
    <img
      className="club-badge"
      src={clubBadgeUrl(clubId)}
      alt={t('clubs.badgeAlt', { name })}
      width={size}
      height={size}
      loading="lazy"
    />
  );
}

export function Stars({ count, max = 6 }: { count: number; max?: number }) {
  const { t } = useTranslation();
  return (
    <span className="stars" aria-label={t('scoreBoard.stars', { count })} title={t('scoreBoard.stars', { count })}>
      <span aria-hidden="true">
        {'★'.repeat(count)}
        <span className="stars-empty">{'☆'.repeat(Math.max(0, max - count))}</span>
      </span>
    </span>
  );
}

export function RatingBar({ label, value }: { label: string; value: number | null }) {
  const v = value ?? 0;
  const tone = v >= 80 ? 'high' : v >= 65 ? 'mid' : 'low';
  return (
    <div className="rating">
      <span className="rating-label">{label}</span>
      <span className="rating-track" aria-hidden="true">
        <span className={`rating-fill rating-${tone}`} style={{ width: `${Math.min(100, v)}%` }} />
      </span>
      <span className="rating-value">{value ?? '–'}</span>
    </div>
  );
}
