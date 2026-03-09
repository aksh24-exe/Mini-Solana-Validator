import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import ledger from '../../db/ledger';
import { buildTokenAccountData, TOKEN_PROGRAM_ID, TOKEN_ACCOUNT_SIZE } from './token.program';
import { TOKEN_ACCOUNT_RENT } from '../../utils/rent';

const ATA_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';

export function execute(instruction: TransactionInstruction): void {
  const data = Buffer.from(instruction.data);
  // discriminator 0 or empty data → Create; discriminator 1 → CreateIdempotent
  const disc = data.length > 0 ? data[0] : 0;

  if (disc === 0) return createATA(instruction, false);
  if (disc === 1) return createATA(instruction, true);
  throw new Error(`ATA Program: unknown instruction discriminator ${disc}`);
}

function createATA(instruction: TransactionInstruction, idempotent: boolean): void {
  const payerKey = instruction.keys[0].pubkey.toBase58();
  const ataKey = instruction.keys[1].pubkey.toBase58();
  const ownerKey = instruction.keys[2].pubkey.toBase58();
  const mintKey = instruction.keys[3].pubkey.toBase58();

  if (!instruction.keys[0].isSigner) throw new Error('ATA Create: payer must be signer');

  // Derive the canonical ATA address
  const [derivedATA] = PublicKey.findProgramAddressSync(
    [
      new PublicKey(ownerKey).toBuffer(),
      new PublicKey(TOKEN_PROGRAM_ID).toBuffer(),
      new PublicKey(mintKey).toBuffer(),
    ],
    new PublicKey(ATA_PROGRAM_ID)
  );

  if (derivedATA.toBase58() !== ataKey) {
    throw new Error(
      `ATA Create: wrong address — expected ${derivedATA.toBase58()}, got ${ataKey}`
    );
  }

  // Check if ATA already exists
  const existing = ledger.getAccount(ataKey);
  if (existing && existing.lamports > 0) {
    if (idempotent) return; // silently succeed
    throw new Error('ATA Create: account already exists');
  }

  const payerAccount = ledger.getAccount(payerKey);
  if (!payerAccount || payerAccount.lamports < TOKEN_ACCOUNT_RENT) {
    throw new Error(
      `ATA Create: payer has insufficient funds — need ${TOKEN_ACCOUNT_RENT}, have ${payerAccount?.lamports ?? 0}`
    );
  }

  // Debit payer
  ledger.setAccount(payerKey, {
    ...payerAccount,
    lamports: payerAccount.lamports - TOKEN_ACCOUNT_RENT,
  });

  // Create and initialize the ATA
  ledger.setAccount(ataKey, {
    lamports: TOKEN_ACCOUNT_RENT,
    data: buildTokenAccountData(mintKey, ownerKey),
    owner: TOKEN_PROGRAM_ID,
    executable: false,
  });
}
