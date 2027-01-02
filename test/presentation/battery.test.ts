import { describe, expect, it } from "vitest";
import { translator } from "../../src/index";
import { batteryTotalText } from "../../src/presentation/battery";
import { CATALOGS } from "../../src/presentation/index";

const [english, portuguese] = CATALOGS.map(
  (catalog) => (used: number, duration: string) =>
    batteryTotalText(used, duration, translator(catalog)),
);

describe("the battery several sessions used", () => {
  it("is a percent alone up to one full charge", () => {
    expect(english?.(18.5, "50 min")).toBe("18.5% used in 50 min on battery");
    expect(english?.(100, "4 h")).toBe("100% used in 4 h on battery");
    expect(english?.(100.004, "4 h")).toBe("100% used in 4 h on battery");
  });

  it("says the charges too above one, in the language's own number format", () => {
    expect(english?.(230, "9 h")).toBe("230%, about 2.3 charges, in 9 h on battery");
    expect(portuguese?.(230, "9 h")).toBe("230%, cerca de 2,3 cargas, em 9 h na bateria");
    expect(english?.(101, "4 h")).toBe("101%, about 1 charge, in 4 h on battery");
  });
});
