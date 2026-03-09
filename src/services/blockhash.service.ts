import crypto from 'crypto';
import bs58 from 'bs58';

const validBlockhashes = new Set<string>();
let currentBlockhash: string | null = null;

/** Generate a new valid blockhash and track it */
export function generateBlockhash(): string {
  const bytes = crypto.randomBytes(32);
  const hash = bs58.encode(bytes);
  validBlockhashes.add(hash);
  currentBlockhash = hash;
  return hash;
}

/** Check whether the server ever issued this blockhash */
export function isValidBlockhash(hash: string): boolean {
  return validBlockhashes.has(hash);
}

/** Return the most-recently-generated blockhash (creates one if none) */
export function getCurrentBlockhash(): string {
  if (!currentBlockhash) generateBlockhash();
  return currentBlockhash!;
}

// Seed with an initial blockhash on module load
generateBlockhash();
