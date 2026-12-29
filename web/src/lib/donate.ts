/**
 * Ways to donate to NeuralGTR (the Donate dialog, docs/product/web.md#donate). Every crypto address here is
 * on BNB Smart Chain (BEP20): coins sent on another network to it can be lost, so the dialog says so.
 */
export interface DonateAddress {
  /** The coin's ticker (the dialog's tabs). */
  coin: string;
  /** Which token it is on BNB Smart Chain. */
  token: string;
  address: string;
}

export const DONATE_NETWORK = "BNB Smart Chain (BEP20)";

const ADDRESS = "0x53354b01e03a73857a97b4c63302dc0b5660e696";

export const DONATE_ADDRESSES: DonateAddress[] = [
  { coin: "USDT", token: "Tether USD (BEP20)", address: ADDRESS },
  { coin: "BTC", token: "Bitcoin (BTCB) on BNB Smart Chain", address: ADDRESS },
  { coin: "SOL", token: "Solana (SOL) on BNB Smart Chain", address: ADDRESS },
  { coin: "ETH", token: "Ethereum (ETH) on BNB Smart Chain", address: ADDRESS },
];

/** Binance Pay: send to a Binance user by username or email, no fees. */
export const DONATE_BINANCE = { username: "yourscemal", email: "gustl3339@gmail.com" };
