import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { api } from "../api.ts";
import { useMe } from "../session.ts";
import { Loading } from "../ui.tsx";
import { ResendVerification } from "../verification.tsx";

/** Where the link in a confirmation email lands. Confirms the address as it opens. */
export function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const queryClient = useQueryClient();
  const me = useMe().data;

  const verify = useQuery({
    queryKey: ["verify-email", token],
    queryFn: async () => {
      await api.verifyEmail(token);
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      return true;
    },
    enabled: token !== "",
    retry: false,
    staleTime: Infinity,
  });

  if (verify.isSuccess) {
    return (
      <>
        <h1>Email confirmed</h1>
        <p>Thanks. Your address is confirmed.</p>
        <p className="actions">
          <Link className="button primary" to="/">
            Continue
          </Link>
        </p>
      </>
    );
  }
  if (token !== "" && verify.isPending) return <Loading />;

  return (
    <>
      <h1>That link didn't work</h1>
      {me?.emailVerified ? (
        <p>
          Your email is already confirmed, so there is nothing left to do.{" "}
          <Link to="/">Go to the start</Link>
        </p>
      ) : (
        <>
          <p>It may be older than 24 hours, or not all of it was copied.</p>
          {me ? (
            <ResendVerification email={me.email} />
          ) : (
            <p>
              <Link to="/sign-in">Sign in</Link> to have a new one sent.
            </p>
          )}
        </>
      )}
    </>
  );
}
