import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyPayment } from "../src/billing/store";
import { encryptRefreshToken } from "../src/mail/crypto";
import { setGmailTransport } from "../src/mail/gmail-oauth";
import { createApi, eventInput, idOf, leadInput } from "./helpers";

type Api = ReturnType<typeof createApi>;
type Person = Awaited<ReturnType<Api["signIn"]>>;
type Row = Record<string, unknown>;

const AT = "2026-12-01T09:00:00.000Z";
const LATER = "2099-01-01T00:00:00.000Z";
const LEAD = idOf(1);
let api: Api;
let asha: Person;
let ravi: Person;

const run = (sql: string, ...values: Array<string | number>) => api.db.sqlite.prepare(sql).run(...values);
const rows = (sql: string, ...values: string[]) => api.db.sqlite.prepare(sql).all(...values) as Row[];
const tables = () =>
  rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map(({ name }) => String(name));
const exists = (person: Person) => rows("SELECT 1 FROM users WHERE id = ?", person.id).length === 1;
const remove = (person: Person, teams: string[] = []) =>
  person.send("DELETE", `/account${teams.length ? `?deleteTeams=${teams.join(",")}` : ""}`);

/** Asha's team, with Ravi in it. */
async function makeTeam(name = "Expo"): Promise<string> {
  run("UPDATE users SET plan = 'team' WHERE id = ?", asha.id);
  const { id } = (await asha.send("POST", "/workspaces", { name })).body.workspace;
  addMember(id, ravi);
  return id;
}

function addMember(team: string, person: Person): void {
  run("INSERT INTO workspace_members VALUES (?, ?, 'member', ?)", team, person.id, AT);
}

async function share(person: Person, team: string, id: string) {
  await person.send("POST", "/leads", leadInput(id));
  const { body } = await person.send("POST", `/workspaces/${team}/leads/${id}/share`);
  return { id, scannedBy: person.id, version: body.lead.version };
}

