import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const migrations = import.meta.glob<string>("../migrations/*.sql", {
  eager: true,
  query: "?raw",
  import: "default",
});

/** D1 takes no more than this in one query, unlike SQLite itself. */
const MAX_BOUND_VALUES = 100;

/**
 * Stands in for D1: real SQLite with the real migrations, behind the parts of the D1 client
 * that the API uses. Every call answers a moment later, so parallel requests interleave
 * between their reads and writes as they do in production.
 */
export class FakeD1 {
  readonly sqlite = new DatabaseSync(":memory:");
  /** While set, every call fails with it, like D1 during an outage. */
  outage: Error | null = null;
  /** Runs once, just before the next statement that starts with the given word. */
  #interrupt: { word: string; run: () => void } | null = null;

  constructor() {
    this.sqlite.exec("PRAGMA foreign_keys = ON");
    for (const path of Object.keys(migrations).sort()) this.sqlite.exec(migrations[path]!);
  }

  get binding(): D1Database {
    return this as unknown as D1Database;
  }

  before(word: string, run: () => void): void {
    this.#interrupt = { word, run };
  }

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql, []);
  }

  /** One transaction, as in D1. */
  async batch(statements: FakeStatement[]): Promise<Array<{ results: unknown[] }>> {
    await this.#arrive(statements[0]!.sql);
    this.sqlite.exec("BEGIN");
    try {
      const results = statements.map((statement) => ({ results: this.#execute(statement) }));
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }

  async run(statement: FakeStatement): Promise<unknown[]> {
    await this.#arrive(statement.sql);
    return this.#execute(statement);
  }

  async #arrive(sql: string): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
    if (this.outage) throw this.outage;
    const interrupt = this.#interrupt;
    if (interrupt && sql.trimStart().startsWith(interrupt.word)) {
      this.#interrupt = null;
      interrupt.run();
    }
  }

  #execute({ sql, values }: FakeStatement): unknown[] {
    try {
      return this.sqlite.prepare(sql).all(...values);
    } catch (error) {
      throw new Error(`D1_ERROR: ${(error as Error).message}: SQLITE_ERROR`);
    }
  }
}

class FakeStatement {
  constructor(
    private readonly db: FakeD1,
    readonly sql: string,
    readonly values: SQLInputValue[],
  ) {}

  bind(...values: SQLInputValue[]): FakeStatement {
    if (values.includes(undefined as never)) {
      throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
    }
    if (values.length > MAX_BOUND_VALUES) throw new Error("D1_ERROR: too many SQL variables: SQLITE_ERROR");
    return new FakeStatement(this.db, this.sql, values);
  }

  async first(): Promise<unknown> {
    return (await this.db.run(this))[0] ?? null;
  }

  async run(): Promise<{ results: unknown[] }> {
    return this.all();
  }

  async all(): Promise<{ results: unknown[] }> {
    return { results: await this.db.run(this) };
  }
}
