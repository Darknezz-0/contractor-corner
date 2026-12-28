// In-memory stand-in for the Supabase client, for the free-tier limit
// tests only. It implements the small slice of the Postgrest query
// surface the code under test uses: from().select/insert/update,
// .eq(), .order(), .maybeSingle(), .single(), and awaiting the builder
// itself. RLS is NOT simulated — every query is already scoped to the
// workspace in code, and the tests assert on that scoping.
//
// Run with: npx tsx --test tests/limits.test.ts (from the v2 directory)

export class FakeDb {
  tables: Record<string, Record<string, unknown>[]> = {};
  private ids: Record<string, number> = {};

  rows(table: string): Record<string, unknown>[] {
    if (!this.tables[table]) this.tables[table] = [];
    return this.tables[table];
  }

  nextId(table: string): number {
    this.ids[table] = (this.ids[table] ?? 0) + 1;
    return this.ids[table];
  }

  /** Direct seed helper (bypasses the query builder). */
  seed(table: string, row: Record<string, unknown>): Record<string, unknown> {
    const full = {
      ...row,
      id: (row.id as number | undefined) ?? this.nextId(table),
      created_at: (row.created_at as string | undefined) ?? new Date().toISOString(),
    };
    this.rows(table).push(full);
    return full;
  }
}

type Row = Record<string, unknown>;

class FakeQuery {
  private mode: "select" | "insert" | "update" | "delete" = "select";
  private filters: { col: string; val: unknown }[] = [];
  private gteFilters: { col: string; val: string }[] = [];
  private inFilters: { col: string; vals: unknown[] }[] = [];
  private wantCount = false;
  private orderCol: string | null = null;
  private orderAsc = true;
  private limitCount: number | null = null;
  private insertRows: Row[] = [];
  private updateValues: Row = {};

  constructor(
    private table: string,
    private db: FakeDb,
  ) {}

  select(_cols?: string, opts?: { count?: string; head?: boolean }): this {
    if (opts?.count) this.wantCount = true;
    return this;
  }

  gte(col: string, val: string): this {
    this.gteFilters.push({ col, val });
    return this;
  }

  insert(rows: Row | Row[]): this {
    this.mode = "insert";
    this.insertRows = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  update(values: Row): this {
    this.mode = "update";
    this.updateValues = values;
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ col, val });
    return this;
  }

  in(col: string, vals: unknown[]): this {
    this.inFilters.push({ col, vals });
    return this;
  }

  is(col: string, val: unknown): this {
    this.filters.push({ col, val });
    return this;
  }

  delete(): this {
    this.mode = "delete";
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }): this {
    this.orderCol = col;
    this.orderAsc = opts?.ascending !== false;
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  private matches(row: Row): boolean {
    return (
      this.filters.every((f) => row[f.col] === f.val) &&
      this.inFilters.every((f) => f.vals.includes(row[f.col])) &&
      this.gteFilters.every((f) => String(row[f.col] ?? "") >= f.val)
    );
  }

  private selected(): Row[] {
    let out = this.db.rows(this.table).filter((r) => this.matches(r));
    if (this.orderCol) {
      const col = this.orderCol;
      out = [...out].sort((a, b) => {
        const av = a[col] as number | string;
        const bv = b[col] as number | string;
        if (av === bv) return 0;
        return (av < bv ? -1 : 1) * (this.orderAsc ? 1 : -1);
      });
    }
    return this.limitCount == null ? out : out.slice(0, this.limitCount);
  }

  private run(): { data: Row[] | null; error: { message: string } | null; count?: number } {
    if (this.mode === "select") {
      const rows = this.selected();
      return { data: rows, error: null, count: this.wantCount ? rows.length : undefined };
    }
    if (this.mode === "insert") {
      // Unique constraints the code relies on.
      for (const row of this.insertRows) {
        if (this.table === "advisor_usage_monthly") {
          const clash = this.db
            .rows(this.table)
            .some(
              (r) =>
                r.workspace_id === row.workspace_id && r.month === row.month,
            );
          if (clash) {
            return {
              data: null,
              error: {
                message:
                  'duplicate key value violates unique constraint "advisor_usage_monthly_workspace_id_month_key"',
              },
            };
          }
        }
        if (this.table === "sync_refs") {
          const clash = this.db
            .rows(this.table)
            .some(
              (r) =>
                r.workspace_id === row.workspace_id &&
                r.entity === row.entity &&
                r.client_ref === row.client_ref,
            );
          if (clash) {
            return {
              data: null,
              error: {
                message:
                  'duplicate key value violates unique constraint "sync_refs_workspace_id_entity_client_ref_key"',
              },
            };
          }
        }
      }
      const now = new Date().toISOString();
      const inserted = this.insertRows.map((row) => {
        const full: Row = {
          ...row,
          id: this.db.nextId(this.table),
          created_at: (row.created_at as string | undefined) ?? now,
        };
        this.db.rows(this.table).push(full);
        return full;
      });
      return { data: inserted, error: null };
    }
    if (this.mode === "delete") {
      const targets = this.selected();
      const table = this.db.rows(this.table);
      for (const row of targets) {
        const idx = table.indexOf(row);
        if (idx >= 0) table.splice(idx, 1);
      }
      return { data: targets, error: null };
    }
    // update
    const targets = this.selected();
    for (const row of targets) Object.assign(row, this.updateValues);
    return { data: targets, error: null };
  }

  async maybeSingle(): Promise<{ data: Row | null; error: { message: string } | null }> {
    const { data, error } = this.run();
    if (error) return { data: null, error };
    const rows = data ?? [];
    if (rows.length > 1) {
      return { data: null, error: { message: "multiple rows returned" } };
    }
    return { data: rows[0] ?? null, error: null };
  }

  async single(): Promise<{ data: Row | null; error: { message: string } | null }> {
    const { data, error } = this.run();
    if (error) return { data: null, error };
    const rows = data ?? [];
    if (rows.length !== 1) {
      return {
        data: null,
        error: { message: `expected 1 row, got ${rows.length}` },
      };
    }
    return { data: rows[0], error: null };
  }

  then(
    resolve: (v: { data: Row[] | null; error: { message: string } | null; count?: number }) => void,
    reject?: (e: unknown) => void,
  ): void {
    try {
      resolve(this.run());
    } catch (e) {
      if (reject) reject(e);
    }
  }
}