/** At least one row of Asha's in every table. */
async function fillEverything(): Promise<string> {
  const team = await makeTeam();
  const event = idOf("e1");
  await asha.send("POST", "/events", eventInput(event));
  await asha.send("POST", "/leads", leadInput(LEAD, { eventId: event, notes: "met at stall 4" }));
  await asha.send("POST", "/leads", leadInput(idOf(2), { name: "Deleted Person" }));
  await asha.send("DELETE", `/leads/${idOf(2)}?version=2`);
  await asha.sendRaw("PUT", `/leads/${LEAD}/photo`, new Uint8Array([0xff, 0xd8, 0xff, 1]), { "Content-Type": "image/jpeg" });
  run("INSERT INTO subscriptions VALUES (?, 'team', ?, 0, NULL, NULL, 'order_1', 1, ?)", asha.id, LATER, AT);
  run(
    `INSERT INTO payment_orders (id, user_id, plan, amount_paise, currency, status, payment_id, created_at, paid_at)
     VALUES ('order_1', ?, 'team', 99900, 'INR', 'paid', 'pay_1', ?, ?)`,
    asha.id, AT, AT,
  );
  run("INSERT INTO extra_payments VALUES ('pay_1_extra', 'order_1', 99900, 'INR', ?)", AT);
  run("INSERT INTO refunds VALUES ('rfnd_1', 'pay_1', 100, 'INR', ?)", AT);
  run("INSERT INTO refunds VALUES ('rfnd_2', 'pay_1_extra', 99900, 'INR', ?)", AT);
  run("INSERT INTO company_profiles (user_id, company, offering, ideal_customer, brand_color, updated_at) VALUES (?, 'Rao', 'Cloth', 'Shops', '#ff6a00', ?)", asha.id, AT);
  run("INSERT INTO scoring_criteria (user_id, criteria_json, mode, updated_at) VALUES (?, '[]', 'custom', ?)", asha.id, AT);
  run("INSERT INTO message_templates (user_id, matrix_json, updated_at) VALUES (?, '{}', ?)", asha.id, AT);
  run(
    "INSERT INTO reminders (user_id, id, lead_id, title, note, due_date, due_time, completed_at, created_at, updated_at, version, deleted_at) VALUES (?, ?, ?, 'Call back', 'Pricing', '2027-01-05', '10:00', NULL, ?, ?, 1, NULL)",
    asha.id, idOf(90), LEAD, AT, AT,
  );
  run(
    "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at) VALUES ('sub1', ?, 'https://fcm.googleapis.com/fcm/send/a', 'key_p256dh_secret', 'key_auth_secret', 'TestBrowser', ?, ?)",
    asha.id, AT, AT,
  );
  run(
    "INSERT INTO scans (user_id, id, period, status, started_at, result) VALUES (?, 'scan1', '2026-12', 'done', ?, ?)",
    asha.id, AT, '{"contact":{"name":"Meera"}}',
  );
  run("INSERT INTO ocr_scans VALUES (?, 'ocr1', '2026-12', ?)", asha.id, AT);
  run("INSERT INTO company_profile_lookups (id, user_id, created_at) VALUES ('look1', ?, ?)", asha.id, AT);
  run(
    "INSERT INTO cards (user_id, slug, visibility, hidden_fields, lead_form, name, title, company, phone, email, website, location, bio, created_at, updated_at) VALUES (?, 'asha', 'public', '[\"phone\"]', 1, 'Asha', '', '', '', '', '', '', '', ?, ?)",
    asha.id, AT, AT,
  );
  run("INSERT INTO card_leads VALUES (?, ?, 'hash-of-address', ?)", asha.id, LEAD, AT);
  run("INSERT INTO followup_sequences VALUES (?, 'seq1', ?, 'active', NULL, ?, ?)", asha.id, LEAD, AT, AT);
  run("INSERT INTO followup_steps VALUES (?, 'seq1', 0, 'Hi', 'Body', 'draft', ?, NULL, NULL)", asha.id, AT);
  run(
    "INSERT INTO gmail_connections (user_id, gmail_email, scope, encrypted_refresh_token, status, last_error, last_error_code, connected_at, updated_at, last_reply_check_at) VALUES (?, 'asha@example.com', 'https://www.googleapis.com/auth/gmail.send', 'v1:secretiv:secretciphertext', 'connected', NULL, NULL, ?, ?, NULL)",
    asha.id, AT, AT,
  );
  run(
    "INSERT INTO mail_oauth_states (state, user_id, redirect_uri, expires_at, created_at) VALUES ('state123456', ?, 'https://app.example.com', ?, ?)",
    asha.id, LATER, AT,
  );
  run(
    "INSERT INTO mail_schedule_settings (user_id, enabled, days_of_week_json, send_time, timezone, daily_cap, ratings_json, preview_confirmed_at, unsubscribe_text, links_json, templates_json, updated_at) VALUES (?, 1, '[1,2,3]', '09:30', 'UTC', 20, '[\"hot\"]', ?, 'Unsubscribe anytime', '{}', '{}', ?)",
    asha.id, AT, AT,
  );
  run(
    "INSERT INTO mail_queue (user_id, id, lead_id, lead_name, to_email, rating, subject, body, unsubscribe_token, status, attempts, max_attempts, scheduled_for, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, 'Asha', 'lead@example.com', 'hot', 'Hello', 'Body', 'unsub123', 'pending', 0, 3, ?, ?, ?, ?)",
    asha.id, idOf(91), LEAD, AT, AT, AT, AT,
  );
  run(
    "INSERT INTO mail_suppression_list (user_id, email, reason, source, created_at) VALUES (?, 'blocked@example.com', 'manual', 'manual', ?)",
    asha.id, AT,
  );
  run(
    "INSERT INTO crm_field_mappings (user_id, provider, mapping_json, updated_at) VALUES (?, 'salesforce', '{\"company\":\"Company\"}', ?)",
    asha.id, AT,
  );
  run("INSERT INTO workspace_links VALUES (?, 'code1', ?, ?, ?)", team, asha.id, AT, LATER);
  run("INSERT INTO workspace_transfers VALUES (?, ?, ?, ?, ?)", team, asha.id, ravi.id, AT, LATER);
  await asha.send("POST", `/workspaces/${team}/invites`, { email: "friend@example.com" });
  const keep = await share(asha, team, idOf(3));
  const duplicate = await share(ravi, team, idOf(4));
  const { id: _id, createdAt: _c, updatedAt: _u, eventId: _e, ...fields } = leadInput(idOf(3));
  const merged = await asha.send("POST", `/workspaces/${team}/merge`, { keep, duplicates: [duplicate], fields });
  expect(merged.status).toBeLessThan(300);
  // In the team of somebody else, where she was invited, merged leads and then handed it over.
  run("INSERT INTO workspaces VALUES ('ravis', 'Ravis', ?, 'team', 5, ?, ?)", ravi.id, AT, AT);
  run("INSERT INTO workspace_members VALUES ('ravis', ?, 'owner', ?)", ravi.id, AT);
  addMember("ravis", asha);
  run("INSERT INTO workspace_invites VALUES ('inv9', 'ravis', 'asha@example.com', 'member', ?, ?, ?, ?)", ravi.id, AT, AT, LATER);
  await ravi.send("POST", "/leads", leadInput(idOf(5)));
  run("INSERT INTO workspace_lead_merges VALUES ('ravis', ?, ?, ?, ?, 'm9', ?, ?)", ravi.id, idOf(4), ravi.id, idOf(5), asha.id, AT);
  return team;
}

