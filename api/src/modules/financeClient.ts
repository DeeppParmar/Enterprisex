import { env } from '../config/env.js';

export async function callFinanceService<TReq extends Record<string, unknown>, TRes>(
  path: string,
  body: TReq,
  requestId: string
): Promise<TRes> {
  const res = await fetch(`${env.financeServiceUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Service-Token': env.financeServiceToken,
      'X-Request-Id': requestId,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Finance service error (${res.status}): ${txt}`);
  }
  return (await res.json()) as TRes;
}
