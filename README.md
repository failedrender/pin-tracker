# PinTracker

A real-time dashboard for [Disney Pinnacle](https://disneypinnacle.com) digital pins. It reads listings, sales and mints straight from the Flow blockchain, stores them in PostgreSQL, and shows them on pages that refresh themselves.

![24-second recording: browsing sales, filtering listings by character, then viewing live mints and capsule pulls](docs/demo.webp)

The recording shows the app running on live data. Full-size screenshots:

![Marketplace page with the biggest sales, filters and a table of recent sales](docs/marketplace.webp)

![Mints page with hourly totals and a table of open editions](docs/mints.webp)

There is no public demo. The recording and screenshots are from December 2026, and you can run it yourself with the steps below. I built it with AI-assisted development.

## What it does

- **Marketplace:** pin and sealed pack listings, sales, the biggest sales so far, filters, sorting and paging.
- **Mints:** pins minted in the last hour, the usual hourly rate, unique minters today, and which open editions are being minted.
- **Live status:** each page shows whether its data is live or delayed.

It is read-only. It never connects to a wallet or signs anything, and Buy buttons open the pin on Disney Pinnacle.

## How it works

```
Flow blockchain  ->  indexer (Node.js)  ->  PostgreSQL  ->  Next.js website  ->  browser
```

| Folder | Purpose |
|---|---|
| `packages/flow` | Contract addresses, event decoding, and the rules that turn a transaction into a sale, mint, transfer or burn |
| `packages/db` | SQL migrations, queries and the access check |
| `apps/indexer` | Follows the chain and writes to the database |
| `apps/web` | The website and its API |

Some decisions worth a look:

- **Crashes lose nothing.** Each range of blocks and the saved position are written in one database transaction, so a restart carries on from the right block. A range that keeps failing stops the indexer and is never skipped.
- **Numbers stay exact.** IDs and prices are never converted to floating point.
- **Totals are checked against the contract.** `npm run live:check` compares the pins counted here with the contract's own count at the same block.
- **The database is locked down.** Supabase's public roles can read nothing, and a test fails if that changes. The browser talks only to this app's API.
- **It fits a free database.** Raw events are kept for 7 days and most other history for 30. The indexer warns at 300 MB and stops at 380 MB.

## Results

Measured in December 2026 against the live chain and a real Supabase database:

| Check | Result |
|---|---|
| Pins counted compared with the contract | 1,684,989 on both sides |
| Indexer force-stopped 4 times | 2,584 of 2,584 events saved, none missing or repeated |
| Typical delay behind the chain | About 16 seconds |

## Run it

You need Node.js 22 or newer and an empty [Supabase](https://supabase.com) project. The free plan is enough.

1. Install the packages:

   ```
   npm install
   ```

2. Copy `.env.example` to `.env` and set `DATABASE_URL` to your project's **session pooler** connection string (port 5432). Never commit `.env`.

3. Create the tables:

   ```
   npm run db:migrate
   ```

4. Start the indexer and leave it running. It begins with the last 24 hours:

   ```
   npm run indexer
   ```

5. In a second terminal, start the website, then open http://localhost:3000:

   ```
   npm run web
   ```

## Tests

```
npm test
npm run typecheck
```

The tests need no database or `.env`. They use recorded Flow transactions and an in-memory PostgreSQL.

## Known limits

- Data begins when the indexer first starts, minus 24 hours. Pins listed earlier are missing until they are relisted or sold, and the pages say so.
- Older sealed packs show "Drop name: indexing" because the chain events do not say which drop they came from.
- Comments that mention "the spec" refer to my requirements document, which is not included here.

## Disclaimer

PinTracker is an independent, fan-made project. It is not affiliated with, endorsed by or sponsored by Disney or Dapper Labs. Pin artwork and names belong to their owners. The data is provided as is and is not financial advice.

To hide the pin artwork, set `showPinArt` to `false` in `apps/web/brand.config.ts`.
