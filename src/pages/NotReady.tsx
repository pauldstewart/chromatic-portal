import { Link } from "react-router-dom";

/** Shown for parts of the portal still being built. */
export function NotReady({ title }: { title: string }) {
  return (
    <main className="page">
      <h1>{title}</h1>
      <section className="card">
        <p>This part of the portal isn't ready yet.</p>
        <p><Link to="/">Back to Home</Link></p>
      </section>
    </main>
  );
}
