import { describe, expect, it } from 'vitest';
import { callingCode, maskPhone, normalizePhone, playerPasswordProblem } from './phone';

describe('normalizePhone', () => {
  it('turns local numbers into E.164 using the chosen country', () => {
    expect(normalizePhone('0712 345 678', 'KE')).toEqual({ e164: '+254712345678', country: 'KE' });
    expect(normalizePhone('0803 123 4567', 'NG')).toEqual({ e164: '+2348031234567', country: 'NG' });
    expect(normalizePhone('077 123 4567', 'ZW')).toEqual({ e164: '+263771234567', country: 'ZW' });
  });
  it('accepts international format regardless of chosen country', () => {
    expect(normalizePhone('+44 7400 123456', 'KE')).toEqual({ e164: '+447400123456', country: 'GB' });
  });
  it('rejects invalid numbers, landlines and junk', () => {
    expect(normalizePhone('12345', 'KE')).toBeNull();
    expect(normalizePhone('+44 20 7946 0958')).toBeNull(); // London landline
    expect(normalizePhone('<script>', 'KE')).toBeNull();
    expect(normalizePhone('', 'KE')).toBeNull();
  });
});

describe('helpers', () => {
  it('masks phone numbers', () => expect(maskPhone('+254712345678')).toBe('+254 ••• ••• 678'));
  it('gives calling codes', () => {
    expect(callingCode('KE')).toBe('+254');
    expect(callingCode('XX')).toBe('');
  });
  it('checks player passwords', () => {
    expect(playerPasswordProblem('short1')).toMatch(/8/);
    expect(playerPasswordProblem('lettersonly')).toMatch(/numbers/);
    expect(playerPasswordProblem('goodpass1')).toBeNull();
  });
});

describe('Zimbabwe mobile money numbers', () => {
  it('Econet 077, 078 and the new 079 numbers are EcoCash numbers; others are not', async () => {
    const { mobileMoneyNumber } = await import('./payments');
    expect(mobileMoneyNumber('0791 234 567', 'ecocash')).toEqual({ e164: '+263791234567', local: '0791234567' });
    expect(mobileMoneyNumber('+263 78 123 4567', 'ecocash')).toEqual({ e164: '+263781234567', local: '0781234567' });
    expect(mobileMoneyNumber('0771234567', 'ecocash')).toEqual({ e164: '+263771234567', local: '0771234567' });
    expect(mobileMoneyNumber('0711234567', 'ecocash')).toBeNull();
    expect(mobileMoneyNumber('0731234567', 'ecocash')).toBeNull();
  });
  it('079 numbers can be used for an account', () => {
    expect(normalizePhone('0791 234 567', 'ZW')).toEqual({ e164: '+263791234567', country: 'ZW' });
  });
});
