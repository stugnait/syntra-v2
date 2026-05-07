'use client';

export default function FaceitIntegrationPage() {
  return (
      <main className="auth-route">
        <section className="auth-route-card">
          <h1>Connect FACEIT</h1>
          <p>Guided FACEIT connection will live here. Continue to the workspace to use the current integration panel.</p>
          <div className="faceit-flow compact">
            {['FACEIT nickname', 'Match history', '.dem import', 'Parsed report'].map((item) => <span key={item}>{item}</span>)}
          </div>
          <a className="cs-btn primary" href="/app">Open workspace</a>
        </section>
      </main>
  );
}
