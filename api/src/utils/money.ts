import crypto from 'node:crypto';

/**
 * Money & quantity arithmetic using integer minor units (cents = 100, qty = 1000, cost = 10000)
 * so floating-point drift never happens in Node.
 */
export function toCents(val: string | number): bigint {
  const s = typeof val === 'number' ? val.toFixed(2) : val.trim();
  const neg = s.startsWith('-');
  const abs = neg ? s.slice(1) : s;
  const [whole = '0', frac = ''] = abs.split('.');
  const cents = BigInt(whole) * 100n + BigInt((frac + '00').slice(0, 2));
  return neg ? -cents : cents;
}

export function fromCents(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

export function toMilliQty(val: string | number): bigint {
  const s = typeof val === 'number' ? val.toFixed(3) : val.trim();
  const neg = s.startsWith('-');
  const abs = neg ? s.slice(1) : s;
  const [whole = '0', frac = ''] = abs.split('.');
  const milli = BigInt(whole) * 1000n + BigInt((frac + '000').slice(0, 3));
  return neg ? -milli : milli;
}

export function fromMilliQty(milli: bigint): string {
  const neg = milli < 0n;
  const abs = neg ? -milli : milli;
  const whole = abs / 1000n;
  const frac = (abs % 1000n).toString().padStart(3, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

export function toMicroCost(val: string | number): bigint {
  const s = typeof val === 'number' ? val.toFixed(4) : val.trim();
  const [whole = '0', frac = ''] = s.split('.');
  return BigInt(whole) * 10000n + BigInt((frac + '0000').slice(0, 4));
}

export function fromMicroCost(micro: bigint): string {
  const whole = micro / 10000n;
  const frac = (micro % 10000n).toString().padStart(4, '0');
  return `${whole}.${frac}`;
}

/**
 * Computes line value = roundHalfUp((milliQty * microCost) / 10_000_000) in cents.
 */
export function computeValueCents(milliQty: bigint, microCost: bigint): bigint {
  const num = milliQty * microCost; // 10^-7 dollars = 10^-5 cents
  const divisor = 100000n;
  const sign = num < 0n ? -1n : 1n;
  const abs = num < 0n ? -num : num;
  return sign * ((abs + divisor / 2n) / divisor);
}

export function newId(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}
