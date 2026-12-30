import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    testing: "src/testing/index.ts",
    presentation: "src/presentation/index.ts",
    "deck-shelves": "src/deck-shelves/index.ts",
  },
  format: ["esm", "cjs"],
  platform: "neutral",
  target: "es2022",
  // The peers stay imports: an edition brings its own React, UI library and Deck Shelves client.
  // The data library is a dependency, installed beside the package.
  external: [
    "react",
    "react/jsx-runtime",
    "@shelveslabs/ui",
    "@shelveslabs/ui/file-picker",
    "@shelveslabs/ui/charts",
    "@shelveslabs/ui/pickers",
    "@shelveslabs/ui/card-layer",
    "@deck-shelves/api",
    "@shelveslabs/data",
  ],
  // Declarations through the TypeScript 6 API (the `typescript` alias); TS 7 only typechecks.
  dts: { generator: "tsc" },
  clean: true,
  // `.js` / `.cjs` and `.d.ts` / `.d.cts`, as the exports map expects.
  fixedExtension: false,
});
