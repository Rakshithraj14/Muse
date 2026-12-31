/** Shortest number that may be compared without its country code. */
const MIN_NATIONAL_DIGITS = 8;

interface PhoneNumber {
  /** Digits without "+", "00" or the leading zeros used for calls inside a country. */
  digits: string;
  /** Whether it was written with a country code. */
  international: boolean;
}

/** The first number in a phone field, without its extension or the "(0)" in "+44 (0)20". */
export function mainNumber(phone: string): string {
  const first = phone.split(/[/,;|]/).find((part) => /\d/.test(part)) ?? "";
  return first.replace(/\(0\)/, "").replace(/\s*(?:extn?|x)[\s.:]*\d+\s*$/i, "").trim();
}

/**
 * India, UK, Germany, France, Australia and the UAE: a zero after these country codes is only
 * for calls inside the country. Elsewhere, such as in Italy, it can be part of the number.
 */
const ZERO_AFTER_COUNTRY = /^(91|44|49|33|61|971)0+/;

function parsePhone(phone: string): PhoneNumber {
  const main = mainNumber(phone);
  const written = main.replace(/\D/g, "");
  // Also after a label, as in "M: +44 20 7946 0958".
  const international = /^[^\d+]*\+/.test(main) || written.startsWith("00");
  const digits = written.replace(/^0+/, "");
  return { digits: international ? digits.replace(ZERO_AFTER_COUNTRY, "$1") : digits, international };
}

/** The number for a "tel:" link, or "" if there is none. */
export function dialNumber(phone: string): string {
  const { digits, international } = parsePhone(phone);
  return international && digits ? `+${digits}` : mainNumber(phone).replace(/\D/g, "");
}

/** Whether two numbers reach the same phone: "+91 98450 12345" and "098450-12345" do. */
export function samePhone(left: string, right: string): boolean {
  const a = parsePhone(left);
  const b = parsePhone(right);
  if (!a.digits || !b.digits) return false;
  if (a.digits === b.digits) return true;
  if (a.international && b.international) return false;
  const [short, long] = a.digits.length < b.digits.length ? [a, b] : [b, a];
  // The shorter one can only lack the country code if it was not written with one.
  return (
    !short.international &&
    short.digits.length >= MIN_NATIONAL_DIGITS &&
    long.digits.length - short.digits.length <= 3 &&
    long.digits.endsWith(short.digits)
  );
}

/**
 * The number as WhatsApp needs it: country code first, digits only. A ten-digit number that
 * looks like an Indian mobile gets 91. Null when the country cannot be told.
 */
export function whatsappNumber(phone: string): string | null {
  const { digits, international } = parsePhone(phone);
  if (international) return digits.length >= 8 && digits.length <= 15 ? digits : null;
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  return /^91[6-9]\d{9}$/.test(digits) ? digits : null;
}
