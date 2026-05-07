export default function SampleReportPage() {
  return (
      <main className="sample-report-page">
        <header className="cs-header compact">
          <a className="cs-brand" href="/"><span>S</span><b>Syntra</b></a>
          <a className="cs-btn primary" href="/register?intent=upload&next=/app/upload">Analyze my demo</a>
        </header>
        <section className="sample-report-hero">
          <p className="cs-kicker">Public sample report</p>
          <h1>Mirage review: Team A 13 : 10 Team B</h1>
          <p>No login required. This is the kind of review Syntra opens after a parsed demo.</p>
        </section>
        <section className="sample-report-grid">
          <article>
            <b>Key round: Round 18</b>
            <p>Team A won the opening kill, then lost mid control before the A-site hit.</p>
          </article>
          <article>
            <b>Radar replay</b>
            <div className="cs-wide-radar"><i className="path a" /><i className="path b" /><span className="player ct one" /><span className="player t four" /></div>
          </article>
          <article>
            <b>Zone heatmap</b>
            <div className="heatmap-mock" />
          </article>
          <article>
            <b>AI note</b>
            <p>Review untraded deaths around connector and late jungle smoke timing on T-side A rounds.</p>
          </article>
        </section>
      </main>
  );
}
