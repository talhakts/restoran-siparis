import crypto from 'node:crypto';

const PIN_REGEX = /^\d{4}$/;
const SCRYPT_KEY_LEN = 64;

export function isValidPinFormat(pin: string): boolean {
  return PIN_REGEX.test(pin);
}

/**
 * Hashes a 4-digit PIN using scrypt with a random 16-byte salt.
 */
export function hashPin(pin: string): string {
  if (!isValidPinFormat(pin)) {
    throw new Error('PIN tam olarak 4 rakamdan oluşmalıdır.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, SCRYPT_KEY_LEN).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Verifies a 4-digit PIN against a stored scrypt salt:hash string in constant time.
 */
export function verifyPin(pin: string, storedHash: string): boolean {
  if (!isValidPinFormat(pin)) {
    return false;
  }

  const parts = storedHash.split(':');
  if (parts.length !== 2) {
    return false;
  }

  const [salt, keyHex] = parts;
  if (!salt || !keyHex) {
    return false;
  }

  const storedBuffer = Buffer.from(keyHex, 'hex');
  if (storedBuffer.length !== SCRYPT_KEY_LEN) {
    return false;
  }

  const derivedBuffer = crypto.scryptSync(pin, salt, SCRYPT_KEY_LEN);
  return crypto.timingSafeEqual(storedBuffer, derivedBuffer);
}

/**
 * Computes a deterministic keyed HMAC lookup token for O(1) PIN user lookup.
 */
export function computePinLookup(businessId: string, pin: string, secret: string): string {
  if (!isValidPinFormat(pin)) {
    throw new Error('PIN tam olarak 4 rakamdan oluşmalıdır.');
  }
  if (!secret || secret.length < 8) {
    throw new Error('APP_SECRET en az 8 karakter olmalıdır.');
  }

  return crypto
    .createHmac('sha256', secret)
    .update(`${businessId}:${pin}`)
    .digest('hex');
}
