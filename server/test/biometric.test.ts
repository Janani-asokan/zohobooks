import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { config } from '../src/config';
import { BIOMETRIC_V_GCM, BIOMETRIC_V_PLAIN, biometricKeyMalformed, biometricKeyReady, openTemplate, sealTemplate } from '../src/services/biometric';

const KEY = crypto.randomBytes(32).toString('hex');
const sample = () => crypto.randomBytes(512); // an ISO 19794-2 template is a few hundred bytes
let saved = '';
beforeEach(() => { saved = config.biometricKey; config.biometricKey = KEY; });
afterEach(() => { config.biometricKey = saved; vi.unstubAllGlobals(); });

describe('fingerprint templates at rest', () => {
  it('seals and opens a template, and the sealed bytes carry none of the original', () => {
    const plain = sample();
    const { blob, version } = sealTemplate(plain);
    expect(version).toBe(BIOMETRIC_V_GCM);
    expect(blob.includes(plain)).toBe(false);
    expect(blob.length).toBe(plain.length + 12 + 16); // IV + GCM tag + ciphertext
    expect(openTemplate(blob, version)!.equals(plain)).toBe(true);
  });

  it('seals the same finger differently every time, so rows cannot be matched by eye', () => {
    const plain = sample();
    expect(sealTemplate(plain).blob.equals(sealTemplate(plain).blob)).toBe(false);
  });

  it('refuses to open with the wrong key instead of returning rubbish', () => {
    const { blob, version } = sealTemplate(sample());
    config.biometricKey = crypto.randomBytes(32).toString('hex');
    expect(openTemplate(blob, version)).toBeNull();
  });

  it('refuses a tampered row (GCM authenticates as well as encrypts)', () => {
    const { blob, version } = sealTemplate(sample());
    blob[blob.length - 1] ^= 0xff;
    expect(openTemplate(blob, version)).toBeNull();
  });

  it('still reads a plaintext row enrolled before sealing existed', () => {
    const plain = sample();
    expect(openTemplate(plain, BIOMETRIC_V_PLAIN)!.equals(plain)).toBe(true);
  });

  it('refuses to store a fingerprint when no key is configured, rather than writing it in the clear', () => {
    config.biometricKey = '';
    expect(biometricKeyReady()).toBe(false);
    expect(() => sealTemplate(sample())).toThrow(/BIOMETRIC_KEY is not set/);
  });

  it('tells a malformed key apart from a missing one', () => {
    config.biometricKey = 'not-a-real-key';
    expect(biometricKeyReady()).toBe(false);
    expect(biometricKeyMalformed()).toBe(true);
    expect(() => sealTemplate(sample())).toThrow(/not a 32-byte key/);
  });

  it('takes the key as base64 as well as hex', () => {
    const raw = crypto.randomBytes(32);
    const plain = sample();
    config.biometricKey = raw.toString('hex');
    const { blob, version } = sealTemplate(plain);
    config.biometricKey = raw.toString('base64');
    expect(openTemplate(blob, version)!.equals(plain)).toBe(true);
  });

  it('never puts template bytes in an error message', () => {
    config.biometricKey = '';
    const plain = sample();
    try { sealTemplate(plain); } catch (e) {
      expect(String((e as Error).message)).not.toContain(plain.toString('base64').slice(0, 24));
    }
  });
});
