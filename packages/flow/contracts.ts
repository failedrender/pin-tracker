/**
 * The only place contract addresses may appear. Import from here everywhere.
 * Copied from section 1 of the spec.
 */
export const CONTRACTS = {
  Pinnacle: "0xedf9df96c92f4595",
  PackNFT: "0xedf9df96c92f4595",
  PinnacleTrade: "0xedf9df96c92f4595",
  /** Shared with other collections. Always filter by nftType. */
  NFTStorefrontV2: "0x4eb8a10cb9f87357",
  PDS: "0xb6f2481eba4df97b",
  IPackNFT: "0x18ddf0823a55a0ee",
  DapperUtilityCoin: "0xead892083b3e2c6c",
  NonFungibleToken: "0x1d7e57aa55817448",
  MetadataViews: "0x1d7e57aa55817448",
  ViewResolver: "0x1d7e57aa55817448",
  FungibleToken: "0xf233dcee88fe0abe",
  Burner: "0xf233dcee88fe0abe",
} as const;

export type ContractName = keyof typeof CONTRACTS;

/** No Pinnacle activity when the spec was written. Watched weekly, not indexed. */
export const WATCHED_INACTIVE = {
  NFTLocker: "0xb6f2481eba4df97b",
  OffersV2: "0xb8ea91944fd51c43",
} as const;

/** `A.<address without 0x>.<contract>.<name>` */
export const typeId = (contract: ContractName, name: string): string =>
  `A.${CONTRACTS[contract].slice(2)}.${contract}.${name}`;

export const PIN_TYPE = typeId("Pinnacle", "NFT");
export const CAPSULE_TYPE = typeId("PackNFT", "NFT");
export const DUC_VAULT_TYPE = typeId("DapperUtilityCoin", "Vault");

/**
 * Wallets that hold stock rather than a collector's pins. The stock/recast burn
 * split is inferred from this list, so the UI must label it an estimate.
 */
export const STOCK_WALLETS: Readonly<Record<string, "treasury" | "pds">> = {
  [CONTRACTS.Pinnacle]: "treasury",
  [CONTRACTS.PDS]: "pds",
};
