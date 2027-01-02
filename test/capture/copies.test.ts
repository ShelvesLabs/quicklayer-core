import { expect, it } from "vitest";
import { copiesOn } from "../../src/index";

it("keeps one record per client of what each edition says", () => {
  const client = {};
  const heard: unknown[] = [];
  const loader = copiesOn(client);
  loader.subscribe(() => heard.push(loader.get()));
  copiesOn(client).set({ hub: { ownTab: true } });
  loader.set({ loader: { ownTab: true } });
  expect(heard).toEqual([
    { hub: { ownTab: true } },
    { hub: { ownTab: true }, loader: { ownTab: true } },
  ]);
  expect(copiesOn({}).get()).toEqual({});
});
