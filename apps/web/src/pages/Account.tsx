import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { ApiError, api, type Me } from "../api.ts";
import { useMe } from "../session.ts";
import { THEME_LABELS, type Theme, useTheme } from "../theme.ts";
import { ErrorNote, Field, Loading } from "../ui.tsx";

function NameForm({ me }: { me: Me }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(me.name);
  const save = useMutation({
    mutationFn: () => api.updateName(name.trim()),
    // The name is shown in leagues too, so everything is fetched again.
    onSuccess: () => queryClient.invalidateQueries(),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <section>
      <h2>Your name</h2>
      <form onSubmit={onSubmit}>
        <Field
          label="Display name"
          hint="Shown to the people in your leagues."
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            save.reset();
          }}
          autoComplete="name"
          maxLength={60}
          required
        />
        <ErrorNote error={save.error} />
        {save.isSuccess ? <p role="status">Saved.</p> : null}
        <button className="button primary" type="submit" disabled={save.isPending}>
          Save name
        </button>
      </form>
    </section>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const change = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => {
      setCurrent("");
      setNext("");
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    change.mutate();
  }

  const wrongPassword =
    change.error instanceof ApiError && change.error.authCode === "INVALID_PASSWORD";

  return (
    <section>
      <h2>Change your password</h2>
      <form onSubmit={onSubmit}>
        <Field
          label="Current password"
          type="password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
          autoComplete="current-password"
          required
        />
        <Field
          label="New password"
          type="password"
          hint="At least 8 characters. Your other devices will be signed out."
          minLength={8}
          value={next}
          onChange={(event) => setNext(event.target.value)}
          autoComplete="new-password"
          required
        />
        {wrongPassword ? (
          <p role="alert" className="error">
            That is not your current password.
          </p>
        ) : (
          <ErrorNote error={change.error} />
        )}
        {change.isSuccess ? (
          <p role="status">Your password is changed. Your other devices were signed out.</p>
        ) : null}
        <button className="button primary" type="submit" disabled={change.isPending}>
          Change password
        </button>
      </form>
    </section>
  );
}

/** Light or dark, for this browser. It changes as soon as one is picked. */
function Appearance() {
  const [theme, setTheme] = useTheme();
  return (
    <section>
      <h2>Appearance</h2>
      <fieldset className="choices">
        <legend>Light or dark</legend>
        {(Object.entries(THEME_LABELS) as [Theme, string][]).map(([option, label]) => (
          <label className="check" key={option}>
            <input
              type="radio"
              name="theme"
              checked={theme === option}
              onChange={() => setTheme(option)}
            />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>
      <p className="muted">Kept on this device only.</p>
    </section>
  );
}

/** The signed-in person's own settings. */
export function Account() {
  const me = useMe().data;
  if (!me) return <Loading />;
  return (
    <>
      <h1>Your account</h1>
      <p className="muted">Signed in as {me.email}</p>
      <NameForm me={me} />
      <PasswordForm />
      <Appearance />
    </>
  );
}
