import { Request, Response } from 'express';
import crypto from 'crypto';
import bs58 from 'bs58';
import ledger from '../db/ledger';
import { generateBlockhash } from '../services/blockhash.service';
import { processTransaction } from '../services/transaction.service';
import { parseTokenAccount, parseMint } from '../services/programs/token.program';
import { getRentExemptBalance } from '../utils/rent';

const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';

// ─── RPC error helper ─────────────────────────────────────────────────────────

export class RpcError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

// ─── Method handlers ──────────────────────────────────────────────────────────

type Handler = (params: any[]) => any | Promise<any>;

const methods: Record<string, Handler> = {

  // ── Cluster info ────────────────────────────────────────────────────────────

  getVersion: () => ({ 'solana-core': '1.18.26', 'feature-set': 4215500110 }),

  getSlot: () => ledger.getSlot(),

  getBlockHeight: () => ledger.getBlockHeight(),

  getHealth: () => 'ok',

  // ── Blockhash ───────────────────────────────────────────────────────────────

  getLatestBlockhash: (_params) => {
    const blockhash = generateBlockhash();
    const slot = ledger.getSlot();
    return {
      context: { slot },
      value: {
        blockhash,
        lastValidBlockHeight: ledger.getBlockHeight() + 150,
      },
    };
  },

  // ── Account queries ─────────────────────────────────────────────────────────

  getBalance: (params) => {
    const pubkey: string = params[0];
    return {
      context: { slot: ledger.getSlot() },
      value: ledger.getBalance(pubkey),
    };
  },

  getAccountInfo: (params) => {
    const pubkey: string = params[0];
    const account = ledger.getAccount(pubkey);
    const slot = ledger.getSlot();

    if (!account) {
      return { context: { slot }, value: null };
    }

    return {
      context: { slot },
      value: {
        data: [Buffer.from(account.data).toString('base64'), 'base64'],
        executable: account.executable,
        lamports: account.lamports,
        owner: account.owner,
        rentEpoch: 0,
      },
    };
  },

  getMinimumBalanceForRentExemption: (params) => {
    const dataSize: number = params[0] ?? 0;
    return getRentExemptBalance(dataSize);
  },

  // ── Token queries ───────────────────────────────────────────────────────────

  getTokenAccountBalance: (params) => {
    const pubkey: string = params[0];
    const account = ledger.getAccount(pubkey);

    if (!account?.data || account.data.length < 165) {
      throw new RpcError(-32602, 'Account not found or not a token account');
    }

    const tokenInfo = parseTokenAccount(Buffer.from(account.data));
    if (!tokenInfo || tokenInfo.state !== 1) {
      throw new RpcError(-32602, 'Account is not a valid initialized token account');
    }

    const mintAccount = ledger.getAccount(tokenInfo.mintBase58);
    let decimals = 0;
    if (mintAccount?.data) {
      const mintInfo = parseMint(Buffer.from(mintAccount.data));
      decimals = mintInfo?.decimals ?? 0;
    }

    const amount = tokenInfo.amount.toString();
    const uiAmount = Number(tokenInfo.amount) / Math.pow(10, decimals);

    return {
      context: { slot: ledger.getSlot() },
      value: { amount, decimals, uiAmount: uiAmount || 0 },
    };
  },

  getTokenAccountsByOwner: (params) => {
    const ownerBase58: string = params[0];
    const filter: { mint?: string; programId?: string } = params[1] ?? {};
    const slot = ledger.getSlot();

    const results: any[] = [];

    for (const [pubkey, account] of ledger.accounts) {
      if (!account.data || account.data.length < 165) continue;

      const tokenInfo = parseTokenAccount(Buffer.from(account.data));
      if (!tokenInfo || tokenInfo.state !== 1) continue;
      if (tokenInfo.ownerBase58 !== ownerBase58) continue;

      if (filter.mint) {
        if (tokenInfo.mintBase58 !== filter.mint) continue;
      } else if (filter.programId) {
        if (account.owner !== filter.programId) continue;
      }

      results.push({
        pubkey,
        account: {
          data: [Buffer.from(account.data).toString('base64'), 'base64'],
          executable: account.executable,
          lamports: account.lamports,
          owner: account.owner,
          rentEpoch: 0,
        },
      });
    }

    return { context: { slot }, value: results };
  },

  // ── Transaction submission ──────────────────────────────────────────────────

  requestAirdrop: (params) => {
    const pubkey: string = params[0];
    const lamports: number = params[1];

    const existing = ledger.getAccount(pubkey) ?? {
      lamports: 0,
      data: Buffer.alloc(0),
      owner: SYSTEM_PROGRAM_ID,
      executable: false,
    };

    ledger.setAccount(pubkey, { ...existing, lamports: existing.lamports + lamports });
    ledger.incrementSlot();

    const sig = bs58.encode(crypto.randomBytes(64));
    ledger.recordSignature(sig, ledger.getSlot());
    return sig;
  },

  sendTransaction: async (params) => {
    const encodedTx: string = params[0];
    return processTransaction(encodedTx);
  },

  getSignatureStatuses: (params) => {
    const signatures: string[] = params[0];
    const slot = ledger.getSlot();

    const value = signatures.map((sig) => {
      const status = ledger.getSignatureStatus(sig);
      if (!status) return null;
      return {
        slot: status.slot,
        confirmations: null,
        err: status.err,
        confirmationStatus: 'confirmed',
      };
    });

    return { context: { slot }, value };
  },
};

// ─── Main handler ─────────────────────────────────────────────────────────────

export async function handleRpc(req: Request, res: Response): Promise<void> {
  const { method, params = [], id } = req.body;

  const handler = methods[method];
  if (!handler) {
    res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
    return;
  }

  try {
    const result = await handler(params);
    res.json({ jsonrpc: '2.0', id, result });
  } catch (err: any) {
    const code = typeof err.code === 'number' ? err.code : -32003;
    const message = err.message ?? 'Transaction failed';
    console.error(`[RPC ${method}]`, err.message);
    res.json({ jsonrpc: '2.0', id, error: { code, message } });
  }
}
