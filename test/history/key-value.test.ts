import { describe, expect, it } from "vitest";
import { memoryKeyValue } from "../../src/platform";

describe("memory key-value", () => {
  it("reports the stored size", async () => {
    const kv = memoryKeyValue();
    await kv.set("k", { a: 1 });
    expect(kv.size()).toBe("k".length + '{"a":1}'.length);
  });

  it("gives back copies, never the stored value", async () => {
    const kv = memoryKeyValue({ list: [1] });
    const read = (await kv.get("list")) as number[];
    read.push(2);
    expect(await kv.get("list")).toEqual([1]);
    await kv.remove("list");
    expect(await kv.get("list")).toBeUndefined();
  });
});
