const EMAIL = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** An IBAN such as MN12 0005 0050 0012 3456. */
const IBAN = /\b[A-Z]{2}\d{2}(?:[ -]?\d){10,30}\b/g;

/**
 * A date such as 2026-12-01 or 01.12.2026, as the first group, or else digits in a run, with
 * spaces, dashes, dots or brackets between them: a phone, card or account.
 */
const DIGITS =
  /\b((?:19|20)\d\d[-.](?:0\d|1[0-2])[-.][0-3]\d|[0-3]\d[-.](?:0\d|1[0-2])[-.](?:19|20)\d\d)\b|\+?\(?\d(?:(?:[  ()-]+|\.)?\d)*/g;

/** A price with dots between its thousands, such as 12.500.000. */
const PRICE = /^\d{1,3}(?:\.\d{3})+$/;

/**
 * `text` with emails, phone numbers (8 to 11 digits, as Mongolia's 8) and card or account numbers
 * (12 digits or more) masked as `[EMAIL]`, `[PHONE]` and `[ACCOUNT]`. Dates stay. Scrubbing twice
 * changes nothing.
 */
export const scrub = (text: string) =>
  text
    .replace(EMAIL, '[EMAIL]')
    .replace(IBAN, '[ACCOUNT]')
    .replace(DIGITS, (found: string, date?: string) => {
      const digits = found.replace(/\D/g, '').length;

      if (date || digits < 8 || PRICE.test(found)) return found;

      return digits >= 12 ? '[ACCOUNT]' : '[PHONE]';
    });
