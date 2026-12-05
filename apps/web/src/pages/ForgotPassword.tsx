import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api } from "../api.ts";
import { useEmailEnabled } from "../session.ts";
import { ErrorNote, Field } from "../ui.tsx";

/** Asks for a reset link by email. */
export function ForgotPassword() {
  const emailEnabled = useEmailEnabled();
  const [email, setEmail] = useState("");
  const request = useMutation({ mutationFn: () => api.requestPasswordReset(email) });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    request.mutate();
  }

  if (request.isSuccess) {
    return (
      <>
        <h1>Check your email</h1>
        <p role="status">
          If {email} has an account here, we sent it a link to choose a new password. It works for
          one hour.
        </p>
        <p>Nothing after a few minutes? Check your spam folder, and that the address is right.</p>
        <p>
          <Link to="/sign-in">Back to sign in</Link>
        </p>
      </>
    );
  }

  return (
    <>
      <h1>Reset your password</h1>
      <p>Enter the email you signed up with and we'll send you a link to choose a new password.</p>
      <form onSubmit={onSubmit}>
        <Field
          label="Email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          required
        />
        {emailEnabled ? null : (
          <p className="muted">
            This server is not set up to send email, so it can't send the link. Ask whoever runs it
            for help.
          </p>
        )}
        <ErrorNote error={request.error} />
        <button
          className="button primary"
          type="submit"
          disabled={request.isPending || !emailEnabled}
        >
          Send the link
        </button>
      </form>
      <p>
        <Link to="/sign-in">Back to sign in</Link>
      </p>
    </>
  );
}
