import { describe, expect, it } from "vitest";
import { createApi } from "./helpers";

const FUTURE = "2999-01-01T00:00:00.000Z";
const FAR_FUTURE = "2999-02-01T00:00:00.000Z";
const PAST = "2020-01-01T00:00:00.000Z";

describe("plans", () => {
  it("lists the plans without signing in, none of them for sale yet", async () => {
    const { send } = createApi();
    const { status, body } = await send("GET", "/plans");
    expect(status).toBe(200);
    expect(body.plans.map((plan: any) => plan.id)).toEqual(["free", "pro", "team"]);
    expect(body.plans.every((plan: any) => plan.pricePaise === null)).toBe(true);
  });

  it.each([
    ["nothing", null, "free"],
    ["a running period", [FUTURE, null, null], "team"],
    ["an ended period", [PAST, null, null], "free"],
    ["an ended period with a paid one after it", [PAST, "pro", FUTURE], "pro"],
    ["an ended period with an unpaid downgrade", [PAST, "pro", null], "free"],
    ["two paid periods", [FUTURE, "pro", FAR_FUTURE], "team"],
  ])("tells a user with %s the right plan", async (_name, row, plan) => {
    const { db, signIn } = createApi();
    const user = await signIn("asha");
    if (row) {
      db.sqlite
        .prepare(
          `INSERT INTO subscriptions (user_id, plan, period_end, next_plan, next_period_end, version, updated_at)
           VALUES (?, 'team', ?, ?, ?, 1, '')`,
        )
        .run(user.id, ...(row as string[]));
    }
    expect((await user.send("GET", "/auth/me")).body.user.plan).toBe(plan);
  });

  it("keeps a plan that was given to a user, also when they sign in again", async () => {
    const { db, signIn } = createApi();
    const user = await signIn("asha");
    db.sqlite.prepare("UPDATE users SET plan = 'pro' WHERE id = ?").run(user.id);
    await signIn("asha");
    expect((await user.send("GET", "/auth/me")).body.user.plan).toBe("pro");
  });
});
