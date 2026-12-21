import { useTranslation } from 'react-i18next';

/** Always-visible, non-dismissible warning shown on every page. */
export function WarningBanner() {
  const { t } = useTranslation();
  return (
    <div className="warning-banner" role="alert">
      {t('warning.banner')}
    </div>
  );
}