beforeEach(async () => {
  api = createApi();
  api.env.WORKSPACES_ENABLED = "true";
  asha = await api.signIn("asha");
  ravi = await api.signIn("ravi");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /account/export", () => {
  it("holds something from every table with data about the user", async () => {
    await fillEverything();
    const empty = tables().filter((table) => rows(`SELECT 1 FROM "${table}"`).length === 0);
    expect(empty).toEqual([]);

    const { status, body, headers } = await asha.send("GET", "/account/export");
    expect(status).toBe(200);
    expect(headers.get("Content-Disposition")).toContain("leadlens-account.json");
    const { format, version, exportedAt, account, ...parts } = body;
    expect({ format, version }).toEqual({ format: "leadlens-account", version: 1 });
    expect(Date.parse(exportedAt)).not.toBeNaN();
    expect(account).toMatchObject({ id: asha.id, googleSub: "asha", email: "asha@example.com" });
    expect(Object.entries(parts).filter(([, list]) => (list as Row[]).length === 0)).toEqual([]);
    expect(parts.leads.map(({ name, deletedAt }: Row) => [name, deletedAt !== null])).toContainEqual(["Deleted Person", true]);
    expect(parts.aiScans[0].result).toEqual({ contact: { name: "Meera" } });
    expect(parts.visitingCard[0].hiddenFields).toEqual(["phone"]);
    expect(parts.extraPayments).toEqual([
      { paymentId: "pay_1_extra", orderId: "order_1", amountPaise: 99900, currency: "INR", createdAt: AT },
    ]);
    expect(parts.refunds.map(({ id }: Row) => id).sort()).toEqual(["rfnd_1", "rfnd_2"]);
    expect(parts.teams.map(({ name, role }: Row) => [name, role]).sort()).toEqual([["Expo", "owner"], ["Ravis", "member"]]);

    // A new table with user data has to be added to the export, or named here with a reason.
    const exported = [
      "users", "leads", "events", "reminders", "push_subscriptions", "company_profiles", "scoring_criteria", "message_templates", "crm_field_mappings", "cards", "card_leads", "followup_sequences", "followup_steps",
      "gmail_connections", "mail_schedule_settings", "mail_queue", "mail_suppression_list",
      "scans", "ocr_scans", "company_profile_lookups", "subscriptions", "payment_orders", "extra_payments", "refunds",
      "workspaces", "workspace_members", "workspace_invites",
    ];
    const leftOut = ["plans", "mail_oauth_states", "workspace_links", "workspace_transfers", "workspace_lead_merges"];
    expect(tables().sort()).toEqual([...exported, ...leftOut].sort());
    expect(JSON.stringify(body)).not.toContain("secretciphertext");
    expect(JSON.stringify(body)).not.toContain("unsub123");
  });

  it("holds nothing of anybody else", async () => {
    await fillEverything();
    run(
      `INSERT INTO payment_orders (id, user_id, plan, amount_paise, currency, status, payment_id, created_at, paid_at)
       VALUES ('order_ravi', ?, 'pro', 49900, 'INR', 'paid', 'pay_ravi', ?, ?)`,
      ravi.id, AT, AT,
    );
    run("INSERT INTO extra_payments VALUES ('pay_ravi_extra', 'order_ravi', 49900, 'INR', ?)", AT);
    run("INSERT INTO refunds VALUES ('rfnd_ravi', 'pay_ravi_extra', 49900, 'INR', ?)", AT);
    const text = JSON.stringify((await asha.send("GET", "/account/export")).body);
    expect(text).not.toContain(ravi.id);
    expect(text).not.toContain("ravi@example.com");
    expect(text).not.toContain("hash-of-address");
    expect(text).not.toMatch(/order_ravi|pay_ravi|rfnd_ravi/);
  });

  it("works for an empty account, and passes on a result that is not JSON", async () => {
    expect((await ravi.send("GET", "/account/export")).body).toMatchObject({ leads: [], payments: [], visitingCard: [] });
    run("INSERT INTO scans (user_id, id, period, status, started_at, result) VALUES (?, 's', '2026-12', 'done', ?, '{cut')", ravi.id, AT);
    expect((await ravi.send("GET", "/account/export")).body.aiScans[0].result).toBe("{cut");
  });

  it("needs a session, and asks to try again while the database is down", async () => {
    expect((await api.send("GET", "/account/export")).status).toBe(401);
    api.db.outage = new Error("D1_ERROR: overloaded");
    expect((await asha.send("GET", "/account/export")).status).toBe(503);
    api.db.outage = null;
    expect((await asha.send("GET", "/account/export")).status).toBe(200);
  });

  it("answers 401 if the account goes while it is being read", async () => {
    const original = api.db.batch.bind(api.db);
    vi.spyOn(api.db, "batch").mockImplementationOnce((statements) => {
      run("DELETE FROM users WHERE id = ?", asha.id);
      return original(statements);
    });
    expect((await asha.send("GET", "/account/export")).status).toBe(401);
  });

  it("exports CSV with BOM, formula neutralization, no other users, and rejects unknown formats", async () => {
    await fillEverything();
    await asha.send("POST", "/leads", leadInput(idOf(10), { name: "=SUM(A1)", phone: "+91-98450-12345", notes: 'Line 1\n"Quote"' }));
    // Rows written outside the API trim step still get formula-neutralized on export.
    run(
      "INSERT INTO leads (user_id, id, name, phone, email, company, website, notes, status, event_id, created_at, updated_at, version) VALUES (?, ?, ' =SUM(B1)', '', 'ws@example.com', '', '', ?, 'follow-up', NULL, ?, ?, 99)",
      asha.id, idOf(11), "\n=1+1", AT, AT,
    );

    const bad = await asha.send("GET", "/account/export?format=xml");
    expect(bad.status).toBe(400);

    const csvRes = await asha.sendRaw("GET", "/account/export?format=csv");
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("Content-Type")).toContain("text/csv");
    expect(csvRes.headers.get("Content-Disposition")).toContain("leadlens-account.csv");
    const csv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csvRes.body as Uint8Array);
    expect(csv.startsWith("\uFEFFSection,Record,Field,Value\r\n")).toBe(true);
    expect(csv).toContain("account,1,email,asha@example.com");
    expect(csv).toContain("leads,");
    expect(csv).toContain("'=SUM(A1)");
    expect(csv).toContain("' =SUM(B1)");
    expect(csv).toContain("'+91-98450-12345");
    expect(csv).toContain("\"'\n=1+1\"");
    expect(csv).toContain('"Line 1\n""Quote"""');
    expect(csv).not.toContain(ravi.id);
    expect(csv).not.toContain("ravi@example.com");
    expect(csv).not.toContain("hash-of-address");
  });
});

