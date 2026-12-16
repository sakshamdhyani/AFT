/** IANA time zones known to this browser, UTC first. */
export function timeZones(): string[] {
  const list =
    (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ??
    [];
  return ['UTC', ...list.filter((z) => z !== 'UTC')];
}

export const LANGUAGES = [{ value: 'en', label: 'English' }];

export const languageLabel = (code: string) => LANGUAGES.find((l) => l.value === code)?.label ?? code;
