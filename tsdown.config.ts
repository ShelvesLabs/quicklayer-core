import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    testing: "src/testing/index.ts",
    presentation: "src/presentation/index.ts",
  },
  format: ["esm", "cjs"],
  platform: "neutral",
  target: "es2022",
  // The peers stay imports: an edition brings its own React and UI library.
  external: ["react", "react/jsx-runtime", "@shelveslabs/ui"],
  // Declarations through the TypeScript 6 API (the `typescript` alias); TS 7 only typechecks.
  dts: { generator: "tsc" },
  clean: true,
  // `.js` / `.cjs` and `.d.ts` / `.d.cts`, as the exports map expects.
  fixedExtension: false,
});
