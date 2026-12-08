// Small pieces shared by the pages.
import { type InputHTMLAttributes, type ReactNode, useId } from "react";
import { Link } from "react-router";
import { ApiError } from "./api.ts";

/** A labelled input. The hint is read out with the field, but is not part of its name. */
export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} {...(hint ? { "aria-describedby": hintId } : {})} {...input} />
      {hint ? <small id={hintId}>{hint}</small> : null}
    </div>
  );
}

/** What an option is called, or that and a sentence on what choosing it means. */
export type Option = string | readonly [name: string, meaning: string];

/**
 * A labelled drop-down. `options` maps each value to what the person reads.
 * What an option means is not in the list but under the field, while it is
 * the one chosen: a closed drop-down on a phone cuts a long line off, and
 * what is cut off there cannot be read at all.
 */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, Option>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const chosen: Option | undefined = options[value];
  const meaning = chosen === undefined || typeof chosen === "string" ? null : chosen[1];
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        {...(meaning ? { "aria-describedby": hintId } : {})}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {(Object.entries(options) as [T, Option][]).map(([option, text]) => (
          <option key={option} value={option}>
            {typeof text === "string" ? text : text[0]}
          </option>
        ))}
      </select>
      {meaning ? <small id={hintId}>{meaning}</small> : null}
    </div>
  );
}

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

/** Shows why something failed, or nothing when `error` is empty. */
export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="error">
      {messageOf(error)}
    </p>
  );
}

export function Loading() {
  return <p className="muted">Loading…</p>;
}

/** For a page whose data could not be loaded. `children` is the way on from it, if not to the start. */
export function LoadFailed({ error, children }: { error: unknown; children?: ReactNode }) {
  const missing = error instanceof ApiError && error.status === 404;
  return (
    <>
      <h1>{missing ? "Not found" : "That didn't load"}</h1>
      <p>{messageOf(error)}</p>
      {children ?? (
        <p>
          <Link to="/">Go to your leagues</Link>
        </p>
      )}
    </>
  );
}
