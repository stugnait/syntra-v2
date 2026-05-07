const uploadIntent = '/register?intent=upload&next=/app/upload';
const faceitIntent = '/register?intent=faceit&next=/app/integrations/faceit';

function ProductMockup() {
  return (
      <div className="cs-product-mockup" aria-label="SYNTRA product preview">
        <div className="cs-window-bar">
          <span className="red" />
          <span className="yellow" />
          <span className="green" />
          <b>syntra.gg/review</b>
          <em>Live sample</em>
        </div>
        <div className="cs-review-head">
          <div>
            <small>Match overview</small>
            <strong>Team A 13 : 10 Team B</strong>
          </div>
          <span>Key round: 18</span>
        </div>
        <div className="cs-product-grid">
          <section className="cs-player-table">
            <div><b>Player</b><b>Rating</b><b>ADR</b><b>KAST</b></div>
            {[
              ['vex', '1.32', '91', '78%'],
              ['mono', '1.18', '84', '74%'],
              ['kira', '1.05', '76', '71%'],
              ['frost', '0.92', '64', '62%'],
            ].map((row) => (
                <div key={row[0]}>{row.map((item) => <span key={item}>{item}</span>)}</div>
            ))}
          </section>
          <section className="cs-radar-mini">
            <i className="path a" />
            <i className="path b" />
            <span className="player ct one" />
            <span className="player ct two" />
            <span className="player t three" />
            <span className="player t four" />
          </section>
          <section className="cs-heatmap-mini">
            <i className="hot a" />
            <i className="hot b" />
            <i className="warm c" />
            <i className="cool d" />
          </section>
          <section className="cs-ai-mini">
            <small>AI report</small>
            <b>Mid control collapsed after first contact.</b>
            <p>Review spacing and trade distance before A splits.</p>
          </section>
        </div>
      </div>
  );
}

