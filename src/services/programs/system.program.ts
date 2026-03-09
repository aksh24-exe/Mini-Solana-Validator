import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import ledger from '../../db/ledger';

const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';

export function execute(instruction: TransactionInstruction): void {
  const data = Buffer.from(instruction.data);
  if (data.length < 4) throw new Error('System Program: instruction data too short');

  const discriminator = data.readUInt32LE(0);
  switch (discriminator) {
    case 0: return createAccount(instruction);
    case 2: return transfer(instruction);
    default: throw new Error(`System Program: unknown instruction ${discriminator}`);
  }
}

function createAccount(instruction: TransactionInstruction): void {
  // [u32 disc][u64 lamports][u64 space][32-byte owner pubkey]
  const data = Buffer.from(instruction.data);
  if (data.length < 52) throw new Error('System Program CreateAccount: data too short');

  const lamports = data.readBigUInt64LE(4);
  const space = data.readBigUInt64LE(12);
  const ownerPubkey = new PublicKey(data.slice(20, 52));

  const payerKey = instruction.keys[0].pubkey.toBase58();
  const newAccountKey = instruction.keys[1].pubkey.toBase58();

  if (!instruction.keys[0].isSigner) throw new Error('CreateAccount: payer must be signer');
  if (!instruction.keys[1].isSigner) throw new Error('CreateAccount: new account must be signer');

  const payerAccount = ledger.getAccount(payerKey) ?? {
    lamports: 0,
    data: Buffer.alloc(0),
    owner: SYSTEM_PROGRAM_ID,
    executable: false,
  };

  if (BigInt(payerAccount.lamports) < lamports) {
    throw new Error(
      `CreateAccount: insufficient funds — need ${lamports}, have ${payerAccount.lamports}`
    );
  }

  const existing = ledger.getAccount(newAccountKey);
  if (existing && (existing.lamports > 0 || existing.data.length > 0)) {
    throw new Error('CreateAccount: account already exists');
  }

  // Debit payer
  ledger.setAccount(payerKey, {
    ...payerAccount,
    lamports: payerAccount.lamports - Number(lamports),
  });

  // Create the new account
  ledger.setAccount(newAccountKey, {
    lamports: Number(lamports),
    data: Buffer.alloc(Number(space)),
    owner: ownerPubkey.toBase58(),
    executable: false,
  });
}

function transfer(instruction: TransactionInstruction): void {
  // [u32 disc][u64 lamports]
  const data = Buffer.from(instruction.data);
  if (data.length < 12) throw new Error('System Program Transfer: data too short');

  const lamports = data.readBigUInt64LE(4);
  const fromKey = instruction.keys[0].pubkey.toBase58();
  const toKey = instruction.keys[1].pubkey.toBase58();

  if (!instruction.keys[0].isSigner) throw new Error('Transfer: sender must be signer');

  const fromAccount = ledger.getAccount(fromKey) ?? {
    lamports: 0,
    data: Buffer.alloc(0),
    owner: SYSTEM_PROGRAM_ID,
    executable: false,
  };

  if (BigInt(fromAccount.lamports) < lamports) {
    throw new Error(
      `Transfer: insufficient funds — need ${lamports}, have ${fromAccount.lamports}`
    );
  }

  const toAccount = ledger.getAccount(toKey) ?? {
    lamports: 0,
    data: Buffer.alloc(0),
    owner: SYSTEM_PROGRAM_ID,
    executable: false,
  };

  ledger.setAccount(fromKey, { ...fromAccount, lamports: fromAccount.lamports - Number(lamports) });
  ledger.setAccount(toKey, { ...toAccount, lamports: toAccount.lamports + Number(lamports) });
}
