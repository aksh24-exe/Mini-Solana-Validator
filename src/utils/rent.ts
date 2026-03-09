// Rent-exempt lamport calculation
// Formula: (dataSize + 128) * LAMPORTS_PER_BYTE_YEAR * EXEMPTION_YEARS
const LAMPORTS_PER_BYTE_YEAR = 3480;
const EXEMPTION_YEARS = 2;

export function getRentExemptBalance(dataSize: number): number {
  return (dataSize + 128) * LAMPORTS_PER_BYTE_YEAR * EXEMPTION_YEARS;
}

// Pre-computed constants
export const TOKEN_ACCOUNT_RENT = getRentExemptBalance(165); // 2,038,080 lamports
export const MINT_RENT = getRentExemptBalance(82);           // 1,460,640 lamports
