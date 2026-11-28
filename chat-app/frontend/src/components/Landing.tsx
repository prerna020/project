import { useState, type FormEvent } from "react";
import { Icon } from "./Icons";

interface Props {
  invited: boolean;
  busy: boolean;
  error: string;
  onAuthenticate: (mode: "login" | "register", username: string, password: string) => Promise<void>;
}

export default function Landing({ invited, busy, error, onAuthenticate }: Props) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onAuthenticate(mode, username.trim(), password);
  }

  return <div className="workspace-lobby">
    <header className="lobby-top"><span className="brand-mark"><Icon name="logo" size={22} /></span><strong>Nexus</strong></header>
    <main className="lobby-main sign-in">
      <section className="lobby-intro">
        <h1>{invited ? "Join a room" : "Welcome to Nexus"}</h1>
        <p>{invited ? "Sign in or create an account to accept your invite." : "Sign in to see your rooms and pick up where you left off."}</p>
      </section>
      <section className="lobby-card">
        <h2>{mode === "register" ? "Create an account" : "Sign in"}</h2>
        <form onSubmit={submit}>
          <label>Username
            <input required minLength={2} maxLength={32} value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
          </label>
          <label>Password
            <input type="password" required minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === "register" ? "new-password" : "current-password"} />
          </label>
          {error && <p className="lobby-error" role="alert">{error}</p>}
          <button className="primary-button" disabled={busy}>{busy ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}</button>
        </form>
        <button className="text-button" disabled={busy} onClick={() => setMode(mode === "register" ? "login" : "register")}>
          {mode === "register" ? "I already have an account" : "Create an account"}
        </button>
      </section>
    </main>
  </div>;
}
