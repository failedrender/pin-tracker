import type { Db } from "@pin-tracker/db";
import type { Catalog } from "@pin-tracker/flow";

const seconds = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(Number(v) * 1000).toISOString());

/** On-chain names look like " Studio • Set name". */
export function splitSetName(raw: string): { studio: string | null; name: string } {
  const [first = "", ...rest] = raw.split("•").map((s) => s.trim());
  return rest.length ? { studio: first, name: rest.join(" • ") } : { studio: null, name: first };
}

/** Replace the stored catalog with a snapshot. */
export async function saveCatalog(db: Db, c: Catalog): Promise<void> {
  const json = (rows: unknown[]) => [JSON.stringify(rows)];
  await db.transaction(async (tx) => {
    await tx.query(`insert into series (id, name) select id, name from jsonb_to_recordset($1::jsonb) r(id int, name text)
      on conflict (id) do update set name = excluded.name`, json(c.series.map((s) => ({ id: s.id, name: String(s.name).trim() }))));
    await tx.query(`insert into sets (id, render_id, name, studio, series_id, edition_type)
      select * from jsonb_to_recordset($1::jsonb) r(id int, render_id text, name text, studio text, series_id int, edition_type text)
      on conflict (id) do update set render_id = excluded.render_id, name = excluded.name, studio = excluded.studio,
        series_id = excluded.series_id, edition_type = excluded.edition_type`,
      json(c.sets.map((s) => ({ id: s.id, render_id: s.renderID, ...splitSetName(String(s.name)), series_id: s.seriesID, edition_type: s.editionType }))));
    await tx.query(`insert into shapes (id, render_id, set_id, name, metadata)
      select * from jsonb_to_recordset($1::jsonb) r(id int, render_id text, set_id int, name text, metadata jsonb)
      on conflict (id) do update set render_id = excluded.render_id, set_id = excluded.set_id, name = excluded.name, metadata = excluded.metadata`,
      json(c.shapes.map((s) => ({ id: s.id, render_id: s.renderID, set_id: s.setID, name: String(s.name).trim(), metadata: s.metadata }))));
    await tx.query(`insert into edition_types (id, name, is_limited, is_maturing)
      select * from jsonb_to_recordset($1::jsonb) r(id int, name text, is_limited boolean, is_maturing boolean)
      on conflict (id) do update set name = excluded.name, is_limited = excluded.is_limited, is_maturing = excluded.is_maturing`,
      json(c.editionTypes.map((t) => ({ id: t.id, name: t.name, is_limited: t.isLimited, is_maturing: t.isMaturing }))));
    const editions = c.editions.map((e) => ({
      id: e.id, render_id: e.renderID, series_id: e.seriesID, set_id: e.setID, shape_id: e.shapeID, edition_type_id: e.editionTypeID,
      variant: e.variant, printing: e.printing, is_chaser: e.isChaser, max_mint_size: e.maxMintSize, number_minted: e.numberMinted,
      minted_as_of: c.height, created_on: seconds(e.creationDate), closed_on: seconds(e.closedDate), traits: e.traits,
    }));
    await tx.query(`insert into editions (id, render_id, series_id, set_id, shape_id, edition_type_id, variant, printing, is_chaser,
        max_mint_size, number_minted, minted_as_of, created_on, closed_on, traits)
      select * from jsonb_to_recordset($1::jsonb) r(id int, render_id text, series_id int, set_id int, shape_id int, edition_type_id int,
        variant text, printing bigint, is_chaser boolean, max_mint_size bigint, number_minted bigint, minted_as_of bigint,
        created_on timestamptz, closed_on timestamptz, traits jsonb)
      on conflict (id) do update set render_id = excluded.render_id, series_id = excluded.series_id, set_id = excluded.set_id,
        shape_id = excluded.shape_id, edition_type_id = excluded.edition_type_id, variant = excluded.variant, printing = excluded.printing,
        is_chaser = excluded.is_chaser, max_mint_size = excluded.max_mint_size, number_minted = excluded.number_minted,
        minted_as_of = excluded.minted_as_of, created_on = excluded.created_on, closed_on = excluded.closed_on, traits = excluded.traits`, json(editions));
    // EditionRemoved: gone from the contract, so gone here.
    await tx.query("delete from editions where not (id = any($1::int[]))", [c.editions.map((e) => Number(e.id))]);
  });
}
