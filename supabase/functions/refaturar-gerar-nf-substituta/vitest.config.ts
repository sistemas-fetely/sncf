import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["supabase/functions/refaturar-gerar-nf-substituta/*.test.ts"],
    maxWorkers: 2,
  },
});