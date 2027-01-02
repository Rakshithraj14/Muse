import { createId } from "./local-list";
import { ApiError } from "./sync/api-client";

type Outcome<Result> = { isCurrent: boolean; result: Result } | { isCurrent: boolean; error: unknown };

/** Ties the answer of an AI review to the card it was asked for, which may be off the screen by then. */
export class CardReview {
  #id: string | null = null;

  /** Once another card, or none, is on the screen. */
  leave(): void {
    this.#id = null;
  }

  /**
   * Trying the same card again sends the same id, so that it is not counted twice. Only after a
   * failure that counted it is a new one, as the old id would just get that failure again.
   */
  async run<Result>(request: (id: string) => Promise<Result>): Promise<Outcome<Result>> {
    const id = (this.#id ??= createId());
    try {
      const result = await request(id);
      return { isCurrent: this.#id === id, result };
    } catch (error) {
      const isCurrent = this.#id === id;
      if (isCurrent && isCountedFailure(error)) this.#id = null;
      return { isCurrent, error };
    }
  }
}

/** With status 402 the quota is sent too, but nothing was counted. */
function isCountedFailure(error: unknown): boolean {
  return error instanceof ApiError && error.quota !== null && error.status !== 402;
}