export interface FakeAuthUser {
  id: string;
  email: string;
}

/** Builds a fake Supabase client over the given in-memory db. */
export function createFakeClient(db: FakeDb, user: FakeAuthUser): unknown {
  return {
    from: (table: string) => new FakeQuery(table, db),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn !== "convert_quick_estimate") {
        return { data: null, error: { message: `unknown rpc ${fn}` } };
      }
      // Mirror of migration 0018's transactional conversion.
      const q = db
        .rows("quick_estimates")
        .find((r) => r.id === args.p_quick_id && r.workspace_id === args.p_workspace_id);
      if (!q) return { data: null, error: { message: "Quick estimate not found." } };
      const membership = db
        .rows("memberships")
        .find(
          (m) =>
            m.account_id === args.p_actor_account_id &&
            m.workspace_id === args.p_workspace_id,
        );
      if (!membership) return { data: null, error: { message: "Not a member of this business." } };
      if (membership.role !== "office" && q.creator_account_id !== args.p_actor_account_id) {
        return { data: null, error: { message: "Quick estimate not found." } };
      }
      if (q.status !== "draft") {
        return { data: null, error: { message: `This quick estimate was already ${String(q.status)}.` } };
      }
      const ws = db.rows("workspaces").find((w) => w.id === args.p_workspace_id);
      const paid =
        ws?.is_paid === true ||
        ws?.subscription_status === "active" ||
        ws?.subscription_status === "trialing" ||
        (typeof ws?.trial_ends_at === "string" && new Date(ws.trial_ends_at) > new Date());
      if (!paid) {
        const prefix = new Date().toISOString().slice(0, 7);
        const used = db
          .rows("jobs")
          .filter(
            (j) =>
              j.workspace_id === args.p_workspace_id &&
              String(j.created_at ?? "").slice(0, 7) === prefix,
          ).length;
        const limit = Number(ws?.free_job_limit ?? 4);
        if (used >= limit) {
          return {
            data: null,
            error: {
              message: `Free plan limit reached: ${used} of ${limit} free jobs used this month.`,
            },
          };
        }
      }
      let custId = (args.p_customer_id as number | null) ?? null;
      if (custId == null) {
        const phone = String(args.p_customer_phone ?? "").trim();
        const existing = phone
          ? db
              .rows("customers")
              .find((c) => c.workspace_id === args.p_workspace_id && c.phone === phone)
          : undefined;
        if (existing) {
          custId = existing.id as number;
        } else {
          const cust = db.seed("customers", {
            workspace_id: args.p_workspace_id,
            name: String(args.p_customer_name ?? "").trim(),
            phone,
            email: "",
            address: String(args.p_address ?? "").trim(),
            notes: "",
          });
          custId = cust.id as number;
        }
      }
      const job = db.seed("jobs", {
        workspace_id: args.p_workspace_id,
        customer_id: custId,
        title: String(args.p_title || q.title || "Estimate job").slice(0, 160),
        description: q.description ?? "",
        address: String(args.p_address || q.address || ""),
        status: "lead",
        scheduled_date: null,
        archived_at: null,
        assigned_account_id: q.creator_account_id ?? null,
      });
      for (const table of ["line_items", "photos", "voice_notes"]) {
        for (const row of db.rows(table)) {
          if (row.quick_estimate_id === q.id) {
            row.job_id = job.id;
            row.quick_estimate_id = null;
          }
        }
      }
      q.status = "converted";
      q.converted_customer_id = custId;
      q.converted_job_id = job.id;
      db.seed("job_events", {
        workspace_id: args.p_workspace_id,
        job_id: job.id,
        account_id: args.p_actor_account_id,
        actor_name: q.creator_name ?? "A teammate",
        type: "created",
        detail: "Job created from a quick estimate",
      });
      return { data: [{ job_id: job.id, customer_id: custId }], error: null };
    },
    auth: {
      getUser: async () => ({
        data: { user: { id: user.id, email: user.email } },
        error: null,
      }),
    },
  };
}
