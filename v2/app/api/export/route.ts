// GET /api/export?kind=customers|jobs|money — downloads one of the
// three CSVs from exportData (office only). Content-Disposition makes
// the browser save it as fieldndesk-<kind>-<date>.csv.

import { NextResponse } from "next/server";
import { exportData } from "@/lib/actions/money";
import { exportFullData } from "@/lib/actions/export-full";
import { requireSess } from "@/lib/db/session";

const KINDS = ["customers", "jobs", "money", "full"] as const;
type Kind = (typeof KINDS)[number];

const FILENAMES: Record<Exclude<Kind, "full">, "customersCsv" | "jobsCsv" | "moneyCsv"> = {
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
      { error: "kind must be one of: customers, jobs, money, full." },
      { status: 400 },
    );
  }
  try {
    if (kind === "full") {
      const full = await exportFullData();
      const date = new Date().toISOString().slice(0, 10);
      return new NextResponse(JSON.stringify(full, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="fieldndesk-full-export-${date}.json"`,
        },
      });
    }
    const data = await exportData();
    const csv = data[FILENAMES[kind as Exclude<Kind, "full">]];
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="fieldndesk-${kind}-${date}.csv"`,
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Export failed." },
      { status: 403 },
    );
  }
}
