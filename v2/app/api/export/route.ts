// GET /api/export?kind=customers|jobs|money — downloads one of the
// three CSVs from exportData (office only). Content-Disposition makes
// the browser save it as contractor-corner-<kind>-<date>.csv.

import { NextResponse } from "next/server";
import { exportData } from "@/lib/actions/money";
import { requireSess } from "@/lib/db/session";

const KINDS = ["customers", "jobs", "money"] as const;
type Kind = (typeof KINDS)[number];

const FILENAMES: Record<Kind, "customersCsv" | "jobsCsv" | "moneyCsv"> = {
  customers: "customersCsv",
  jobs: "jobsCsv",
  money: "moneyCsv",
};

export async function GET(req: Request) {
  try {
    await requireSess();
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Sign in first." },
      { status: 401 },
    );
  }
  const { searchParams } = new URL(req.url);
  const kind = searchParams.get("kind");
  if (!kind || !(KINDS as readonly string[]).includes(kind)) {
    return NextResponse.json(
      { error: "kind must be one of: customers, jobs, money." },
      { status: 400 },
    );
  }
  try {
    const data = await exportData();
    const csv = data[FILENAMES[kind as Kind]];
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="contractor-corner-${kind}-${date}.csv"`,
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Export failed." },
      { status: 403 },
    );
  }
}
