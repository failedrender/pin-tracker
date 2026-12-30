import { typeId, type ContractName } from "../contracts.ts";

/**
 * Events from section 2 of the spec. `fields` lists names in order, with `?` for
 * optional. `null` means the spec names the event but not its fields.
 */
export interface SpecEvent { contract: ContractName; name: string; fields: string[] | null }

const e = (contract: ContractName, name: string, fields?: string): SpecEvent => ({
  contract, name, fields: fields === undefined ? null : fields.split(/,\s*/),
});

export const SPEC_EVENTS: readonly SpecEvent[] = [
  e("Pinnacle", "PinNFTMinted", "id, renderID, editionID, serialNumber?, maturityDate?"),
  e("Pinnacle", "Deposit", "id, to?"),
  e("Pinnacle", "Withdraw", "id, from?"),
  e("Pinnacle", "NFT.ResourceDestroyed", "id, editionID, serialNumber?, xp?"),
  e("Pinnacle", "OpenEditionNFTBurned", "id, editionID"),
  e("Pinnacle", "SeriesCreated"),
  e("Pinnacle", "SetCreated"),
  e("Pinnacle", "ShapeCreated"),
  e("Pinnacle", "ShapeMetadataUpdated"),
  e("Pinnacle", "EditionCreated"),
  e("Pinnacle", "EditionClosed", "id, maxMintSize"),
  e("Pinnacle", "EditionRenderIDUpdated"),
  e("Pinnacle", "EditionTraitsUpdated"),
  e("Pinnacle", "EditionRemoved"),
  e("PackNFT", "Minted", "id, hash, distId"),
  e("PackNFT", "Revealed", "id, salt, nfts"),
  e("PackNFT", "Opened", "id"),
  e("PackNFT", "Deposit", "id, to?"),
  e("PackNFT", "Withdraw", "id, from?"),
  e("PDS", "DistributionCreated", "DistId, title, metadata, state"),
  e("PinnacleTrade", "ProposalCreated",
    "proposalID, proposerAddress, offeredNFTIDs, offerAll, requestedNFTIDs, requestedEditionIDs, requestAll, counterpartyAddress?, expirationTime"),
  e("PinnacleTrade", "TradeExecuted",
    "proposalID, proposerAddress, acceptorAddress, offeredNFTIDs, acceptedNFTIDs"),
  e("PinnacleTrade", "ProposalCancelled", "proposalID, proposerAddress"),
  e("PinnacleTrade", "ProposalExpired", "proposalID, proposerAddress, expirationTime"),
  e("PinnacleTrade", "ProposalRemoved", "proposalID, proposerAddress"),
  e("NFTStorefrontV2", "ListingAvailable",
    "storefrontAddress, listingResourceID, nftType, nftUUID, nftID, salePaymentVaultType, salePrice, customID?, commissionAmount, commissionReceivers?, expiry"),
  e("NFTStorefrontV2", "ListingCompleted",
    "listingResourceID, storefrontResourceID, purchased, nftType, nftUUID, nftID, salePaymentVaultType, salePrice, customID?, commissionAmount, commissionReceiver?, expiry"),
];

/** Not in the spec's list, but the catalog goes stale or incomplete without them. */
export const EXTRA_EVENTS: readonly SpecEvent[] = [
  e("Pinnacle", "SeriesNameUpdated"),
  e("Pinnacle", "SetNameUpdated"),
  e("Pinnacle", "ShapeNameUpdated"),
  e("Pinnacle", "EditionTypeCreated"),
  e("Pinnacle", "EntityReactivated"), // a closed open edition can reopen
  e("Pinnacle", "Purchased"),
  e("PackNFT", "NFT.ResourceDestroyed"), // unsold capsules are destroyed in bulk
  e("PDS", "DistributionUpdated"),
];

export const INDEXED_EVENTS: readonly string[] =
  [...SPEC_EVENTS, ...EXTRA_EVENTS].map((s) => typeId(s.contract, s.name));

/** Any of these means the catalog must be read from the contract again. */
export const CATALOG_EVENTS: ReadonlySet<string> = new Set(
  INDEXED_EVENTS.filter((t) => /\.Pinnacle\.(Series|Set|Shape|Edition|Entity)/.test(t)));
