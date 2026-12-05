import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';

export interface ParsedPhone {
  /** E.164, e.g. +254712345678 */
  e164: string;
  country: string;
}

export function isCountryCode(value: string): value is CountryCode {
  return (getCountries() as string[]).includes(value);
}

/**
 * Parses what a player typed (local "0712 345 678" or international "+254 712 345 678")
 * into E.164. Returns null unless it is a valid mobile-capable number.
 */
export function normalizePhone(input: string, defaultCountry?: string): ParsedPhone | null {
  const cleaned = input.trim().slice(0, 40);
  if (!/^[+0-9()\-.\s]{4,40}$/.test(cleaned)) return null;
  const country = defaultCountry && isCountryCode(defaultCountry) ? defaultCountry : undefined;
  const parsed = parsePhoneNumberFromString(cleaned, country);
  if (!parsed || !parsed.isValid() || !parsed.country) return null;
  const type = parsed.getType();
  // Accounts need a mobile number (mobile money, contact by support). "FIXED_LINE_OR_MOBILE" is allowed where countries don't distinguish.
  if (type && type !== 'MOBILE' && type !== 'FIXED_LINE_OR_MOBILE') return null;
  return { e164: parsed.number, country: parsed.country };
}

export function callingCode(country: string): string {
  return isCountryCode(country) ? `+${getCountryCallingCode(country)}` : '';
}

/** +254712345678 → +254 ••• ••• 678 (for showing where a code was sent). */
export function maskPhone(e164: string): string {
  if (e164.length < 8) return e164;
  return `${e164.slice(0, 4)} ••• ••• ${e164.slice(-3)}`;
}

/** Player password rules (admins have stricter ones). Returns an error message or null. */
export function playerPasswordProblem(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (password.length > 128) return 'Password is too long';
  if (!/[a-z]/i.test(password) || !/[0-9]/.test(password)) return 'Password must contain letters and numbers';
  return null;
}
