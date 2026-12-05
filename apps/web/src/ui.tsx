// Small pieces shared by the pages.
import { type InputHTMLAttributes, type ReactNode, useId } from "react";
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

/** A labelled drop-down. `options` maps each value to what the person reads. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {(Object.entries(options) as [T, string][]).map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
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

/** For a page whose data could not be loaded. */
export function LoadFailed({ error, children }: { error: unknown; children?: ReactNode }) {
  const missing = error instanceof ApiError && error.status === 404;
  return (
    <>
      <h1>{missing ? "Not found" : "That didn't load"}</h1>
      <p>{messageOf(error)}</p>
      {children}
    </>
  );
}
