import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PaynowClient, parsePairs } from '../src/payments/paynow.client';

/**
 * Paynow's official Node SDK (npm "paynow" 2.2.2, src/paynow.ts), copied step by step:
 * buildMobile() puts the fields in this order, passes every value through encodeURI(),
 * then generateHash() joins the values (all but "hash"), appends integrationKey.toLowerCase()
 * and takes SHA-512 in upper-case hex.
 */
function officialBuildMobile(o: { id: string; key: string; resultUrl: string; returnUrl: string; reference: string; amount: number; info: string; authEmail: string; phone: string; method: string }) {
  const data: Record<string, string> = {
    resulturl: o.resultUrl,
    returnurl: o.returnUrl,
    reference: o.reference,
    amount: o.amount.toString(),
    id: o.id,
    additionalinfo: o.info,
    authemail: o.authEmail,
    phone: o.phone,
    method: o.method,
    status: 'Message',
  };
  for (const k of Object.keys(data)) data[k] = encodeURI(data[k]!);
  let s = '';
  for (const k of Object.keys(data)) if (k !== 'hash') s += data[k];
  s += o.key.toLowerCase();
  data.hash = createHash('sha512').update(s, 'utf8').digest('hex').toUpperCase();
  return data;
}

describe('Paynow signing matches the official SDK', () => {
  const key = '3e9fed89-60e1-4ce5-ab6e-6b1eb2d4f977';

  for (const [label, amountCents, sdkAmount] of [['whole dollars', 1000, 10], ['cents', 150, 1.5], ['one dollar', 100, 1]] as const) {
    it(`mobile money, ${label}`, async () => {
      let body = '';
      const client = new PaynowClient({ integrationId: '12345', integrationKey: key, authEmail: 'merchant@betprostar.com' }, (async (_u: unknown, init?: RequestInit) => {
        body = String(init?.body);
        return new Response('status=Error&error=stop', { status: 200 });
      }) as typeof fetch);
      await client
        .initiate({ reference: 'BPSD7', amountCents, method: 'ecocash', phone: '0780784537', resultUrl: 'https://betprostar.com/api/v1/payments/paynow/result', returnUrl: 'https://betprostar.com/deposit?payment=7' })
        .catch(() => undefined);
      const sent = parsePairs(body); // what Paynow reads after decoding the form

      const official = officialBuildMobile({
        id: '12345',
        key,
        resultUrl: 'https://betprostar.com/api/v1/payments/paynow/result',
        returnUrl: 'https://betprostar.com/deposit?payment=7',
        reference: 'BPSD7',
        amount: sdkAmount,
        info: 'BetProStar-deposit-BPSD7',
        authEmail: 'merchant@betprostar.com',
        phone: '0780784537',
        method: 'ecocash',
      });
      // Same fields in the same order.
      expect(sent.map(([k]) => k)).toEqual(Object.keys(official));
      // Same values, apart from how the amount is written ("10.00" vs "10").
      for (const [k, v] of sent) if (k !== 'hash' && k !== 'amount') expect(v, k).toBe(official[k]);
      // With the SDK's amount format our hash is identical to the SDK's.
      const withSdkAmount = sent.filter(([k]) => k !== 'hash').map(([k, v]): [string, string] => [k, k === 'amount' ? official.amount! : v]);
      const { paynowHash } = await import('../src/payments/paynow.client');
      expect(paynowHash(withSdkAmount, key)).toBe(official.hash);
      // And the hash we sent is correct for the values we sent.
      expect(sent.find(([k]) => k === 'hash')![1]).toBe(paynowHash(sent.filter(([k]) => k !== 'hash'), key));
    });
  }
});
