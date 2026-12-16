export function decimalStringToCents(amount: string): number {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount);
  if (!match) {
    throw new Error('Montant invalide');
  }

  const whole = Number(match[1]);
  const fraction = match[2] ?? '';
  const hundredths = Number((fraction + '00').slice(0, 2));
  const remainder = fraction.slice(2);
  let cents = whole * 100 + hundredths;

  if (remainder.length > 0 && Number(remainder[0]) >= 5) {
    cents += 1;
  }

  if (!Number.isSafeInteger(cents)) {
    throw new Error('Montant hors limite');
  }

  return cents;
}
