import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Forward only the public Beacon reads used by Validator Actions.
const beaconReads =
  "^/beacon-api/eth/v1/(?:beacon/(?:genesis|headers/head|blinded_blocks/0x[0-9a-f]{64}|states/finalized/validators/0x[0-9a-f]{96}|states/[0-9]+/(?:validators|pending_partial_withdrawals|pending_consolidations|root))|node/syncing|config/(?:spec|deposit_contract))$";
const proxy = {
  [beaconReads]: {
    target: process.env.BEACON_REST_URL || "http://127.0.0.1:33500",
    changeOrigin: true,
    rewrite: (path: string) => path.slice("/beacon-api".length),
    bypass(req: { method?: string }) {
      if (req.method !== "GET") return false;
    },
  },
};
export default defineConfig({
  plugins: [react()],
  // Discover the worker's dependencies before the first file upload triggers it.
  optimizeDeps: { entries: ["index.html", "src/lib/validator.worker.ts"] },
  server: { host: "127.0.0.1", proxy },
  preview: { proxy },
  build: { sourcemap: false },
});
