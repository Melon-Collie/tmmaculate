// The API reference: the server's OpenAPI document, drawn as a page to read.
// Nothing is fetched from anywhere but this server.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api, type OpenApiDocument, type OpenApiSchema } from "../api.ts";
import { Field, LoadFailed, Loading } from "../ui.tsx";

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/** "League" for "#/components/schemas/League". */
const refName = (ref: string) => ref.slice(ref.lastIndexOf("/") + 1);

/**
 * A schema as something like a TypeScript type. A named shape is written by
 * its name; the shapes are listed at the foot of the page.
 */
export function schemaText(schema: OpenApiSchema | undefined, depth = 0): string {
  if (!schema) return "unknown";
  const text = shapeText(schema, depth);
  return schema.nullable ? `${text} | null` : text;
}

/** Whether a schema says anything about the shape, and not only about what it means. */
const hasShape = (schema: OpenApiSchema) =>
  Boolean(
    schema.$ref ?? schema.type ?? schema.anyOf ?? schema.oneOf ?? schema.allOf ?? schema.enum,
  );

function shapeText(schema: OpenApiSchema, depth: number): string {
  if (schema.$ref) return refName(schema.$ref);
  const either = schema.anyOf ?? schema.oneOf;
  if (either) return either.map((one) => schemaText(one, depth)).join(" | ");
  if (schema.allOf) {
    // A named shape with a note on it comes as the two together.
    const parts = schema.allOf.filter(hasShape).map((one) => schemaText(one, depth));
    const text = parts.join(" & ") || "unknown";
    return schema.allOf.some((one) => one.nullable) ? `${text} | null` : text;
  }
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  const types = Array.isArray(schema.type) ? schema.type : [schema.type ?? "unknown"];
  const pad = "  ".repeat(depth + 1);
  return types
    .map((type) => {
      if (type === "array") {
        const item = schemaText(schema.items, depth);
        return /[ |&]/.test(item) && !item.startsWith("{") ? `(${item})[]` : `${item}[]`;
      }
      if (type === "object") {
        const fields = Object.entries(schema.properties ?? {});
        if (fields.length === 0) {
          return typeof schema.additionalProperties === "object"
            ? `{ [key: string]: ${schemaText(schema.additionalProperties, depth)} }`
            : "{}";
        }
        const needed = new Set(schema.required ?? []);
        const lines = fields.map(
          ([name, field]) =>
            `${pad}${name}${needed.has(name) ? "" : "?"}: ${schemaText(field, depth + 1)};`,
        );
        return `{\n${lines.join("\n")}\n${"  ".repeat(depth)}}`;
      }
      return type === "integer" ? "number" : type;
    })
    .join(" | ");
}

type Operation = NonNullable<OpenApiDocument["paths"][string][(typeof METHODS)[number]]>;

function OperationView({
  method,
  path,
  operation,
}: {
  method: string;
  path: string;
  operation: Operation;
}) {
  const body = operation.requestBody?.content?.["application/json"]?.schema;
  const params = operation.parameters ?? [];
  return (
    <details className="operation">
      <summary>
        <code>
          {method.toUpperCase()} {path}
        </code>{" "}
        {operation.summary}
      </summary>
      {operation.description ? <p>{operation.description}</p> : null}
      <p className="fine">
        {operation.security && operation.security.length > 0
          ? "Needs a token, or a signed-in browser."
          : "Open to anyone."}
      </p>
      {params.length > 0 ? (
        <>
          <h4>Parameters</h4>
          <ul>
            {params.map((param) => (
              <li key={`${param.in}:${param.name}`}>
                <code>{param.name}</code> <span className="muted">({param.in})</span>{" "}
                <code>{schemaText(param.schema)}</code>
                {param.required ? "" : ", optional"}
                {param.description ? `. ${param.description}` : ""}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {body ? (
        <>
          <h4>Body</h4>
          <pre className="schema">{schemaText(body)}</pre>
        </>
      ) : null}
      <h4>Answers</h4>
      <ul>
        {Object.entries(operation.responses ?? {}).map(([status, response]) => {
          const shape = response.content?.["application/json"]?.schema;
          return (
            <li key={status}>
              <code>{status}</code> {response.description}
              {shape && Number(status) < 400 ? (
                <pre className="schema">{schemaText(shape)}</pre>
              ) : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** What the API offers, and how a script uses it. */
export function Reference() {
  const doc = useQuery({ queryKey: ["openapi"], queryFn: api.openapi, staleTime: Infinity });
  const [search, setSearch] = useState("");
  if (doc.error) return <LoadFailed error={doc.error} />;
  if (!doc.data) return <Loading />;

  const wanted = search.trim().toLowerCase();
  const operations = Object.entries(doc.data.paths).flatMap(([path, item]) =>
    METHODS.flatMap((method) => {
      const operation = item[method];
      return operation ? [{ method, path, operation }] : [];
    }),
  );
  const shown = operations.filter(
    ({ method, path, operation }) =>
      wanted === "" ||
      `${method} ${path} ${operation.summary ?? ""}`.toLowerCase().includes(wanted),
  );
  const tags = [...new Set(shown.map(({ operation }) => operation.tags?.[0] ?? "other"))];
  const shapes = Object.entries(doc.data.components?.schemas ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const origin = window.location.origin;

  return (
    <>
      <h1>API reference</h1>
      <p>
        Everything the app does goes through this API, and a script of yours can use it too. The{" "}
        <Link to="/guide">guide</Link> walks through the usual things. Make a token on{" "}
        <Link to="/account">your account page</Link> and send it with every request:
      </p>
      <pre className="schema">{`curl -H "Authorization: Bearer tmm_..." ${origin}/api/v1/leagues`}</pre>
      <p>
        A read-only token can only <code>GET</code>. To change something, send JSON with a
        read-and-write token:
      </p>
      <pre className="schema">
        {`curl -X POST ${origin}/api/v1/leagues/1/feed/posts \\
  -H "Authorization: Bearer tmm_..." -H "Content-Type: application/json" \\
  -d '{"body": "Posted by a script."}'`}
      </pre>
      <p className="muted">
        An answer that is not a success is{" "}
        <code>{'{ "error": { "code": "...", "message": "..." } }'}</code>, with a message fit to
        show a person. The API is not stable before version 1.0. The same list is at{" "}
        <a href="/api/openapi.json">/api/openapi.json</a> as an OpenAPI document, for tools that
        read one.
      </p>
      <Field
        label="Find an endpoint"
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {shown.length === 0 ? <p className="muted">Nothing matches.</p> : null}
      {tags.map((tag) => (
        <section key={tag} aria-label={tag}>
          <h2>{tag}</h2>
          {shown
            .filter(({ operation }) => (operation.tags?.[0] ?? "other") === tag)
            .map(({ method, path, operation }) => (
              <OperationView
                key={`${method} ${path}`}
                method={method}
                path={path}
                operation={operation}
              />
            ))}
        </section>
      ))}
      {wanted === "" && shapes.length > 0 ? (
        <section aria-label="Shapes">
          <h2>Shapes</h2>
          <p className="muted">What the names in the answers above stand for.</p>
          {shapes.map(([name, schema]) => (
            <details className="operation" key={name}>
              <summary>
                <code>{name}</code>
              </summary>
              {schema.description ? <p>{schema.description}</p> : null}
              <pre className="schema">{schemaText(schema)}</pre>
            </details>
          ))}
        </section>
      ) : null}
    </>
  );
}
