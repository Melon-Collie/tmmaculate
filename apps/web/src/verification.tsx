// Reminding someone to confirm their email address, and sending the link again.
import { useMutation } from "@tanstack/react-query";
import { api, type Me } from "./api.ts";
import { ErrorNote } from "./ui.tsx";

/** A button that emails the confirmation link again, and says when it has. */
export function ResendVerification({ email }: { email: string }) {
  const resend = useMutation({ mutationFn: () => api.sendVerificationEmail(email) });
  if (resend.isSuccess) {
    return <p role="status">Sent. It can take a minute; check your spam folder too.</p>;
  }
  return (
    <>
      <ErrorNote error={resend.error} />
      <button
        className="button"
        type="button"
        disabled={resend.isPending}
        onClick={() => resend.mutate()}
      >
        Send the link again
      </button>
    </>
  );
}

/** Shown on every page until the signed-in person has confirmed their address. */
export function VerifyBanner({ me }: { me: Me }) {
  return (
    <aside className="banner" aria-label="Confirm your email">
      <p>
        <strong>Confirm your email.</strong> We sent a link to {me.email}. Opening it makes sure we
        can reach you there if you ever forget your password.
      </p>
      <ResendVerification email={me.email} />
    </aside>
  );
}
