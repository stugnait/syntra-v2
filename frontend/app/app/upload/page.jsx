'use client';

export default function AppUploadPage() {
  return (
      <main className="auth-route">
        <section className="auth-route-card">
          <h1>Upload your first demo</h1>
          <p>Guided upload will live here. Continue to the workspace for the current parser flow.</p>
          <div className="parse-progress">
            {['Uploading', 'Queued', 'Parsing ticks', 'Building stats', 'Ready'].map((step, index) => (
                <span key={step} className={index === 0 ? 'active' : ''}>{step}</span>
            ))}
          </div>
          <a className="cs-btn primary" href="/app">Open workspace</a>
        </section>
      </main>
  );
}
