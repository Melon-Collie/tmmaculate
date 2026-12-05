import { DEFAULT_NBA_RULES } from "@tmmaculate/scoring";
import { useEffect, useState } from "react";

type ApiStatus = "checking" | "ok" | "degraded" | "unreachable";

const STATUS_TEXT: Record<ApiStatus, string> = {
  checking: "Checking the API…",
  ok: "API and database are up.",
  degraded: "API is up, but its database is not reachable.",
  unreachable: "Can't reach the API.",
};

function useApiStatus(): ApiStatus {
  const [status, setStatus] = useState<ApiStatus>("checking");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/health", { signal: controller.signal })
      .then((res) => res.json())
      .then((body: { status?: unknown }) => {
        setStatus(body.status === "ok" ? "ok" : "degraded");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("unreachable");
      });
    return () => controller.abort();
  }, []);

  return status;
}

export function App() {
  const status = useApiStatus();

  return (
    <main>
      <h1>tmmaculate</h1>
      <p>Open source fantasy sports. No ads, no gambling, a real public API.</p>

      <p role="status" data-status={status}>
        {STATUS_TEXT[status]}
      </p>

      <h2>Default NBA scoring</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Points each</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(DEFAULT_NBA_RULES).map(([category, weight]) => (
            <tr key={category}>
              <th scope="row">{category}</th>
              <td>{weight}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
