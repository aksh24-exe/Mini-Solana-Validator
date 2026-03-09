import {
  Transaction,
  VersionedTransaction,
  PublicKey,
  TransactionInstruction,
  AccountMeta,
} from '@solana/web3.js';
import bs58 from 'bs58';
import ledger from '../db/ledger';
import { isValidBlockhash } from './blockhash.service';
import { verifySignature } from '../utils/crypto';
import { execute as executeSystem } from './programs/system.program';
import { execute as executeToken } from './programs/token.program';
import { execute as executeAta } from './programs/ata.program';

const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

export async function processTransaction(encodedTx: string): Promise<string> {
  const txBuffer = Buffer.from(encodedTx, 'base64');

  // Choose parser based on version prefix bit
  const isVersioned = (txBuffer[0] & 0x80) !== 0;

  if (isVersioned) {
    return processVersioned(txBuffer);
  } else {
    return processLegacy(txBuffer);
  }
}

// ─── Legacy transaction (Transaction.from) ────────────────────────────────────

function processLegacy(txBuffer: Buffer): string {
  let tx: Transaction;
  try {
    tx = Transaction.from(txBuffer);
  } catch (err: any) {
    throw new Error(`Failed to deserialize transaction: ${err.message}`);
  }

  if (!isValidBlockhash(tx.recentBlockhash!)) {
    throw new Error(`Invalid or unknown blockhash: ${tx.recentBlockhash}`);
  }

  // Verify all signatures
  const messageBytes = tx.serializeMessage();
  for (const { publicKey, signature } of tx.signatures) {
    if (!signature) {
      throw new Error(`Missing signature for ${publicKey.toBase58()}`);
    }
    if (signature.every((b) => b === 0)) {
      throw new Error(`All-zero signature for ${publicKey.toBase58()}`);
    }
    if (!verifySignature(messageBytes, signature, publicKey.toBytes())) {
      throw new Error(`Invalid signature for ${publicKey.toBase58()}`);
    }
  }

  // Execute instructions atomically
  const snapshot = ledger.snapshot();
  try {
    for (const instruction of tx.instructions) {
      dispatch(instruction);
    }
  } catch (err) {
    ledger.restore(snapshot);
    throw err;
  }

  ledger.incrementSlot();
  const sigBase58 = bs58.encode(tx.signatures[0].signature!);
  ledger.recordSignature(sigBase58, ledger.getSlot());
  return sigBase58;
}

// ─── Versioned transaction (VersionedTransaction.deserialize) ─────────────────

function processVersioned(txBuffer: Buffer): string {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(txBuffer);
  } catch (err: any) {
    throw new Error(`Failed to deserialize versioned transaction: ${err.message}`);
  }

  const message = tx.message;

  if (!isValidBlockhash(message.recentBlockhash)) {
    throw new Error(`Invalid or unknown blockhash: ${message.recentBlockhash}`);
  }

  const messageBytes = message.serialize();
  const accountKeys = message.staticAccountKeys;
  const numSigners = message.header.numRequiredSignatures;

  // Verify signatures
  for (let i = 0; i < numSigners; i++) {
    const sig = tx.signatures[i];
    const pubkey = accountKeys[i];
    if (!sig || sig.every((b) => b === 0)) {
      throw new Error(`Missing or zero signature for ${pubkey.toBase58()}`);
    }
    if (!verifySignature(messageBytes, sig, pubkey.toBytes())) {
      throw new Error(`Invalid signature for ${pubkey.toBase58()}`);
    }
  }

  // Convert compiled instructions to TransactionInstruction format
  const instructions: TransactionInstruction[] = message.compiledInstructions.map((ci) => {
    const programId = accountKeys[ci.programIdIndex];
    const keys: AccountMeta[] = ci.accountKeyIndexes.map((idx) => ({
      pubkey: accountKeys[idx],
      isSigner: idx < numSigners,
      isWritable: message.isAccountWritable(idx),
    }));
    return new TransactionInstruction({
      programId,
      keys,
      data: Buffer.from(ci.data),
    });
  });

  // Execute atomically
  const snapshot = ledger.snapshot();
  try {
    for (const instruction of instructions) {
      dispatch(instruction);
    }
  } catch (err) {
    ledger.restore(snapshot);
    throw err;
  }

  ledger.incrementSlot();
  const sigBase58 = bs58.encode(tx.signatures[0]);
  ledger.recordSignature(sigBase58, ledger.getSlot());
  return sigBase58;
}

// ─── Program dispatcher ───────────────────────────────────────────────────────

function dispatch(instruction: TransactionInstruction): void {
  const programId = instruction.programId.toBase58();
  switch (programId) {
    case SYSTEM_PROGRAM_ID:
      executeSystem(instruction);
      break;
    case TOKEN_PROGRAM_ID:
      executeToken(instruction);
      break;
    case ATA_PROGRAM_ID:
      executeAta(instruction);
      break;
    default:
      throw new Error(`Unknown program: ${programId}`);
  }
}
