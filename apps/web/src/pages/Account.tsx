import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import {
  ApiError,
  type ApiToken,
  api,
  type EmailChoices,
  type Me,
  type NewApiToken,
  type TokenAccess,
} from "../api.ts";
import { useEmailEnabled, useMe } from "../session.ts";
import { THEME_LABELS, type Theme, useTheme } from "../theme.ts";
import { Choice, ErrorNote, Field, Loading, type Option } from "../ui.tsx";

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

/**
 * A new address to sign in with. Where the old one was confirmed the change
 * waits for the link sent to the new one; otherwise it is made at once.
 */
function EmailForm({ me }: { me: Me }) {
  const queryClient = useQueryClient();
  const emailEnabled = useEmailEnabled();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  /** The address asked for, once the server has said yes. */
  const [asked, setAsked] = useState<string | null>(null);
  const change = useMutation({
    mutationFn: () => api.changeEmail(email.trim(), password),
    onSuccess: async () => {
      setAsked(email.trim().toLowerCase());
      setEmail("");
      setPassword("");
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setAsked(null);
    change.mutate();
  }

  const wrongPassword =
    change.error instanceof ApiError && change.error.authCode === "INVALID_PASSWORD";

  return (
    <section>
      <h2>Change your email</h2>
      <form onSubmit={onSubmit}>
        <Field
          label="New email address"
          type="email"
          hint="You sign in with it, and it is where we reach you."
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          required
        />
        <Field
          label="Your password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
        />
        {wrongPassword ? (
          <p role="alert" className="error">
            That is not your password.
          </p>
        ) : (
          <ErrorNote error={change.error} />
        )}
        {asked === null ? null : asked === me.email ? (
          <p role="status">Your email is now {me.email}.</p>
        ) : emailEnabled ? (
          <p role="status">
            We sent a link to {asked}. Your email changes when you open it; until then it stays{" "}
            {me.email}.
          </p>
        ) : (
          <p role="alert" className="error">
            Your email was not changed. Another account may be using that address.
          </p>
        )}
        <button className="button primary" type="submit" disabled={change.isPending}>
          Change email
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

const EMAILS: [keyof EmailChoices, string][] = [
  ["onTheClock", "When it is my pick in a draft that gives ten minutes or more for one"],
  ["tradeOffer", "When another team offers mine a trade"],
  ["claimsSettled", "When my waiver claims are settled"],
  ["tradeNews", "When a trade of mine is answered, goes through or is stopped"],
  ["comments", "When someone comments on a post of mine, answers my comment or mentions me"],
];

/**
 * Which emails about their leagues this person gets. A box is saved as it
 * is ticked. Not shown on an installation that sends no email.
 */
function Emails({ me }: { me: Me }) {
  const queryClient = useQueryClient();
  const choices = useQuery({ queryKey: ["emails"], queryFn: api.emailChoices });
  const save = useMutation({
    mutationFn: api.setEmailChoices,
    onSuccess: (saved) => queryClient.setQueryData(["emails"], saved),
  });
  return (
    <section>
      <h2>Emails</h2>
      {me.emailVerified ? null : (
        <p className="muted">
          These go out once you have confirmed your address, with the link we sent to {me.email}.
        </p>
      )}
      <ErrorNote error={choices.error ?? save.error} />
      {choices.data ? (
        <fieldset className="choices" disabled={save.isPending}>
          <legend>Email me</legend>
          {EMAILS.map(([kind, label]) => (
            <label className="check" key={kind}>
              <input
                type="checkbox"
                checked={choices.data[kind]}
                onChange={(event) => save.mutate({ [kind]: event.target.checked })}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
    </section>
  );
}

const ACCESS_LABELS: Record<TokenAccess, Option> = {
  read: ["Read only", "It can look, and change nothing."],
  write: ["Read and write", "It can do whatever you can."],
};

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** "Read only · ends in x7Qa · made Dec 7, 2026 · last used Dec 8, 2026" */
const describeToken = (token: ApiToken) =>
  [
    token.access === "read" ? "Read only" : "Read and write",
    token.league ? `${token.league.name} only` : "every league",
    `ends in ${token.ending}`,
    `made ${day.format(new Date(token.createdAt))}`,
    token.lastUsedAt ? `last used ${day.format(new Date(token.lastUsedAt))}` : "never used",
  ].join(" · ");

/**
 * API tokens: how a script signs in as this person. One is shown in full
 * only when it has just been made.
 */
function Tokens() {
  const queryClient = useQueryClient();
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: api.tokens });
  const [name, setName] = useState("");
  const [access, setAccess] = useState<TokenAccess>("read");
  // Which league a new token is for: "all", or a league's id.
  const [reach, setReach] = useState("all");
  const leagues = useQuery({ queryKey: ["leagues"], queryFn: api.leagues });
  const reaches: Record<string, Option> = {
    all: ["Every league you are in", "It is you everywhere, as you are when signed in."],
  };
  for (const league of leagues.data ?? []) {
    if (league.ended) continue;
    reaches[String(league.id)] = [
      `${league.name} only`,
      "It reaches that league and nothing else, through all its seasons.",
    ];
  }
  const [made, setMade] = useState<NewApiToken | null>(null);
  const changed = () => queryClient.invalidateQueries({ queryKey: ["tokens"] });
  const create = useMutation({
    mutationFn: () => api.createToken(name.trim(), access, reach === "all" ? null : Number(reach)),
    onSuccess: (token) => {
      setMade(token);
      setName("");
      return changed();
    },
  });
  const revoke = useMutation({
    mutationFn: (token: ApiToken) => api.revokeToken(token.id),
    onSuccess: (_, token) => {
      if (made?.id === token.id) setMade(null);
      return changed();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) create.mutate();
  }

  return (
    <section>
      <h2>API tokens</h2>
      <p className="muted">
        For a script or a bot of your own. Whatever sends a token is you, in every league you are in
        or in the one you choose, so keep it like a password.{" "}
        <Link to="/guide">How to use the API</Link>, and{" "}
        <Link to="/reference">everything it offers</Link>.
      </p>
      {made ? (
        <div className="banner" role="status">
          <p>
            <strong>{made.name}</strong> is made. Copy the token now: it is not shown again.
          </p>
          <p>
            <code className="token">{made.token}</code>
          </p>
          <p className="muted">
            Send it with every request, as the header <code>Authorization: Bearer</code> and the
            token.
          </p>
        </div>
      ) : null}
      <ErrorNote error={tokens.error ?? revoke.error} />
      {tokens.data && tokens.data.length > 0 ? (
        <ul className="cards" aria-label="Your API tokens">
          {tokens.data.map((token) => (
            <li key={token.id}>
              <div className="row">
                <div>
                  <strong>{token.name}</strong>
                  <span className="muted">{describeToken(token)}</span>
                </div>
                <button
                  className="button"
                  type="button"
                  aria-label={`Revoke ${token.name}`}
                  disabled={revoke.isPending}
                  onClick={() => {
                    if (window.confirm(`Revoke ${token.name}? Whatever uses it stops working.`)) {
                      revoke.mutate(token);
                    }
                  }}
                >
                  Revoke
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={onSubmit}>
        <Field
          label="Name for a new token"
          hint="What it is for, so you know which one to revoke later."
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          required
        />
        <Choice
          label="What it can do"
          value={access}
          options={ACCESS_LABELS}
          onChange={setAccess}
        />
        {Object.keys(reaches).length > 1 ? (
          <Choice label="Where it works" value={reach} options={reaches} onChange={setReach} />
        ) : null}
        <ErrorNote error={create.error} />
        <button className="button primary" type="submit" disabled={create.isPending}>
          Make a token
        </button>
      </form>
    </section>
  );
}

/** The signed-in person's own settings. */
export function Account() {
  const me = useMe().data;
  const emailEnabled = useEmailEnabled();
  if (!me) return <Loading />;
  return (
    <>
      <h1>Your account</h1>
      <p className="muted">Signed in as {me.email}</p>
      <NameForm me={me} />
      <EmailForm me={me} />
      <PasswordForm />
      {emailEnabled ? <Emails me={me} /> : null}
      <Appearance />
      <Tokens />
    </>
  );
}
