import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    // In development the API runs as its own process; in production it serves
    // this app's build output itself, so the browser always calls same-origin.
    proxy: {
      "/api": `http://localhost:${process.env.PORT ?? 3000}`,
    },
  },
  test: {
    environment: "jsdom",
  },
});
