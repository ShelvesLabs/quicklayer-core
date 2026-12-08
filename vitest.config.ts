import { defineConfig } from "vitest/config";

// Calendar-day wording ("Played yesterday") and the page's dates depend on the time zone.
process.env.TZ = "UTC";

const gate = { lines: 90, branches: 85 };

export default defineConfig({
  // The linked UI library would otherwise load its own copy of React.
  resolve: { dedupe: ["react", "react-dom"] },
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      reporter: ["text", "html"],
      thresholds: {
        "src/sessions/**": gate,
        "src/history/**": gate,
        "src/ranking/**": gate,
      },
    },
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["test/**/*.test.ts"], exclude: ["test/package/**"] },
      },
      {
        extends: true,
        test: {
          name: "presentation",
          environment: "jsdom",
          include: ["test/**/*.test.tsx"],
          setupFiles: ["test/presentation/prepare.ts"],
          server: { deps: { inline: ["@shelveslabs/ui"] } },
        },
      },
      // The built and packed files: run after `pnpm build`.
      { extends: true, test: { name: "package", include: ["test/package/*.test.ts"] } },
    ],
  },
});
