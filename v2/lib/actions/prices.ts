// Price book actions — the standalone port of v2's §4.8 group.
// getPriceBook is any role, but field accounts get item names/units
// with prices zeroed (the job-page picker still works; the money
// never reaches a field client). createPriceBookVersion is office
// only.
// Versions are never edited: saving creates a new version and
// deactivates the old ones. `is_active` is a Postgres boolean here
// (v2 used int 0/1).

"use server";

import { z } from "zod";
import { db, dbError } from "@/lib/db/helpers";
import { requireOffice, requireSess, workspaceFeatures } from "@/lib/db/session";
import type { PriceBookItemRow, PriceBookRow } from "@/lib/db/types";

/** All price-book versions (desc) + the active version's items. */
export async function getPriceBook() {
  const sess = await requireSess();
  if (!workspaceFeatures(sess.workspace).priceBook) {
    return { versions: [], activeItems: [] };
  }
  const client = await db();
  const { data: books, error } = await client
    .from("price_books")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .order("version", { ascending: false });
  if (error) throw dbError("Loading price books", error);
  const bookRows = (books ?? []) as PriceBookRow[];
  const active = bookRows.find((b) => b.is_active === true);
  let activeItems: {
    id: number;
    priceBookId: number;
    description: string;
    unit: string;
    unitPriceCents: number;
    kind: "labor" | "material" | "other";
  }[] = [];
  if (active) {
    const { data: items, error: itemsErr } = await client
      .from("price_book_items")
      .select("*")
      .eq("price_book_id", active.id)
      .eq("workspace_id", sess.wsId)
      .order("id", { ascending: true });
    if (itemsErr) throw dbError("Loading price-book items", itemsErr);
    activeItems = ((items ?? []) as PriceBookItemRow[]).map((i) => ({
      id: i.id,
      priceBookId: i.price_book_id,
      description: i.description,
      unit: i.unit,
      unitPriceCents: sess.role === "office" ? i.unit_price_cents : 0,
      kind: i.kind,
    }));
  }
  return {
    versions: bookRows.map((b) => ({
      id: b.id,
      version: b.version,
      name: b.name,
      isActive: b.is_active === true,
      createdAt:
        typeof b.created_at === "string"
          ? b.created_at
          : new Date(b.created_at).toISOString(),
    })),
    activeItems,
  };
}

const createPriceBookVersionRequest = z.object({
  name: z.string().max(120),
  items: z
    .array(
      z.object({
        description: z.string().min(1).max(300),
        unit: z.string().min(1).max(30),
        unitPriceCents: z.number().int().min(0),
        kind: z.enum(["labor", "material", "other"]),
      }),
    )
    .max(500),
});

/**
 * Saves a new price-book version with the full item list and makes it
 * active. Old versions are never edited — quotes made from them keep
 * their original prices. Empty name → `Price book v<n>`. An empty item
 * list is allowed (an empty active book). Office only.
 */
export async function createPriceBookVersion(
  input: z.infer<typeof createPriceBookVersionRequest>,
) {
  const args = createPriceBookVersionRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  if (!workspaceFeatures(sess.workspace).priceBook) {
    throw new Error("The price book is turned off for this business — turn it on in Setup → Features.");
  }
  const client = await db();
  const { data: books, error } = await client
    .from("price_books")
    .select("version")
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Loading price books", error);
  const version =
    ((books ?? []) as { version: number }[]).reduce(
      (m, b) => Math.max(m, b.version),
      0,
    ) + 1;
  const { error: deactErr } = await client
    .from("price_books")
    .update({ is_active: false })
    .eq("workspace_id", sess.wsId);
  if (deactErr) throw dbError("Deactivating old price books", deactErr);
  const { data: inserted, error: insErr } = await client
    .from("price_books")
    .insert({
      workspace_id: sess.wsId,
      version,
      name: args.name.trim() || `Price book v${version}`,
      is_active: true,
    })
    .select("id")
    .single();
  if (insErr) throw dbError("Saving the price book", insErr);
  const book = inserted as { id: number };
  for (const item of args.items) {
    const { error: itemErr } = await client.from("price_book_items").insert({
      workspace_id: sess.wsId,
      price_book_id: book.id,
      description: item.description.trim(),
      unit: item.unit.trim(),
      unit_price_cents: item.unitPriceCents,
      kind: item.kind,
    });
    if (itemErr) throw dbError("Saving a price-book item", itemErr);
  }
  return { version };
}