describe("DELETE /account", () => {
  it("leaves no trace in any table or in the photo storage", async () => {
    const team = await fillEverything();
    // Uploaded, but the lead never heard of it.
    await api.r2.put(`leads/${asha.id}/${idOf(99)}`, "x");
    await api.r2.put(`leads/${ravi.id}/${idOf(4)}`, "x");
    expect((await remove(asha, [team])).body).toEqual({ deleted: true });

    const left = tables().filter((table) =>
      /asha|friend@example|pay_1|order_1|hash-of-address|Meera/.test(JSON.stringify(rows(`SELECT * FROM "${table}"`)).replaceAll(/asha@example\.com(?=","company":"Rao)/g, "")) ||
      JSON.stringify(rows(`SELECT * FROM "${table}"`)).includes(asha.id),
    );
    expect(left).toEqual([]);
    expect([...api.r2.objects.keys()]).toEqual([`leads/${ravi.id}/${idOf(4)}`]);
    expect(rows("PRAGMA foreign_key_check")).toEqual([]);
    // Ravi keeps what is his.
    expect((await ravi.send("GET", `/leads/${idOf(4)}`)).status).toBe(200);
    expect((await ravi.send("GET", "/workspaces")).body.workspaces.map(({ id }: Row) => id)).toEqual(["ravis"]);
  });

  it("ends the session, answers a repeated request, and signing in again starts from nothing", async () => {
    await asha.send("POST", "/leads", leadInput(LEAD));
    expect((await remove(asha)).status).toBe(200);
    expect((await asha.send("GET", "/auth/me")).status).toBe(401);
    expect((await asha.send("POST", "/leads", leadInput(LEAD))).status).toBe(401);
    expect(await remove(asha)).toMatchObject({ status: 200, body: { deleted: true } });
    const again = await api.signIn("asha");
    expect(again.id).not.toBe(asha.id);
    expect((await again.send("GET", "/leads")).body.items).toEqual([]);
    // The old token must not reach the new account.
    await remove(asha);
    expect(exists(again)).toBe(true);
  });

  it("carries out two requests at the same moment", async () => {
    await fillEverything();
    const team = (await asha.send("GET", "/workspaces")).body.workspaces.find(({ name }: Row) => name === "Expo").id;
    const replies = await Promise.all([1, 2, 3].map(() => remove(asha, [team])));
    expect(replies.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(exists(asha)).toBe(false);
  });

  it("needs a session, and refuses ids that are none", async () => {
    expect((await api.send("DELETE", "/account")).status).toBe(401);
    expect((await asha.send("DELETE", "/account?deleteTeams=all")).status).toBe(400);
    expect(exists(asha)).toBe(true);
  });

  it("also works with the team feature turned off", async () => {
    api.env.WORKSPACES_ENABLED = undefined;
    expect((await remove(asha)).status).toBe(200);
  });

  it("revokes a stored Gmail refresh token on deletion, and still deletes if revocation fails", async () => {
    api.env.GMAIL_TOKEN_KEY = "gmail-token-encryption-key-with-plenty-of-length-12345";
    const encrypted = await encryptRefreshToken(api.env, "1//refresh-to-revoke", asha.id);
    run(
      `INSERT INTO gmail_connections (user_id, gmail_email, scope, encrypted_refresh_token, status, connected_at, updated_at)
       VALUES (?, 'asha@example.com', 'https://www.googleapis.com/auth/gmail.send', ?, 'connected', ?, ?)`,
      asha.id, encrypted, AT, AT,
    );
    let revokedBody = "";
    setGmailTransport({
      fetcher: async (url, init) => {
        if (String(url).includes("/revoke")) {
          revokedBody = String(init?.body ?? "");
          return Response.json({}, { status: 503 });
        }
        return Response.json({});
      },
    });
    try {
      expect((await remove(asha)).status).toBe(200);
      expect(revokedBody).toContain("token=1%2F%2Frefresh-to-revoke");
      expect(exists(asha)).toBe(false);
    } finally {
      setGmailTransport(null);
    }
  });

  it("logs a payment that arrives afterwards, for a refund", async () => {
    run(
      `INSERT INTO payment_orders (id, user_id, plan, amount_paise, currency, status, created_at)
       VALUES ('order_2', ?, 'pro', 49900, 'INR', 'created', ?)`,
      asha.id, AT,
    );
    await remove(asha);
    await applyPayment(api.env.DB, { id: "pay_2", order_id: "order_2", status: "captured", amount: 49900, currency: "INR" });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("pay_2 for order order_2 is not applied"));
  });
});

