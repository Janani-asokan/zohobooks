import { useEffect, Fragment } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, FileText } from 'lucide-react';
import { LxFooter, LxHeader } from './LandingChrome';
import { POLICIES, policyBySlug, type PolicyBlock } from './policyDocs';
import '@/styles/site.css';

/**
 * The company's policies, exactly as approved (scripts/build-policies.mjs turns the signed documents into
 * src/pages/policyDocs.ts). Each one is a page of its own, so the refund policy, the terms and the rest can be
 * linked to directly — by the website footer, by a payment provider, or by an app store listing.
 */

/** The documents say **like this** when a word is bold. */
function Rich({ text }: { text: string }) {
  return <>{text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>))}</>;
}

function Block({ b }: { b: PolicyBlock }) {
  if (b.type === 'h2') return <h2><Rich text={b.text ?? ''} /></h2>;
  if (b.type === 'h3') return <h3><Rich text={b.text ?? ''} /></h3>;
  if (b.type === 'ul') return <ul>{(b.items ?? []).map((t, i) => <li key={i}><Rich text={t} /></li>)}</ul>;
  if (b.type === 'table') {
    return (
      <div className="pol-table">
        <table>
          <thead><tr>{(b.head ?? []).map((h, i) => <th key={i}><Rich text={h} /></th>)}</tr></thead>
          <tbody>{(b.rows ?? []).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}><Rich text={c} /></td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
  return <p><Rich text={b.text ?? ''} /></p>;
}

/** /policies — every policy in one place. */
export function PolicyIndex() {
  useEffect(() => { document.title = 'Policies — Corpus360 Lite'; }, []);
  return (
    <div className="st">
      <LxHeader />
      <main id="main" className="st-sec">
        <div className="st-wrap">
          <div className="st-head">
            <span className="st-eyebrow">Legal</span>
            <h2>Our <span className="st-hl">policies</span>, in plain words.</h2>
            <p>Everything that governs your use of Corpus360 Lite — what we promise, what we charge, how we handle your data, and how to get your money back.</p>
          </div>
          <div className="pol-grid">
            {POLICIES.map((p) => (
              <Link key={p.slug} to={`/policies/${p.slug}`} className="pol-card">
                <span className="pol-ic"><FileText size={18} /></span>
                <strong>{p.title}</strong>
                <span className="pol-date">Effective {p.effective}</span>
              </Link>
            ))}
          </div>
        </div>
      </main>
      <LxFooter />
    </div>
  );
}

/** /policies/:slug — one policy. */
export function PolicyPage() {
  const { slug } = useParams();
  const doc = policyBySlug(slug);
  useEffect(() => { document.title = doc ? `${doc.title} — Corpus360 Lite` : 'Policy not found — Corpus360 Lite'; }, [doc]);
  return (
    <div className="st">
      <LxHeader />
      <main id="main" className="st-sec">
        <article className="pol-doc">
          <Link to="/policies" className="st-link"><ArrowLeft size={15} /> All policies</Link>
          {doc ? (
            <>
              <h1>{doc.title}</h1>
              {doc.effective && <p className="pol-date">Effective {doc.effective}</p>}
              {doc.blocks.map((b, i) => <Block key={i} b={b} />)}
            </>
          ) : (
            <>
              <h1>We couldn’t find that policy</h1>
              <p>It may have been renamed. Every policy we publish is listed on the <Link to="/policies">policies page</Link>.</p>
            </>
          )}
        </article>
      </main>
      <LxFooter />
    </div>
  );
}
