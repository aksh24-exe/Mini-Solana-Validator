import bs58 from 'bs58';
import { TransactionInstruction } from '@solana/web3.js';
import ledger from '../../db/ledger';

export const TOKEN_ACCOUNT_SIZE = 165;
export const MINT_SIZE = 82;
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

// ─── Layout helpers ──────────────────────────────────────────────────────────

/**
 * Token Account Layout (165 bytes)
 *   [0-31]    mint
 *   [32-63]   owner
 *   [64-71]   amount (u64 LE)
 *   [72-107]  delegate (COption: 4-byte tag + 32 bytes)
 *   [108]     state  (0=uninit, 1=init, 2=frozen)
 *   [109-120] isNative (COption: 4-byte tag + 8 bytes u64)
 *   [121-128] delegatedAmount (u64 LE)
 *   [129-164] closeAuthority (COption: 4-byte tag + 32 bytes)
 */
export interface TokenAccountData {
  mintBase58: string;
  ownerBase58: string;
  amount: bigint;
  state: number;
}

export function parseTokenAccount(data: Buffer): TokenAccountData | null {
  if (!data || data.length < TOKEN_ACCOUNT_SIZE) return null;
  return {
    mintBase58: bs58.encode(data.slice(0, 32)),
    ownerBase58: bs58.encode(data.slice(32, 64)),
    amount: data.readBigUInt64LE(64),
    state: data[108],
  };
}

/**
 * Mint Layout (82 bytes)
 *   [0-3]   mintAuthorityOption (u32 LE, 1 = Some)
 *   [4-35]  mintAuthority
 *   [36-43] supply (u64 LE)
 *   [44]    decimals
 *   [45]    isInitialized
 *   [46-49] freezeAuthorityOption
 *   [50-81] freezeAuthority
 */
export interface MintData {
  mintAuthorityOption: number;
  mintAuthorityBase58: string;
  supply: bigint;
  decimals: number;
  isInitialized: number;
}

export function parseMint(data: Buffer): MintData | null {
  if (!data || data.length < MINT_SIZE) return null;
  return {
    mintAuthorityOption: data.readUInt32LE(0),
    mintAuthorityBase58: bs58.encode(data.slice(4, 36)),
    supply: data.readBigUInt64LE(36),
    decimals: data[44],
    isInitialized: data[45],
  };
}

export function buildTokenAccountData(mintBase58: string, ownerBase58: string): Buffer {
  const buf = Buffer.alloc(TOKEN_ACCOUNT_SIZE, 0);
  Buffer.from(bs58.decode(mintBase58)).copy(buf, 0);
  Buffer.from(bs58.decode(ownerBase58)).copy(buf, 32);
  buf.writeBigUInt64LE(0n, 64);
  buf[108] = 1; // initialized
  return buf;
}

// ─── Instruction dispatch ────────────────────────────────────────────────────

export function execute(instruction: TransactionInstruction): void {
  const data = Buffer.from(instruction.data);
  if (data.length < 1) throw new Error('Token Program: instruction data too short');

  const disc = data[0];
  switch (disc) {
    case 20: return initializeMint2(instruction);
    case 18: return initializeAccount3(instruction);
    case 7:  return mintTo(instruction);
    case 3:  return transfer(instruction);
    case 12: return transferChecked(instruction);
    case 8:  return burn(instruction);
    case 9:  return closeAccount(instruction);
    default: throw new Error(`Token Program: unknown instruction discriminator ${disc}`);
  }
}

// ─── Instruction handlers ─────────────────────────────────────────────────────

function initializeMint2(instruction: TransactionInstruction): void {
  // [u8 disc][u8 decimals][32 mintAuthority][u8 hasFreezeAuth][32 freezeAuthority]
  // Real @solana/spl-token layout:
  // [u8 disc][u8 decimals][32 mintAuthority][COption<Pubkey> freezeAuthority]
  // COption is variable: 0x00 (None=1 byte) OR 0x01+32 bytes (Some=33 bytes)
  const data = Buffer.from(instruction.data);
  if (data.length < 35) throw new Error(`InitializeMint2: data too short (got ${data.length})`);

  const decimals = data[1];
  const mintAuthority = data.slice(2, 34);
  const hasFreezeAuth = data[34]; // COption tag: 0=None, 1=Some
  const freezeAuthority = (hasFreezeAuth === 1 && data.length >= 67) ? data.slice(35, 67) : null;

  const mintKey = instruction.keys[0].pubkey.toBase58();
  const mintAccount = ledger.getAccount(mintKey);
  if (!mintAccount) throw new Error('InitializeMint2: mint account does not exist');

  const existing = parseMint(mintAccount.data);
  if (existing?.isInitialized === 1) throw new Error('InitializeMint2: mint already initialized');

  const mintData = Buffer.alloc(MINT_SIZE, 0);
  mintData.writeUInt32LE(1, 0); // mintAuthorityOption = Some
  mintAuthority.copy(mintData, 4);
  mintData.writeBigUInt64LE(0n, 36);
  mintData[44] = decimals;
  mintData[45] = 1; // isInitialized
  if (hasFreezeAuth === 1 && freezeAuthority) {
    mintData.writeUInt32LE(1, 46);
    freezeAuthority.copy(mintData, 50);
  }

  ledger.setAccount(mintKey, { ...mintAccount, data: mintData });
}

