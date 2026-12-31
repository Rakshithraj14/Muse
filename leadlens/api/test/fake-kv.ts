/** In-memory stand-in for Cloudflare KV used in API tests. */
export class FakeKV {
  readonly entries = new Map<string, { value: string; expirationTtl?: number }>();
  getOutage: Error | null = null;
  putOutage: Error | null = null;
  getCount = 0;
  putCount = 0;

  get binding(): KVNamespace {
    return this as unknown as KVNamespace;
  }

  async get(key: string, type?: "text" | "json"): Promise<unknown> {
    this.getCount++;
    if (this.getOutage) throw this.getOutage;
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (type === "json") return JSON.parse(entry.value);
    return entry.value;
  }

  async put(
    key: string,
    value: string,
    options?: KVNamespacePutOptions,
  ): Promise<void> {
    this.putCount++;
    if (this.putOutage) throw this.putOutage;
    this.entries.set(key, {
      value,
      expirationTtl: options?.expirationTtl,
    });
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }
}
