-- IDs that are UInt64 on-chain are numeric(20,0). Prices are numeric(20,8). Never floats.

create table event_types (
  id   smallint generated always as identity primary key,
  name text not null unique
);

-- Append-only, kept for 7 days. Payloads are decoded JSON with every number as a string.
create table raw_events (
  tx_id        bytea       not null,
  event_index  integer     not null,
  block_height bigint      not null,
  block_time   timestamptz not null,
  tx_index     integer     not null,
  type_id      smallint    not null references event_types,
  payload      jsonb       not null,
  primary key (tx_id, event_index)
);
create index raw_events_order on raw_events (block_height, tx_index, event_index);

create table cursors (
  name        text primary key,
  height      bigint      not null,
  block_time  timestamptz not null,
  updated_at  timestamptz not null default now()
);

-- Catalog, copied from contract reads.
create table series (
  id   integer primary key,
  name text not null
);
create table sets (
  id           integer primary key,
  render_id    text not null,
  name         text not null,
  studio       text,
  series_id    integer not null,
  edition_type text not null
);
create table shapes (
  id        integer primary key,
  render_id text not null,
  set_id    integer not null,
  name      text not null,
  metadata  jsonb not null
);
create table edition_types (
  id          integer primary key,
  name        text not null,
  is_limited  boolean not null,
  is_maturing boolean not null
);
create table editions (
  id              integer primary key,
  render_id       text not null,
  series_id       integer not null,
  set_id          integer not null,
  shape_id        integer not null,
  edition_type_id integer not null,
  variant         text,
  printing        bigint not null,
  is_chaser       boolean not null,
  max_mint_size   bigint,
  number_minted   bigint not null,
  -- number_minted is exact at this block. Only events after it may change the count.
  minted_as_of    bigint not null,
  created_on      timestamptz not null,
  closed_on       timestamptz,
  traits          jsonb not null
);
create index editions_shape on editions (shape_id);
create index editions_set on editions (set_id);

-- Everything below is derived from raw_events and kept for 30 days.
create table pins (
  id               numeric(20,0) primary key,
  edition_id       integer,           -- null until resolved from the contract
  serial           numeric(20,0),
  locked_until     timestamptz,
  owner            text,
  minted_at        timestamptz,       -- set only for mints we saw
  minted_to        text,
  mint_stock       boolean,
  destroyed_at     timestamptz,
  seen_at          timestamptz not null,
  resolve_attempts smallint not null default 0
);
create index pins_edition on pins (edition_id);
create index pins_minted on pins (minted_at) where minted_at is not null;
create index pins_unresolved on pins (seen_at) where edition_id is null;

create table capsules (
  id        numeric(20,0) primary key,
  dist_id   numeric(20,0),
  owner     text,
  minted_at timestamptz,
  opened_at timestamptz,
  destroyed_at timestamptz,
  seen_at   timestamptz not null
);

create table transfers (
  tx_id        bytea         not null,
  event_index  integer       not null,
  block_height bigint        not null,
  block_time   timestamptz   not null,
  asset        text          not null check (asset in ('pin', 'capsule')),
  item_id      numeric(20,0) not null,
  from_address text,
  to_address   text,
  kind         text          not null,
  primary key (tx_id, event_index)
);
create index transfers_item on transfers (item_id, block_height);
create index transfers_time on transfers (block_time);

create table listings (
  id           numeric(20,0) primary key,
  asset        text          not null check (asset in ('pin', 'capsule')),
  item_id      numeric(20,0) not null,
  seller       text          not null,
  price        numeric(20,8) not null,
  payment_type text          not null,
  listed_at    timestamptz   not null,
  -- (block_height, tx_index, event_index) decides which listing of an item is newest.
  block_height bigint        not null,
  tx_index     integer       not null,
  event_index  integer       not null,
  expires_at   timestamptz   not null,
  ended_at     timestamptz,
  end_kind     text check (end_kind in ('sold', 'delisted')),
  tx_id        bytea         not null
);
create index listings_item on listings (asset, item_id, block_height desc, tx_index desc, event_index desc);
create index listings_open on listings (asset, listed_at desc) where ended_at is null;

create table sales (
  listing_id   numeric(20,0) primary key,
  asset        text          not null check (asset in ('pin', 'capsule')),
  item_id      numeric(20,0) not null,
  price        numeric(20,8) not null,
  payment_type text          not null,
  seller       text,
  buyer        text,
  sold_at      timestamptz   not null,
  block_height bigint        not null,
  tx_id        bytea         not null
);
create index sales_time on sales (asset, sold_at desc);
create index sales_item on sales (item_id);

create table burns (
  pin_id     numeric(20,0) primary key,
  edition_id integer     not null,
  serial     numeric(20,0),
  wallet     text,
  -- Inferred from the wallet, so shown as an estimate.
  reason     text        not null check (reason in ('recast', 'stock', 'unknown')),
  -- Admin burns also lower number_minted. Never subtract them from supply again.
  is_admin   boolean     not null,
  burned_at  timestamptz not null,
  tx_id      bytea       not null
);
create index burns_time on burns (burned_at);

create table trades (
  proposal_id  numeric(20,0) primary key,
  status       text not null check (status in ('pending', 'executed', 'cancelled', 'expired', 'removed')),
  proposer     text not null,
  counterparty text,
  terms        jsonb,          -- the proposal as made; null if it was made before we started
  created_at   timestamptz,
  ended_at     timestamptz,
  tx_id        bytea not null
);
create table trade_items (
  proposal_id numeric(20,0) not null references trades on delete cascade,
  pin_id      numeric(20,0) not null,
  side        text not null check (side in ('offered', 'accepted')),
  primary key (proposal_id, pin_id)
);

-- Spec section 3, rule 6. Expiry has no event, so it is compared with the clock.
create view active_listings with (security_invoker = true) as
select l.*
from listings l
left join pins p on l.asset = 'pin' and p.id = l.item_id
left join capsules c on l.asset = 'capsule' and c.id = l.item_id
where l.ended_at is null
  and l.expires_at > now()
  and coalesce(p.owner, c.owner) = l.seller
  and not exists (
    select 1 from listings n
    where n.asset = l.asset and n.item_id = l.item_id
      and (n.block_height, n.tx_index, n.event_index) > (l.block_height, l.tx_index, l.event_index)
  );
