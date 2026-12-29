// Advisor model integration tests — mocked fetch only. These tests never
// call OpenAI, never use a real key, and never spend credit.

import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { FakeDb, createFakeClient } from "./fake-supabase";
import { advisorAdapter } from "../lib/adapters/advisor";
import {
  advisorHumanLabel,
  advisorModelConfigured,
} from "../lib/advisor/model";
import type { Sess } from "../lib/db/session";
import type { SnapshotLine, WorkspaceRow } from "../lib/db/types";

const TEST_USER = { id: "test-user-uuid", email: "test@example.com" };
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const ORIGINAL_ADVISOR_MODEL = process.env.ADVISOR_MODEL;

let currentFake: unknown = createFakeClient(new FakeDb(), TEST_USER);
mock.module("../lib/supabase/server.ts", {
  exports: {
    createServerSupabaseClient: async () => currentFake,
    createServiceSupabaseClient: () => currentFake,
  },
});

const { runEstimateChecks } = await import("../lib/advisor/checks");
const { applyVoiceNote, currentMonthPrefix } = await import(
  "../lib/db/helpers"
);

function restoreEnvAndFetch() {
  globalThis.fetch = ORIGINAL_FETCH;
  if (ORIGINAL_OPENAI_API_KEY === undefined) {
    delete process.env.OPENAI_API_KEY;
  } else {
    process.env.OPENAI_API_KEY = ORIGINAL_OPENAI_API_KEY;
  }
  if (ORIGINAL_ADVISOR_MODEL === undefined) {
    delete process.env.ADVISOR_MODEL;
  } else {
    process.env.ADVISOR_MODEL = ORIGINAL_ADVISOR_MODEL;
  }
}

function useTestModelEnv() {
  process.env.OPENAI_API_KEY = "test-key-not-real";
  delete process.env.ADVISOR_MODEL;
}

function modelResponse(payload: unknown, status = 200): Response {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return new Response(
    JSON.stringify({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text }],
        },
      ],
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

function refusalResponse(): Response {
  return new Response(
    JSON.stringify({
      status: "completed",
      output: [
        {
          type: "message",
          content: [{ type: "refusal", refusal: "Cannot help with that." }],
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

interface World {
  db: FakeDb;
  sess: Sess;
  jobId: number;
}

function freshWorld(): World {
  const db = new FakeDb();
  currentFake = createFakeClient(db, TEST_USER);
  db.seed("accounts", { id: TEST_USER.id, display_name: "Test Owner" });
  const ws = db.seed("workspaces", {
    id: 1,
    business_name: "Test Co",
    trade: "Handyman",
    owner_account_id: TEST_USER.id,
    free_job_limit: 5,
    is_paid: null,
    subscription_status: null,
  });
  db.seed("memberships", {
    account_id: TEST_USER.id,
    workspace_id: 1,
    role: "office",
  });
  const customer = db.seed("customers", {
    workspace_id: 1,
    name: "Test Customer",
    phone: "",
    email: "",
    address: "",
    notes: "",
  });
  const job = db.seed("jobs", {
    workspace_id: 1,
    customer_id: customer.id,
    title: "Replace kitchen faucet",
    description: "Remove the old faucet, fit the new one, and test for leaks.",
    status: "quoted",
  });
  const sess: Sess = {
    wsId: 1,
    accountId: TEST_USER.id,
    actorName: "Test Owner",
    role: "office",
    isOwner: true,
    workspace: ws as unknown as WorkspaceRow,
  };
  return { db, sess, jobId: job.id as number };
}

test("advisor customer label is plain — never a provider/model name", () => {
  assert.equal(advisorModelConfigured({}), false);
  assert.equal(advisorHumanLabel({}), "Basic checks");
  assert.equal(
    advisorHumanLabel({ OPENAI_API_KEY: "test-key-not-real" }),
    "Drafts for your approval",
  );
  assert.equal(
    advisorHumanLabel({
      OPENAI_API_KEY: "test-key-not-real",
      ADVISOR_MODEL: "custom-model",
    }),
    "Drafts for your approval",
  );
});

test("configured extraction sends a strict Responses request and parses drafts", async () => {
  useTestModelEnv();
  const calls: { url: string; init: RequestInit }[] = [];
  let reservations = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return modelResponse({
      items: [
        {
          description: "Kitchen faucet",
          qty: 1,
          unitPriceCents: 4500,
          kind: "material",
        },
        {
          description: "Faucet replacement labour",
          qty: 2,
          unitPriceCents: null,
          kind: "labor",
        },
      ],
    });
  }) as typeof fetch;

  try {
    const result = await advisorAdapter.extractLineItems(
      "Replace the kitchen faucet. $45 for the faucet. Worked 2 hours.",
      {
        beforeModelCall: async () => {
          reservations++;
          return true;
        },
      },
    );

    assert.equal(reservations, 1);
    assert.equal(result.items.length, 2);
    assert.equal(result.items[0].unitPriceCents, 4500);
    assert.equal(result.items[1].unitPriceCents, null);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.openai.com/v1/responses");
    assert.equal(calls[0].init.method, "POST");
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer test-key-not-real");
    const body = JSON.parse(String(calls[0].init.body)) as {
      model: string;
      store: boolean;
      max_output_tokens: number;
      text: { format: { type: string; name: string; strict: boolean } };
    };
    assert.equal(body.model, "gpt-4o-mini");
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 1400);
    assert.equal(body.text.format.type, "json_schema");
    assert.equal(body.text.format.name, "advisor_field_note_items");
    assert.equal(body.text.format.strict, true);
  } finally {
    restoreEnvAndFetch();
  }
});

test("no key uses rules-only extraction and makes no fetch call", async () => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.ADVISOR_MODEL;
  let fetchCalls = 0;
  let reservations = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("fetch must not be called without a key");
  }) as typeof fetch;

  try {
    const result = await advisorAdapter.extractLineItems("Worked 2.5 hours.", {
      beforeModelCall: async () => {
        reservations++;
        return true;
      },
    });
    assert.deepEqual(result.items, [
      {
        description: "Labour (hours from field note)",
        qty: 2.5,
        unitPriceCents: null,
        kind: "labor",
        origin: "note", suggestedLowCents: null, suggestedHighCents: null, priceConfidence: null, priceBasis: null,
      },
    ]);
    assert.equal(fetchCalls, 0);
    assert.equal(reservations, 0);
  } finally {
    restoreEnvAndFetch();
  }
});