function initializeAccount3(instruction: TransactionInstruction): void {
  // [u8 disc][32 owner]
  const data = Buffer.from(instruction.data);
  if (data.length < 33) throw new Error('InitializeAccount3: data too short');

  const ownerBase58 = bs58.encode(data.slice(1, 33));
  const tokenAccountKey = instruction.keys[0].pubkey.toBase58();
  const mintKey = instruction.keys[1].pubkey.toBase58();

  const tokenAccount = ledger.getAccount(tokenAccountKey);
  if (!tokenAccount) throw new Error('InitializeAccount3: token account does not exist');

  const mintAccount = ledger.getAccount(mintKey);
  if (!mintAccount) throw new Error('InitializeAccount3: mint account does not exist');

  const accountData = buildTokenAccountData(mintKey, ownerBase58);

  ledger.setAccount(tokenAccountKey, {
    ...tokenAccount,
    data: accountData,
    owner: TOKEN_PROGRAM_ID,
  });
}

function mintTo(instruction: TransactionInstruction): void {
  // [u8 disc][u64 amount LE]
  const data = Buffer.from(instruction.data);
  if (data.length < 9) throw new Error('MintTo: data too short');

  const amount = data.readBigUInt64LE(1);
  const mintKey = instruction.keys[0].pubkey.toBase58();
  const destKey = instruction.keys[1].pubkey.toBase58();
  const authorityKey = instruction.keys[2].pubkey.toBase58();

  if (!instruction.keys[2].isSigner) throw new Error('MintTo: authority must be signer');

  const mintAccount = ledger.getAccount(mintKey);
  if (!mintAccount?.data) throw new Error('MintTo: mint account not found');
  const mintData = Buffer.from(mintAccount.data);
  const mintInfo = parseMint(mintData);
  if (!mintInfo?.isInitialized) throw new Error('MintTo: mint not initialized');
  if (mintInfo.mintAuthorityOption !== 1) throw new Error('MintTo: mint has no authority');
  if (mintInfo.mintAuthorityBase58 !== authorityKey) throw new Error('MintTo: invalid mint authority');

  // Update mint supply
  mintData.writeBigUInt64LE(mintInfo.supply + amount, 36);
  ledger.setAccount(mintKey, { ...mintAccount, data: mintData });

  // Update destination token account
  const destAccount = ledger.getAccount(destKey);
  if (!destAccount?.data) throw new Error('MintTo: destination token account not found');
  const destData = Buffer.from(destAccount.data);
  const destInfo = parseTokenAccount(destData);
  if (!destInfo || destInfo.state !== 1) throw new Error('MintTo: destination account not initialized');

  destData.writeBigUInt64LE(destInfo.amount + amount, 64);
  ledger.setAccount(destKey, { ...destAccount, data: destData });
}

function transfer(instruction: TransactionInstruction): void {
  // [u8 disc][u64 amount LE]
  const data = Buffer.from(instruction.data);
  if (data.length < 9) throw new Error('Token Transfer: data too short');

  const amount = data.readBigUInt64LE(1);
  const sourceKey = instruction.keys[0].pubkey.toBase58();
  const destKey = instruction.keys[1].pubkey.toBase58();
  const ownerKey = instruction.keys[2].pubkey.toBase58();

  if (!instruction.keys[2].isSigner) throw new Error('Token Transfer: owner must be signer');

  const { sourceData, sourceInfo, destData, destInfo } = loadSourceDest(sourceKey, destKey);
  if (sourceInfo.ownerBase58 !== ownerKey) throw new Error('Token Transfer: invalid owner');
  if (sourceInfo.amount < amount) throw new Error('Token Transfer: insufficient balance');

  applyTransfer(sourceKey, sourceData, sourceInfo, destKey, destData, destInfo, amount);
}

function transferChecked(instruction: TransactionInstruction): void {
  // [u8 disc][u64 amount LE][u8 decimals]
  const data = Buffer.from(instruction.data);
  if (data.length < 10) throw new Error('TransferChecked: data too short');

  const amount = data.readBigUInt64LE(1);
  const decimals = data[9];
  const sourceKey = instruction.keys[0].pubkey.toBase58();
  const mintKey = instruction.keys[1].pubkey.toBase58();
  const destKey = instruction.keys[2].pubkey.toBase58();
  const ownerKey = instruction.keys[3].pubkey.toBase58();

  if (!instruction.keys[3].isSigner) throw new Error('TransferChecked: owner must be signer');

  const mintAccount = ledger.getAccount(mintKey);
  if (!mintAccount?.data) throw new Error('TransferChecked: mint not found');
  const mintInfo = parseMint(Buffer.from(mintAccount.data));
  if (!mintInfo) throw new Error('TransferChecked: invalid mint data');
  if (mintInfo.decimals !== decimals) throw new Error('TransferChecked: decimals mismatch');

  const { sourceData, sourceInfo, destData, destInfo } = loadSourceDest(sourceKey, destKey);
  if (sourceInfo.ownerBase58 !== ownerKey) throw new Error('TransferChecked: invalid owner');
  if (sourceInfo.amount < amount) throw new Error('TransferChecked: insufficient balance');

  applyTransfer(sourceKey, sourceData, sourceInfo, destKey, destData, destInfo, amount);
}

