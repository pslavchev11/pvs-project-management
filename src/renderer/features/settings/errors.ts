import type { TFunction } from 'i18next';
import type { PpmError } from '../../../shared/result';
import { ApiError } from '../../data/queries';
import { errorText } from '../../lib/labels';

const detail = (error: PpmError, key: string): string | null => {
  const d = error.details as Record<string, unknown> | null;
  const v = d && typeof d === 'object' ? d[key] : undefined;
  return typeof v === 'string' ? v : null;
};

/** A GitHub or systems failure in words the user can act on; falls back to main's own message. */
export function settingsErrorText(t: TFunction, e: unknown, lng?: string): string {
  if (!(e instanceof ApiError)) return t('errors.generic', { message: e instanceof Error ? e.message : String(e) });
  const { error } = e;
  switch (error.code) {
    case 'NOT_CONNECTED':
      return t('settings.errors.notConnected');
    case 'RATE_LIMITED': {
      const at = detail(error, 'resetAt');
      const time = at ? new Date(at).toLocaleTimeString(lng, { hour: '2-digit', minute: '2-digit' }) : '?';
      return t('settings.errors.rateLimited', { time });
    }
    case 'ORG_REPO':
      return t('settings.errors.orgRepo');
    case 'EXTERNAL':
      return error.message;
    case 'VALIDATION': {
      const code = detail(error, 'code');
      return code ? t(`settings.errors.${code}`, { defaultValue: error.message }) : error.message;
    }
    default:
      return errorText(t, error);
  }
}
