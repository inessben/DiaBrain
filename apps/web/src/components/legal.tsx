import {
  LEGAL_DOCUMENTS,
  LEGAL_VERSION_LABEL,
  getLegalDocument,
  legalDraftNotice,
  legalMissing,
  legalParts,
  type LegalId,
} from '@diabrain/core';
import type { Metadata } from 'next';
import Link from 'next/link';

export function legalMetadata(id: LegalId): Metadata {
  const { title, summary } = getLegalDocument(id);
  return { title, description: summary };
}

/** Passage à compléter mis en évidence, pour qu'aucun ne parte en ligne sans être vu. */
const Rich = ({ children }: { children: string }) =>
  legalParts(children).map((part, i) =>
    part.missing ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>,
  );

export function LegalPage({ id }: { id: LegalId }) {
  const doc = getLegalDocument(id);
  const missing = legalMissing(doc);
  return (
    <>
      <section className="page-banner">
        <div className="container">
          <nav aria-label="Fil d'Ariane" className="breadcrumb">
            <ol>
              <li>
                <Link href="/">Accueil</Link>
              </li>
              <li aria-current="page">{doc.title}</li>
            </ol>
          </nav>
          <h1 className="display display--page">
            {doc.title}
            <span className="dot">.</span>
          </h1>
          <p className="lead">{doc.summary}</p>
        </div>
      </section>
      <div className="container legal">
        <nav className="legal__index" aria-labelledby="titre-sommaire">
          <h2 id="titre-sommaire" className="legal__index-title">
            Sur cette page
          </h2>
          <ul>
            {doc.sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`}>{s.title}</a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="legal__text">
          <p className="muted">{LEGAL_VERSION_LABEL}</p>
          {missing > 0 && <p className="notice">{legalDraftNotice(missing)}</p>}
          {doc.sections.map((s) => (
            <section key={s.id} aria-labelledby={s.id}>
              <h2 id={s.id}>{s.title}</h2>
              {s.text?.map((t) => (
                <p key={t}>
                  <Rich>{t}</Rich>
                </p>
              ))}
              {s.list && (
                <ul>
                  {s.list.map((t) => (
                    <li key={t}>
                      <Rich>{t}</Rich>
                    </li>
                  ))}
                </ul>
              )}
              {s.after?.map((t) => (
                <p key={t}>
                  <Rich>{t}</Rich>
                </p>
              ))}
            </section>
          ))}
        </div>
      </div>
    </>
  );
}

export function LegalLinks() {
  return (
    <ul className="site-footer__legal">
      {LEGAL_DOCUMENTS.map((d) => (
        <li key={d.id}>
          <Link href={d.path}>{d.title}</Link>
        </li>
      ))}
    </ul>
  );
}