test("model HTTP error, invalid output, and refusal all fall back to rules", async () => {
  const responses = [
    () => new Response("nope", { status: 500 }),
    () => modelResponse({ items: [{ description: "Bad", qty: -1 }] }),
    () => refusalResponse(),
    () => modelResponse("not json"),
  ];

  for (const makeResponse of responses) {
    useTestModelEnv();
    globalThis.fetch = (async () => makeResponse()) as typeof fetch;
    try {
      const result = await advisorAdapter.extractLineItems("Worked 3 hours.");
      assert.deepEqual(result.items, [
        {
          description: "Labour (hours from field note)",
          qty: 3,
          unitPriceCents: null,
          kind: "labor",
          origin: "note", suggestedLowCents: null, suggestedHighCents: null, priceConfidence: null, priceBasis: null,
        },
      ]);
    } finally {
      restoreEnvAndFetch();
    }
  }
});

test("price guard forces invented or mismatched prices to null", async () => {
  useTestModelEnv();
  globalThis.fetch = (async () =>
    modelResponse({
      items: [
        {
          description: "Invented material",
          qty: 1,
          unitPriceCents: 9999,
          kind: "material",
        },
      ],
    })) as typeof fetch;
  try {
    const noStatedPrice = await advisorAdapter.extractLineItems(
      "Fit the replacement part.",
    );
    assert.equal(noStatedPrice.items[0].unitPriceCents, null);
  } finally {
    restoreEnvAndFetch();
  }

  useTestModelEnv();
  globalThis.fetch = (async () =>
    modelResponse({
      items: [
        {
          description: "Faucet at wrong price",
          qty: 1,
          unitPriceCents: 4600,
          kind: "material",
        },
        {
          description: "Faucet at stated price",
          qty: 1,
          unitPriceCents: 4500,
          kind: "material",
        },
      ],
    })) as typeof fetch;
  try {
    const statedPrice = await advisorAdapter.extractLineItems(
      "$45 for the faucet.",
    );
    assert.equal(statedPrice.items[0].unitPriceCents, null);
    assert.equal(statedPrice.items[1].unitPriceCents, 4500);
  } finally {
    restoreEnvAndFetch();
  }
});

