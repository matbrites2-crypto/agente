const PIN_PREFIX = 'nexo_pin_hash_';

export async function hashUserPin(uid: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`${uid}:${pin.trim()}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getStoredPinHash(uid: string): string | null {
  try {
    return localStorage.getItem(`${PIN_PREFIX}${uid}`);
  } catch {
    return null;
  }
}

export function setStoredPinHash(uid: string, hash: string): void {
  try {
    localStorage.setItem(`${PIN_PREFIX}${uid}`, hash);
  } catch {
    // ignore storage errors
  }
}

export function clearStoredPinHash(uid: string): void {
  try {
    localStorage.removeItem(`${PIN_PREFIX}${uid}`);
  } catch {
    // ignore storage errors
  }
}
