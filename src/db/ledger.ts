export interface AccountInfo {
  lamports: number;
  data: Buffer;
  owner: string;
  executable: boolean;
}

export interface SignatureStatus {
  slot: number;
  err: string | null;
}

class Ledger {
  accounts: Map<string, AccountInfo> = new Map();
  private _slot = 0;
  private _blockHeight = 0;
  private _signatures: Map<string, SignatureStatus> = new Map();

  getSlot(): number {
    return this._slot;
  }

  getBlockHeight(): number {
    return this._blockHeight;
  }

  incrementSlot(): void {
    this._slot++;
    this._blockHeight++;
  }

  getAccount(pubkey: string): AccountInfo | null {
    return this.accounts.get(pubkey) ?? null;
  }

  setAccount(pubkey: string, account: AccountInfo): void {
    this.accounts.set(pubkey, {
      lamports: account.lamports,
      data: Buffer.isBuffer(account.data) ? account.data : Buffer.from(account.data),
      owner: account.owner,
      executable: account.executable ?? false,
    });
  }

  deleteAccount(pubkey: string): void {
    this.accounts.delete(pubkey);
  }

  getBalance(pubkey: string): number {
    return this.getAccount(pubkey)?.lamports ?? 0;
  }

  recordSignature(sig: string, slot: number, err: string | null = null): void {
    this._signatures.set(sig, { slot, err });
  }

  getSignatureStatus(sig: string): SignatureStatus | null {
    return this._signatures.get(sig) ?? null;
  }

  /** Snapshot all accounts for atomic transaction rollback */
  snapshot(): Map<string, AccountInfo> {
    const snap = new Map<string, AccountInfo>();
    for (const [k, v] of this.accounts) {
      snap.set(k, { ...v, data: Buffer.from(v.data) });
    }
    return snap;
  }

  /** Restore accounts from snapshot */
  restore(snap: Map<string, AccountInfo>): void {
    this.accounts = snap;
  }
}

export default new Ledger();