test("suggested prices are flagged ranges, widened by confidence, stated price clears them", async () => {
  useTestModelEnv();
  globalThis.fetch = (async () => modelResponse({ items: [
    { description: "Replace bathroom fan", qty: 1, unitPriceCents: null, kind: "labor", origin: "note", suggestedLowCents: 18000, suggestedHighCents: 20000, priceConfidence: "low", priceBasis: "Typical fan swap, access unknown" },
    { description: "Faucet", qty: 1, unitPriceCents: 4500, kind: "material", origin: "note", suggestedLowCents: 3000, suggestedHighCents: 9000, priceConfidence: "low", priceBasis: "Guess" },
  ] })) as typeof fetch;
  try {
    const r = await advisorAdapter.extractLineItems("Replace bathroom fan. $45 for the faucet.");
    assert.equal(r.items[0].unitPriceCents, null);
    assert.ok(r.items[0].suggestedLowCents! <= 11500);
    assert.ok(r.items[0].suggestedHighCents! >= 26500);
    assert.equal(r.items[0].priceConfidence, "low");
    assert.equal(r.items[1].unitPriceCents, 4500);
    assert.equal(r.items[1].suggestedLowCents, null);
  } finally { restoreEnvAndFetch(); }
});

test("estimate feedback is parsed, persisted once, and counted once", async () => {
  const { db, sess, jobId } = freshWorld();
  useTestModelEnv();
  let fetchCalls = 0;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    fetchCalls++;
    const body = JSON.parse(String(init?.body)) as {
      model: string;
      text: { format: { name: string; strict: boolean } };
      max_output_tokens: number;
    };
    assert.equal(body.model, "gpt-4o-mini");
    assert.equal(body.text.format.name, "advisor_estimate_feedback");
    assert.equal(body.text.format.strict, true);
    assert.equal(body.max_output_tokens, 1200);
    return modelResponse({
      summary: "The main work is covered, with a couple of checks worth making.",
      suggestions: [
        {
          category: "missing_materials",
          severity: "medium",
          suggestion: "Have you included new supply lines and shutoff valves?",
          reason: "The job description mentions replacing the faucet, but the estimate does not name those parts.",
          basis: "assumption",
        },
        {
          category: "forgotten_expenses",
          severity: "low",
          suggestion: "Consider whether disposal of the old faucet is included.",
          reason: "No disposal or travel line appears on the frozen estimate.",
          basis: "job_record",
        },
      ],
    });
  }) as typeof fetch;

  const lines: SnapshotLine[] = [
    {
      description: "Kitchen faucet",
      qty: 1,
      unit_price_cents: 4500,
      kind: "material",
    },
    {
      description: "Faucet replacement labour",
      qty: 2,
      unit_price_cents: 7500,
      kind: "labor",
    },
    {
      description: "Delivery",
      qty: 1,
      unit_price_cents: 1500,
      kind: "other",
    },
  ];

  try {
    const raised = await runEstimateChecks(sess, jobId, 101, lines, 21000);
    assert.equal(raised.length, 1);
    assert.equal(raised[0].check_type, "estimate_feedback");
    assert.match(raised[0].message, /supply lines and shutoff valves/);
    assert.match(raised[0].message, /nothing was changed/);
    assert.equal(db.rows("advisor_alerts").length, 1);

    const usage = db.rows("advisor_usage_monthly")[0];
    assert.equal(usage.check_runs, 1);
    assert.equal(usage.inference_calls, 1);
    assert.equal(fetchCalls, 1);

    // Same frozen document again: feedback is suppressed and the model is
    // not called a second time.
    const raisedAgain = await runEstimateChecks(sess, jobId, 101, lines, 21000);
    assert.equal(raisedAgain.length, 0);
    assert.equal(fetchCalls, 1);
    assert.equal(db.rows("advisor_alerts").length, 1);
    assert.equal(db.rows("advisor_usage_monthly")[0].inference_calls, 1);
  } finally {
    restoreEnvAndFetch();
  }
});

test("invalid estimate feedback falls back to rules alerts", async () => {
  const { db, sess, jobId } = freshWorld();
  useTestModelEnv();
  globalThis.fetch = (async () =>
    modelResponse({ summary: "Missing suggestions" })) as typeof fetch;

  try {
    const raised = await runEstimateChecks(sess, jobId, 202, [], 0);
    assert.equal(raised.length, 1);
    assert.equal(raised[0].check_type, "missing_material_labour");
    assert.equal(
      db.rows("advisor_alerts").some((a) => a.check_type === "estimate_feedback"),
      false,
    );
    const usage = db.rows("advisor_usage_monthly")[0];
    assert.equal(usage.check_runs, 1);
    assert.equal(usage.inference_calls, 1);
  } finally {
    restoreEnvAndFetch();
  }
});

