import { describe, expect, it } from "vitest";
import { CardReview } from "./card-review";

/** A request that is answered by hand. */
function pending() {
  let answer!: (text: string) => void;
  let fail!: (error: Error) => void;
  const ids: string[] = [];
  const promise = new Promise<string>((resolve, reject) => ([answer, fail] = [resolve, reject]));
  return { ids, answer, fail, request: (id: string) => (ids.push(id), promise) };
}

describe("an AI review", () => {
  it("belongs to the card that is still on the screen", async () => {
    const review = new CardReview();
    expect(await review.run(async () => "Asha")).toEqual({ isCurrent: true, result: "Asha" });
  });

  it("is not for the next card when its answer comes late", async () => {
    const review = new CardReview();
    const [first, second] = [pending(), pending()];
    const asha = review.run(first.request);
    review.leave();
    const meera = review.run(second.request);
    first.answer("Asha");
    expect(await asha).toEqual({ isCurrent: false, result: "Asha" });
    second.answer("Meera");
    expect(await meera).toEqual({ isCurrent: true, result: "Meera" });
    expect(first.ids).not.toEqual(second.ids);
  });

  it("does not blame the next card for a late failure", async () => {
    const review = new CardReview();
    const first = pending();
    const asha = review.run(first.request);
    review.leave();
    first.fail(new Error("down"));
    expect(await asha).toMatchObject({ isCurrent: false, error: new Error("down") });
  });

  it("repeats the id when the same card is tried again", async () => {
    const review = new CardReview();
    const ids: string[] = [];
    const lose = async (id: string) => {
      ids.push(id);
      throw new Error("offline");
    };
    await review.run(lose);
    await review.run(lose);
    expect(ids[0]).toBe(ids[1]);
  });
});