export default function LandingPage() {
  return (
      <main className="cs-landing">
        <header className="cs-header">
          <a className="cs-brand" href="/">
            <span>S</span>
            <b>SYNTRA</b>
          </a>
          <nav>
            <a href="#product">Product</a>
            <a href="#how-it-works">How it works</a>
            <a href="#analytics">Analytics</a>
            <a href="#pricing">Pricing</a>
          </nav>
          <div>
            <a className="cs-link" href="/login">Sign in</a>
            <a className="cs-btn primary" href={uploadIntent}>Start analysis</a>
          </div>
        </header>

        <section className="cs-hero">
          <div>
            <p className="cs-kicker">CS2 demo review for serious players</p>
            <h1>Review CS2 demos like a serious team</h1>
            <p>
              Upload a .dem file or sync FACEIT matches. SYNTRA turns raw demos
              into radar replay, player stats, zone heatmaps and AI match analysis.
            </p>
            <div className="cs-actions">
              <a className="cs-btn primary" href={uploadIntent}>Analyze my demo</a>
              <a className="cs-btn ghost" href="/sample-report">View sample report</a>
            </div>
            <div className="cs-proof">
              <span>Radar replay</span>
              <span>Player stats</span>
              <span>Zone heatmaps</span>
              <span>FACEIT sync</span>
              <span>AI review</span>
            </div>
          </div>
          <ProductMockup />
        </section>

        <section className="cs-section cs-problem">
          <div className="cs-section-head">
            <h2>The scoreboard shows the result. It does not explain the round.</h2>
          </div>
          <div className="cs-card-grid three">
            <article><b>You lose rounds without knowing where control broke.</b></article>
            <article><b>Player stats are scattered across demos.</b></article>
            <article><b>Manual review takes too long to repeat after every match.</b></article>
          </div>
        </section>

        <section className="cs-section" id="product">
          <div className="cs-section-head">
            <p className="cs-kicker">Solution</p>
            <h2>SYNTRA turns demos into a review workspace</h2>
          </div>
          <div className="cs-card-grid three">
            <article className="cs-shot-card"><span>Match overview</span><div className="bars" /></article>
            <article className="cs-shot-card"><span>Radar replay</span><div className="radar" /></article>
            <article className="cs-shot-card"><span>AI report</span><p>Why the round broke, what worked, and what to fix next.</p></article>
          </div>
        </section>

        <section className="cs-section" id="how-it-works">
          <div className="cs-section-head">
            <p className="cs-kicker">How it works</p>
            <h2>From raw demo to tactical review</h2>
          </div>
          <div className="cs-pipeline">
            {['Upload or sync', 'Parse demo', 'Build stats', 'Replay rounds', 'Get AI notes'].map((step, index) => (
                <article key={step}>
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <b>{step}</b>
                </article>
            ))}
          </div>
        </section>

        <section className="cs-section" id="analytics">
          <div className="cs-section-head">
            <p className="cs-kicker">Analytics</p>
            <h2>Review graphs that point to decisions</h2>
          </div>
          <div className="cs-analytics-grid">
            <article><b>Player rating / ADR / KAST</b><div className="chart-bars" /></article>
            <article><b>Round timeline</b><div className="timeline-mock" /></article>
            <article><b>Zone heatmap</b><div className="heatmap-mock" /></article>
            <article><b>Utility value bars</b><div className="utility-mock" /></article>
          </div>
        </section>

        <section className="cs-section cs-radar-showcase">
          <div>
            <p className="cs-kicker">Radar Replay</p>
            <h2>Watch the round before judging the score</h2>
            <p>Pause fights, inspect spacing, follow grenade paths and review CT/T movement by round.</p>
            <a className="cs-btn ghost" href="/sample-report">Watch sample round</a>
          </div>
          <div className="cs-wide-radar">
            <i className="path a" /><i className="path b" />
            <span className="player ct one" /><span className="player t four" />
          </div>
        </section>

        <section className="cs-section cs-ai-block">
          <div>
            <p className="cs-kicker">AI Analysis</p>
            <h2>Short reports grounded in parsed match facts</h2>
            <p>SYNTRA uses openings, trades, utility, zones, side splits and key rounds to explain what changed the result.</p>
            <a className="cs-btn primary" href={uploadIntent}>Generate review from my demo</a>
          </div>
          <article>
            <b>Match analysis</b>
            <p>Team A won the first kill but lost mid spacing before the site hit. Round 18 should be reviewed for trade distance and late utility.</p>
          </article>
        </section>

        <section className="cs-section cs-faceit">
          <div>
            <p className="cs-kicker">FACEIT</p>
            <h2>Import your recent FACEIT matches automatically</h2>
            <p>Connect your nickname and keep your latest demos flowing into one review space.</p>
          </div>
          <a className="cs-btn primary" href={faceitIntent}>Connect FACEIT</a>
        </section>

        <section className="cs-section" id="pricing">
          <div className="cs-section-head">
            <p className="cs-kicker">Pricing</p>
            <h2>Choose how deep you want to review</h2>
          </div>
          <div className="cs-card-grid three">
            {[
              ['Free', 'Start free', ['Manual demo upload', 'Basic stats', 'Demo history']],
              ['Starter', 'Get Starter', ['More demo uploads', 'Radar replay', 'FACEIT imports']],
              ['Pro', 'Go Pro', ['AI analysis', 'Custom zones', 'Advanced workflow']],
            ].map(([plan, cta, items]) => (
                <article className="cs-price" key={plan}>
                  <h3>{plan}</h3>
                  <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>
                  <a className={plan === 'Pro' ? 'cs-btn primary' : 'cs-btn ghost'} href={uploadIntent}>{cta}</a>
                </article>
            ))}
          </div>
        </section>

        <section className="cs-final">
          <h2>Your next fix is already inside your last demo</h2>
          <a className="cs-btn primary" href={uploadIntent}>Upload demo</a>
        </section>

        <footer className="cs-footer">
          <b>SYNTRA</b>
          <span>Structured CS2 stats, radar replay and tactical analysis.</span>
        </footer>
      </main>
  );
}