function burn(instruction: TransactionInstruction): void {
  // [u8 disc][u64 amount LE]
  const data = Buffer.from(instruction.data);
  if (data.length < 9) throw new Error('Burn: data too short');

  const amount = data.readBigUInt64LE(1);
  const tokenAccountKey = instruction.keys[0].pubkey.toBase58();
  const mintKey = instruction.keys[1].pubkey.toBase58();
  const ownerKey = instruction.keys[2].pubkey.toBase58();

  if (!instruction.keys[2].isSigner) throw new Error('Burn: owner must be signer');

  const tokenAccount = ledger.getAccount(tokenAccountKey);
  if (!tokenAccount?.data) throw new Error('Burn: token account not found');
  const tokenData = Buffer.from(tokenAccount.data);
  const tokenInfo = parseTokenAccount(tokenData);
  if (!tokenInfo || tokenInfo.state !== 1) throw new Error('Burn: token account not initialized');
  if (tokenInfo.ownerBase58 !== ownerKey) throw new Error('Burn: invalid owner');
  if (tokenInfo.amount < amount) throw new Error('Burn: insufficient balance');

  tokenData.writeBigUInt64LE(tokenInfo.amount - amount, 64);
  ledger.setAccount(tokenAccountKey, { ...tokenAccount, data: tokenData });

  const mintAccount = ledger.getAccount(mintKey);
  if (!mintAccount?.data) throw new Error('Burn: mint not found');
  const mintData = Buffer.from(mintAccount.data);
  const mintInfo = parseMint(mintData);
  if (!mintInfo) throw new Error('Burn: invalid mint data');
  mintData.writeBigUInt64LE(mintInfo.supply - amount, 36);
  ledger.setAccount(mintKey, { ...mintAccount, data: mintData });
}

function closeAccount(instruction: TransactionInstruction): void {
  const tokenAccountKey = instruction.keys[0].pubkey.toBase58();
  const destKey = instruction.keys[1].pubkey.toBase58();
  const ownerKey = instruction.keys[2].pubkey.toBase58();

  if (!instruction.keys[2].isSigner) throw new Error('CloseAccount: owner must be signer');

  const tokenAccount = ledger.getAccount(tokenAccountKey);
  if (!tokenAccount?.data) throw new Error('CloseAccount: account not found');
  const tokenInfo = parseTokenAccount(Buffer.from(tokenAccount.data));
  if (!tokenInfo || tokenInfo.state !== 1) throw new Error('CloseAccount: not initialized');
  if (tokenInfo.ownerBase58 !== ownerKey) throw new Error('CloseAccount: invalid owner');
  if (tokenInfo.amount !== 0n) throw new Error('CloseAccount: token balance must be 0');

  const destAccount = ledger.getAccount(destKey) ?? {
    lamports: 0,
    data: Buffer.alloc(0),
    owner: '11111111111111111111111111111111',
    executable: false,
  };

  ledger.setAccount(destKey, {
    ...destAccount,
    lamports: destAccount.lamports + tokenAccount.lamports,
  });
  ledger.deleteAccount(tokenAccountKey);
}

// ─── Internal helpers ────────────────────────────────────────────────────────

function loadSourceDest(sourceKey: string, destKey: string) {
  const sourceAccount = ledger.getAccount(sourceKey);
  if (!sourceAccount?.data) throw new Error('Token: source account not found');
  const sourceData = Buffer.from(sourceAccount.data);
  const sourceInfo = parseTokenAccount(sourceData);
  if (!sourceInfo || sourceInfo.state !== 1) throw new Error('Token: source account not initialized');

  const destAccount = ledger.getAccount(destKey);
  if (!destAccount?.data) throw new Error('Token: destination account not found');
  const destData = Buffer.from(destAccount.data);
  const destInfo = parseTokenAccount(destData);
  if (!destInfo || destInfo.state !== 1) throw new Error('Token: destination account not initialized');

  return { sourceAccount, sourceData, sourceInfo, destAccount, destData, destInfo };
}

function applyTransfer(
  sourceKey: string,
  sourceData: Buffer,
  sourceInfo: TokenAccountData,
  destKey: string,
  destData: Buffer,
  destInfo: TokenAccountData,
  amount: bigint
): void {
  const sourceAccount = ledger.getAccount(sourceKey)!;
  const destAccount = ledger.getAccount(destKey)!;
  sourceData.writeBigUInt64LE(sourceInfo.amount - amount, 64);
  destData.writeBigUInt64LE(destInfo.amount + amount, 64);
  ledger.setAccount(sourceKey, { ...sourceAccount, data: sourceData });
  ledger.setAccount(destKey, { ...destAccount, data: destData });
}