describe("deleting an account that owns teams", () => {
  it("is refused while others are in one, and changes nothing", async () => {
    const team = await makeTeam();
    await asha.send("POST", "/leads", leadInput(LEAD));
    await api.r2.put(`leads/${asha.id}/${LEAD}`, "x");
    expect(await remove(asha)).toMatchObject({
      status: 409,
      body: { error: { code: "owns_teams" }, teams: [{ id: team, name: "Expo", memberCount: 2 }] },
    });
    expect((await asha.send("GET", "/leads")).body.items).toHaveLength(1);
    expect(api.r2.objects.size).toBe(1);
  });

  it("goes through once the team is handed over, and the team lives on", async () => {
    const team = await makeTeam();
    run("UPDATE users SET plan = 'team' WHERE id = ?", ravi.id);
    await asha.send("POST", `/workspaces/${team}/transfer`, { userId: ravi.id });
    // An offer alone is not enough.
    expect((await remove(asha)).status).toBe(409);
    await ravi.send("POST", `/workspaces/${team}/transfer/accept`);
    expect((await remove(asha)).status).toBe(200);
    const { workspaces } = (await ravi.send("GET", "/workspaces")).body;
    expect(workspaces).toMatchObject([{ id: team, ownerId: ravi.id, memberCount: 1 }]);
  });

  it("deletes only the teams that were named", async () => {
    const first = await makeTeam("First");
    const second = await makeTeam("Second");
    expect((await remove(asha, [first])).body.teams).toEqual([{ id: second, name: "Second", memberCount: 2 }]);
    expect(rows("SELECT id FROM workspaces")).toHaveLength(2);
    expect((await remove(asha, [first, second])).status).toBe(200);
    expect(rows("SELECT id FROM workspaces")).toEqual([]);
  });

  it("takes a team nobody else is in along without asking", async () => {
    const team = await makeTeam();
    await asha.send("DELETE", `/workspaces/${team}/members/${ravi.id}`);
    expect((await remove(asha)).status).toBe(200);
    expect(rows("SELECT id FROM workspaces")).toEqual([]);
  });

  it("cannot be used to delete a team of somebody else", async () => {
    const team = await makeTeam();
    expect((await remove(ravi, [team])).status).toBe(200);
    expect((await asha.send("GET", "/workspaces")).body.workspaces).toMatchObject([{ id: team, memberCount: 1 }]);
  });

  it("stops if somebody joins after the first check", async () => {
    const team = await makeTeam();
    await asha.send("DELETE", `/workspaces/${team}/members/${ravi.id}`);
    await asha.send("POST", "/leads", leadInput(LEAD));
    run(
      `INSERT INTO payment_orders (id, user_id, plan, amount_paise, currency, status, payment_id, created_at, paid_at)
       VALUES ('order_1', ?, 'team', 99900, 'INR', 'paid', 'pay_1', ?, ?)`,
      asha.id, AT, AT,
    );
    run("INSERT INTO extra_payments VALUES ('pay_1_extra', 'order_1', 99900, 'INR', ?)", AT);
    run("INSERT INTO refunds VALUES ('rfnd_1', 'pay_1_extra', 99900, 'INR', ?)", AT);
    api.db.before("UPDATE", () => addMember(team, ravi));
    expect(await remove(asha)).toMatchObject({ status: 409, body: { teams: [{ id: team }] } });
    expect(exists(asha)).toBe(true);
    expect(rows("SELECT 1 FROM extra_payments")).toHaveLength(1);
    expect(rows("SELECT 1 FROM refunds")).toHaveLength(1);
    expect((await asha.send("GET", "/leads")).body.items).toHaveLength(1);
  });

  it("gives teammates' leads back that were merged into one of the user's", async () => {
    const team = await makeTeam();
    const keep = await share(ravi, team, idOf(3));
    const meera = await api.signIn("meera");
    const gone = await api.signIn("gone");
    addMember(team, meera);
    addMember(team, gone);
    const copies = [await share(meera, team, idOf(4)), await share(gone, team, idOf(5))];
    const { id: _id, createdAt: _c, updatedAt: _u, eventId: _e, ...fields } = leadInput(idOf(3));
    await asha.send("POST", `/workspaces/${team}/merge`, { keep, duplicates: copies, fields });
    await gone.send("DELETE", `/workspaces/${team}/members/${gone.id}`);
    const { cursor } = (await meera.send("GET", "/leads")).body;

    expect((await remove(ravi)).status).toBe(200);
    const pool = (await asha.send("GET", `/workspaces/${team}/leads`)).body.leads;
    expect(pool.map(({ id, mergedFrom }: Row) => [id, mergedFrom])).toEqual([[idOf(4), []]]);
    // Meera's devices hear about it.
    expect((await meera.send("GET", `/leads?after=${cursor}`)).body.items).toMatchObject([{ id: idOf(4), workspaceId: team }]);
    expect((await gone.send("GET", `/leads/${idOf(5)}`)).body.workspaceId).toBeNull();
  });
});

