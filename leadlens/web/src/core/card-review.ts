import { createId } from "./local-list";

type Outcome<Result> = { isCurrent: boolean; result: Result } | { isCurrent: boolean; error: unknown };

/** Ties the answer of an AI review to the card it was asked for, which may be off the screen by then. */
export class CardReview {
  #id: string | null = null;

  /** Once another card, or none, is on the screen. */
  leave(): void {
    this.#id = null;
  }

  /** Trying the same card again sends the same id, so that it is not counted twice. */
  async run<Result>(request: (id: string) => Promise<Result>): Promise<Outcome<Result>> {
    const id = (this.#id ??= createId());
    try {
      const result = await request(id);
      return { isCurrent: this.#id === id, result };
    } catch (error) {
      return { isCurrent: this.#id === id, error };
    }
  }
}
