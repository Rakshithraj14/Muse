/** In-memory stand-in for Cloudflare R2 used in API tests. */
export class FakeR2 {
  readonly objects = new Map<string, { data: Uint8Array; contentType: string; etag: string }>();
  outage: Error | null = null;
  putCount = 0;
  deleteCount = 0;

  get binding(): R2Bucket {
    return this as unknown as R2Bucket;
  }

  async put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string | ReadableStream | Blob,
    options?: R2PutOptions,
  ): Promise<R2Object> {
    if (this.outage) throw this.outage;
    this.putCount++;
    const data =
      value instanceof Uint8Array
        ? value.slice()
        : value instanceof ArrayBuffer
          ? new Uint8Array(value.slice(0))
          : ArrayBuffer.isView(value)
            ? new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength))
            : new TextEncoder().encode(String(value));
    const meta = options?.httpMetadata;
    const contentType =
      meta && !(meta instanceof Headers) && meta.contentType ? meta.contentType : "application/octet-stream";
    const etag = `"etag-${this.putCount}"`;
    this.objects.set(key, { data, contentType, etag });
    return { key, httpEtag: etag, size: data.byteLength } as unknown as R2Object;
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    if (this.outage) throw this.outage;
    const entry = this.objects.get(key);
    if (!entry) return null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(entry.data.slice());
        controller.close();
      },
    });
    return {
      key,
      body,
      httpEtag: entry.etag,
      httpMetadata: { contentType: entry.contentType },
      size: entry.data.byteLength,
      arrayBuffer: async () => entry.data.slice().buffer,
    } as unknown as R2ObjectBody;
  }

  async delete(keys: string | string[]): Promise<void> {
    if (this.outage) throw this.outage;
    const list = Array.isArray(keys) ? keys : [keys];
    for (const key of list) {
      this.deleteCount++;
      this.objects.delete(key);
    }
  }

  async list({ prefix = "", limit = 1000 }: R2ListOptions = {}): Promise<R2Objects> {
    if (this.outage) throw this.outage;
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    return {
      objects: keys.slice(0, limit).map((key) => ({ key })),
      truncated: keys.length > limit,
    } as unknown as R2Objects;
  }
}
