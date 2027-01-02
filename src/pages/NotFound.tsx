/**
 * A page that does not exist should say so.
 *
 * Every unknown address used to fall through to the sign-in page with a 200, which is wrong twice over: a
 * shopkeeper following a stale link was shown a login form and assumed they had been signed out, and a search
 * engine was told the page existed and indexed the login form under it.
 */
import { Link } from 'react-router-dom';
import { useEffect } from 'react';

export default function NotFound() {
  useEffect(() => { document.title = 'Page not found — Corpus360 Lite'; }, []);
  return (
    <main className="nf-wrap">
      <div className="nf-card">
        <p className="nf-code">404</p>
        <h1>We could not find that page</h1>
        <p className="nf-text">
          The address may have been mistyped, or the page may have moved. Nothing is wrong with your account.
        </p>
        <div className="nf-acts">
          <Link className="nf-btn nf-primary" to="/">Go to the home page</Link>
          <Link className="nf-btn" to="/login">Sign in</Link>
          <Link className="nf-btn" to="/pricing">See pricing</Link>
        </div>
      </div>
    </main>
  );
}