test("voice-note model extraction counts one use and one inference call", async () => {
  const { db, sess, jobId } = freshWorld();
  useTestModelEnv();
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return modelResponse({
      items: [
        {
          description: "Kitchen faucet",
          qty: 1,
          unitPriceCents: 4500,
          kind: "material",
        },
      ],
    });
  }) as typeof fetch;

  try {
    const result = await applyVoiceNote(
      sess,
      jobId,
      "$45 for the kitchen faucet.",
      "Test Owner",
    );
    assert.equal(result.draftsCreated, 1);
    assert.equal(fetchCalls, 1);
    assert.equal(db.rows("line_items")[0].status, "draft");
    assert.equal(db.rows("line_items")[0].unit_price_cents, 4500);
    const usage = db.rows("advisor_usage_monthly")[0];
    assert.equal(usage.check_runs, 1);
    assert.equal(usage.inference_calls, 1);
  } finally {
    restoreEnvAndFetch();
  }
});

test("at the ceiling, no model call is made and rules still run", async () => {
  const { db, sess, jobId } = freshWorld();
  db.seed("advisor_usage_monthly", {
    workspace_id: 1,
    month: currentMonthPrefix(),
    check_runs: 50,
    inference_calls: 7,
    ceiling: 50,
  });
  useTestModelEnv();
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error("fetch must not be called at the ceiling");
  }) as typeof fetch;

  try {
    const note = await applyVoiceNote(
      sess,
      jobId,
      "Worked 2 hours replacing the faucet.",
      "Test Owner",
    );
    assert.equal(note.draftsCreated, 1);
    assert.equal(db.rows("line_items")[0].description, "Labour (hours from field note)");

    const raised = await runEstimateChecks(sess, jobId, 303, [], 0);
    assert.equal(raised.length, 1);
    assert.equal(raised[0].check_type, "missing_material_labour");

    assert.equal(fetchCalls, 0);
    const usage = db.rows("advisor_usage_monthly")[0];
    assert.equal(usage.check_runs, 50);
    assert.equal(usage.inference_calls, 7);
  } finally {
    restoreEnvAndFetch();
  }
});


test("photo drafting sends image inputs and returns questions", async () => {
  useTestModelEnv();
  const bodies: string[] = [];
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(String(init?.body ?? ""));
    return modelResponse({
      items: [
        { description: "Replace bathroom fan", qty: 1, unitPriceCents: 9999, kind: "labor", origin: "photo" },
      ],
      visibleInPhoto: ["Ceiling fan housing with cracked cover"],
      cannotVerify: ["Duct connection above ceiling"],
      questions: ["Is the duct vented outside"],
    });
  }) as typeof fetch;
  try {
    const result = await advisorAdapter.extractLineItems("Draft from photos.", {
      photoUrls: ["https://example.com/a.jpg", "https://example.com/b.jpg"],
    });
    assert.equal(result.items[0].origin, "photo");
    // Price not stated in note is forced to null even from photos.
    assert.equal(result.items[0].unitPriceCents, null);
    assert.deepEqual(result.visibleInPhoto, ["Ceiling fan housing with cracked cover"]);
    assert.deepEqual(result.cannotVerify, ["Duct connection above ceiling"]);
    assert.deepEqual(result.questions, ["Is the duct vented outside?"]);
    const body = JSON.parse(bodies[0]) as { input: { content: { type: string }[] }[] };
    assert.equal(body.input[0].content.filter((c) => c.type === "input_image").length, 2);
  } finally {
    restoreEnvAndFetch();
  }
});

test("photo failure falls back to text-only draft with notice", async () => {
  useTestModelEnv();
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) return new Response("nope", { status: 500 });
    return modelResponse({
      items: [{ description: "Labour", qty: 2, unitPriceCents: null, kind: "labor", origin: "note" }],
      visibleInPhoto: [],
      cannotVerify: [],
      questions: [],
    });
  }) as typeof fetch;
  try {
    const result = await advisorAdapter.extractLineItems("Worked 2 hours.", {
      photoUrls: ["https://example.com/a.jpg"],
    });
    assert.equal(calls, 2);
    assert.equal(result.items.length, 1);
    assert.match(result.notice ?? "", /couldn't read the job photos/);
  } finally {
    restoreEnvAndFetch();
  }
});
