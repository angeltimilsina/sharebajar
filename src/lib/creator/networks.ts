/**
 * Networks a community pool can be deployed on. Testnets are open; mainnets
 * stay disabled until the compliance requirements in docs/CREATOR_PROGRAM.md
 * are met (CREATOR_MAINNET_POOLS=1 on the server AND an approved compliance
 * review for the project). Shared by browser and server (no secrets here).
 */
export interface PoolNetwork {
  id: string;
  name: string;
  environment: "testnet" | "mainnet";
  chainId: number;
  /** The stablecoin contributions are made in. */
  stable: { symbol: string; address: `0x${string}`; decimals: number };
  explorer: { tx: string; address: string };
  /** Public RPC (server override: RPC_URL_<ID upper, dashes→underscores>). */
  rpc: string;
  nativeSymbol: string;
}

export const POOL_NETWORKS: readonly PoolNetwork[] = [
  {
    id: "base-sepolia", name: "Base Sepolia (testnet)", environment: "testnet", chainId: 84532, nativeSymbol: "ETH",
    // Circle's official test USDC on Base Sepolia (free from faucet.circle.com).
    stable: { symbol: "USDC", address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", decimals: 6 },
    explorer: { tx: "https://sepolia.basescan.org/tx/", address: "https://sepolia.basescan.org/address/" },
    rpc: "https://sepolia.base.org",
  },
  {
    id: "base", name: "Base", environment: "mainnet", chainId: 8453, nativeSymbol: "ETH",
    stable: { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
    explorer: { tx: "https://basescan.org/tx/", address: "https://basescan.org/address/" },
    rpc: "https://mainnet.base.org",
  },
];

export const poolNetwork = (id: string | null | undefined) => POOL_NETWORKS.find((n) => n.id === id);

/** Wallet "add network" parameters (EIP-3085) for testnets wallets may not know yet. */
export const ADD_POOL_CHAIN: Record<number, { chainName: string; nativeCurrency: { name: string; symbol: string; decimals: number }; rpcUrls: string[]; blockExplorerUrls: string[] }> = {
  84532: { chainName: "Base Sepolia", nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://sepolia.base.org"], blockExplorerUrls: ["https://sepolia.basescan.org"] },
};