describe("deleting an account while something is down", () => {
  it("changes nothing without the database, and works once it is back", async () => {
    await api.r2.put(`leads/${asha.id}/${LEAD}`, "x");
    api.db.outage = new Error("D1_ERROR: overloaded");
    expect((await remove(asha)).status).toBe(503);
    expect(api.r2.objects.size).toBe(1);
    api.db.outage = null;
    expect((await remove(asha)).status).toBe(200);
  });

  it("keeps the account if the database fails at the last step", async () => {
    await asha.send("POST", "/leads", leadInput(LEAD));
    vi.spyOn(api.db, "batch").mockRejectedValueOnce(new Error("D1_ERROR: Network connection lost."));
    expect((await remove(asha)).status).toBe(503);
    expect((await asha.send("GET", "/leads")).body.items).toHaveLength(1);
    expect((await remove(asha)).status).toBe(200);
  });

  it("keeps the account while photos cannot be removed", async () => {
    await api.r2.put(`leads/${asha.id}/${LEAD}`, "x");
    api.r2.outage = new Error("R2 is down");
    expect(await remove(asha)).toMatchObject({ status: 503, body: { error: { code: "storage_unavailable" } } });
    expect(exists(asha)).toBe(true);
    api.r2.outage = null;
    expect((await remove(asha)).status).toBe(200);
    expect(api.r2.objects.size).toBe(0);
  });

  it("does not wait for ever for the photo storage", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      vi.spyOn(api.r2, "list").mockReturnValue(new Promise(() => {}));
      const reply = remove(asha);
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
      vi.runAllTimers();
      expect((await reply).status).toBe(503);
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes more photos than fit in one call", async () => {
    for (let i = 0; i < 2300; i++) await api.r2.put(`leads/${asha.id}/${idOf(i)}`, "x");
    expect((await remove(asha)).status).toBe(200);
    expect(api.r2.objects.size).toBe(0);
  });

  it("removes a photo that is uploaded at the same moment", async () => {
    api.db.before("UPDATE", () => void api.r2.put(`leads/${asha.id}/${LEAD}`, "x"));
    expect((await remove(asha)).status).toBe(200);
    expect(api.r2.objects.size).toBe(0);
  });

  it("does without a bucket, unless there are photos it cannot reach", async () => {
    api.env.PHOTOS = undefined as never;
    await asha.send("POST", "/leads", leadInput(LEAD));
    run("UPDATE leads SET photo_key = 'leads/x/y'");
    expect((await remove(asha)).status).toBe(503);
    expect(exists(asha)).toBe(true);
    run("UPDATE leads SET photo_key = NULL");
    expect((await remove(asha)).status).toBe(200);
  });
});
