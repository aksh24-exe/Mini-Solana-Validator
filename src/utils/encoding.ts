import bs58 from 'bs58';
import crypto from 'crypto';

export function toBase58(buffer: Buffer | Uint8Array): string {
  return bs58.encode(buffer);
}

export function fromBase58(str: string): Buffer {
  return Buffer.from(bs58.decode(str));
}

export function toBase64(buffer: Buffer | Uint8Array): string {
  return Buffer.from(buffer).toString('base64');
}

export function fromBase64(str: string): Buffer {
  return Buffer.from(str, 'base64');
}

export function randomBase58(byteLength = 64): string {
  return bs58.encode(crypto.randomBytes(byteLength));
}
