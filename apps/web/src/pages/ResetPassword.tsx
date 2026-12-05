import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ApiError, api } from "../api.ts";
import { useSessionChanged } from "../session.ts";
import { ErrorNote, Field } from "../ui.tsx";

/** Where the link in a reset email lands: choose the new password. */
export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const navigate = useNavigate();
  const sessionChanged = useSessionChanged();
  const [password, setPassword] = useState("");

  const reset = useMutation({
    mutationFn: () => api.resetPassword(token, password),
    onSuccess: async () => {
      // The reset signed the account out everywhere, this browser included.
      await sessionChanged();
      navigate("/sign-in", {
        replace: true,
        state: { notice: "Your password is changed. Sign in with the new one." },
      });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    reset.mutate();
  }

  const deadLink =
    token === "" || (reset.error instanceof ApiError && reset.error.authCode === "INVALID_TOKEN");
  if (deadLink) {
    return (
      <>
        <h1>That link didn't work</h1>
        <p>A reset link works for one hour and only once, and this one is past that.</p>
        <p className="actions">
          <Link className="button primary" to="/forgot-password">
            Send a new link
          </Link>
        </p>
      </>
    );
  }

  return (
    <>
      <h1>Choose a new password</h1>
      <form onSubmit={onSubmit}>
        <Field
          label="New password"
          type="password"
          hint="At least 8 characters. You will be signed out everywhere else."
          minLength={8}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="new-password"
          required
        />
        <ErrorNote error={reset.error} />
        <button className="button primary" type="submit" disabled={reset.isPending}>
          Change password
        </button>
      </form>
    </>
  );
}
