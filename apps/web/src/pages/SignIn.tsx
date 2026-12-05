import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { api } from "../api.ts";
import { safeNext, useEmailEnabled, useSessionChanged } from "../session.ts";
import { ErrorNote, Field } from "../ui.tsx";

/** Sign in, or with `signUp`, create an account. Both end signed in. */
export function SignIn({ signUp = false }: { signUp?: boolean }) {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const navigate = useNavigate();
  const sessionChanged = useSessionChanged();
  const emailEnabled = useEmailEnabled();
  // Set by the page that sent the person here, e.g. after a password reset.
  const notice = (useLocation().state as { notice?: string } | null)?.notice;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const submit = useMutation({
    mutationFn: () =>
      signUp ? api.signUp({ name: name.trim(), email, password }) : api.signIn({ email, password }),
    onSuccess: async () => {
      await sessionChanged();
      navigate(next, { replace: true });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    submit.mutate();
  }

  const other = `${signUp ? "/sign-in" : "/sign-up"}${params.size > 0 ? `?${params}` : ""}`;

  return (
    <>
      <h1>{signUp ? "Create an account" : "Sign in"}</h1>
      {notice && !signUp ? <p role="status">{notice}</p> : null}
      <form onSubmit={onSubmit}>
        {signUp ? (
          <Field
            label="Your name"
            hint="Shown to the people in your leagues."
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            maxLength={60}
            required
          />
        ) : null}
        <Field
          label="Email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          required
        />
        <Field
          label="Password"
          type="password"
          {...(signUp ? { hint: "At least 8 characters.", minLength: 8 } : {})}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete={signUp ? "new-password" : "current-password"}
          required
        />
        <ErrorNote error={submit.error} />
        <button className="button primary" type="submit" disabled={submit.isPending}>
          {signUp ? "Create account" : "Sign in"}
        </button>
      </form>
      {!signUp && emailEnabled ? (
        <p>
          <Link to="/forgot-password">Forgot your password?</Link>
        </p>
      ) : null}
      <p>
        {signUp ? "Already have an account? " : "New here? "}
        <Link to={other}>{signUp ? "Sign in" : "Create an account"}</Link>
      </p>
    </>
  );
}
