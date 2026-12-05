import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.tsx";

function stubHealth(response: () => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(response));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("App", () => {
  it("shows that the API is up", async () => {
    stubHealth(async () => Response.json({ status: "ok", database: "up" }));
    render(<App />);
    expect(await screen.findByText("API and database are up.")).toBeDefined();
  });

  it("shows when the database is down", async () => {
    stubHealth(async () =>
      Response.json({ status: "degraded", database: "down" }, { status: 503 }),
    );
    render(<App />);
    expect(await screen.findByText(/database is not reachable/)).toBeDefined();
  });

  it("shows when the API cannot be reached", async () => {
    stubHealth(async () => {
      throw new TypeError("fetch failed");
    });
    render(<App />);
    expect(await screen.findByText("Can't reach the API.")).toBeDefined();
  });

  it("lists the default scoring rules from the shared scoring package", async () => {
    stubHealth(async () => Response.json({ status: "ok", database: "up" }));
    render(<App />);
    expect(screen.getByRole("rowheader", { name: "rebounds" })).toBeDefined();
    await screen.findByText("API and database are up.");
  });
});
