"use client"

import { useEffect, useState } from "react"
import Link from "next/link"


function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll("[data-reveal]")
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("is-visible")
            io.unobserve(e.target)
          }
        })
      },
      { threshold: 0.1 }
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])
}

const TEAL = "oklch(0.72 0.17 195)"
const TEAL_DIM = "oklch(0.72 0.17 195 / 0.12)"
const TEAL_MID = "oklch(0.72 0.17 195 / 0.4)"
const uploadIntent = "/register?intent=upload&next=/app/upload"
const faceitIntent = "/register?intent=faceit&next=/app/integrations/faceit"


function Nav() {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 40)
    window.addEventListener("scroll", h, { passive: true })
    return () => window.removeEventListener("scroll", h)
  }, [])

  const links = [
    { label: "Product", href: "#product" },
    { label: "How it works", href: "#how-it-works" },
    { label: "Analytics", href: "#analytics" },
    { label: "Pricing", href: "#pricing" },
    { label: "FAQ", href: "#faq" },
  ]

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        scrolled ? "bg-background/90 backdrop-blur-md border-b border-border" : ""
      }`}
    >
      <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-1.5 group">
          <span className="text-foreground font-semibold tracking-tight text-base">
            SYN<span style={{ color: TEAL }}>TRA</span>
          </span>
        </Link>

        <nav className="hidden md:flex items-center gap-7" aria-label="Main navigation">
          {links.map((l) => (
            <a
              key={l.label}
              href={l.href}
              className="text-sm text-muted-foreground hover:text-foreground transition-colors duration-150"
            >
              {l.label}
            </a>
          ))}
        </nav>

        <div className="hidden md:flex items-center gap-3">
          <Link
            href="/login"
            className="text-sm text-muted-foreground hover:text-foreground transition-colors duration-150"
          >
            Sign in
          </Link>
          <Link
            href={uploadIntent}
            className="px-4 py-2 text-sm font-medium bg-foreground text-background rounded-sm hover:bg-accent hover:text-accent-foreground transition-all duration-200"
          >
            Upload demo
          </Link>
        </div>

        <button
          className="md:hidden text-muted-foreground hover:text-foreground transition-colors"
          onClick={() => setOpen(!open)}
          aria-label="Toggle menu"
          aria-expanded={open}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
            {open ? (
              <>
                <line x1="4" y1="4" x2="16" y2="16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="16" y1="4" x2="4" y2="16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </>
            ) : (
              <>
                <line x1="3" y1="6" x2="17" y2="6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="3" y1="10" x2="17" y2="10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="3" y1="14" x2="17" y2="14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </>
            )}
          </svg>
        </button>
      </div>

      {open && (
        <div className="md:hidden bg-background border-b border-border px-6 pb-6 flex flex-col gap-4 animate-in slide-in-from-top-2 duration-200">
          {links.map((l) => (
            <a
              key={l.label}
              href={l.href}
              className="text-sm text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => setOpen(false)}
            >
              {l.label}
            </a>
          ))}
          <hr className="border-border" />
          <Link href="/login" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
            Sign in
          </Link>
          <Link
            href={uploadIntent}
            className="text-center px-4 py-2 text-sm font-medium bg-foreground text-background rounded-sm"
          >
            Upload demo
          </Link>
        </div>
      )}
    </header>
  )
}


function Hero() {
  return (
    <section className="relative pt-36 pb-28 px-6 overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(oklch(0.26 0.006 240 / 0.35) 1px, transparent 1px), linear-gradient(90deg, oklch(0.26 0.006 240 / 0.35) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
        aria-hidden
      />
      <div
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[420px] rounded-full opacity-[0.08] blur-3xl"
        style={{ background: TEAL }}
        aria-hidden
      />

      <div className="relative max-w-4xl mx-auto text-center">
        <div
          data-reveal
          className="inline-flex items-center gap-2 px-3 py-1.5 border border-border rounded-full text-xs text-muted-foreground tracking-widest uppercase mb-8"
          style={{ animationDelay: "0ms" }}
        >
          <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: TEAL }} aria-hidden />
          CS2 demo review for serious players
        </div>

        <h1
          data-reveal
          className="text-5xl md:text-7xl font-semibold tracking-tight text-foreground text-balance leading-[1.07] mb-6"
          style={{ animationDelay: "80ms" }}
        >
          Turn every CS2 demo<br className="hidden md:block" /> into a clear tactical review
        </h1>

        <p
          data-reveal
          className="text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto leading-relaxed mb-10 text-pretty"
          style={{ animationDelay: "160ms" }}
        >
          Upload a .dem file or sync your FACEIT matches. Syntra parses rounds, player stats,
          zones, utility and radar movement, then turns the data into practical match and player analysis.
        </p>

        <div
          data-reveal
          className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-10"
          style={{ animationDelay: "240ms" }}
        >
          <Link
            href={uploadIntent}
            className="px-6 py-3 text-sm font-medium bg-foreground text-background rounded-sm hover:bg-accent hover:text-accent-foreground transition-all duration-200 w-full sm:w-auto text-center"
          >
            Analyze my demo
          </Link>
          <a
            href="/sample-report"
            className="px-6 py-3 text-sm font-medium border border-border text-foreground rounded-sm hover:border-muted-foreground transition-all duration-200 w-full sm:w-auto text-center"
          >
            View sample report
          </a>
        </div>

        <div
          data-reveal
          className="flex flex-wrap items-center justify-center gap-2 mb-16"
          style={{ animationDelay: "300ms" }}
        >
          {["Upload .dem", "FACEIT import", "Radar replay", "AI match notes"].map((f) => (
            <span key={f} className="px-3 py-1 text-xs border border-border text-muted-foreground rounded-full">
              {f}
            </span>
          ))}
        </div>

        <div
          data-reveal
          className="relative mx-auto max-w-2xl rounded-lg border border-border bg-card overflow-hidden"
          style={{ animationDelay: "380ms" }}
        >
          <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
            <div className="flex gap-1.5" aria-hidden>
              <span className="w-3 h-3 rounded-full bg-border" />
              <span className="w-3 h-3 rounded-full bg-border" />
              <span className="w-3 h-3 rounded-full bg-border" />
            </div>
            <span className="text-xs text-muted-foreground font-mono ml-2">syntra.gg/review</span>
            <span
              className="ml-auto text-xs px-2 py-0.5 rounded-full font-mono"
              style={{ background: TEAL_DIM, color: TEAL }}
            >
              Live sample
            </span>
          </div>
          <div className="p-5">
            <div className="flex items-center justify-between mb-4">
              <span className="text-sm text-muted-foreground">Match overview</span>
              <span className="text-xs text-muted-foreground font-mono">Key round: 18</span>
            </div>
            <div className="flex items-center justify-center gap-5 mb-5">
              <span className="text-foreground font-semibold">Team A</span>
              <span className="text-2xl font-semibold tabular-nums font-mono" style={{ color: TEAL }}>
                13 : 10
              </span>
              <span className="text-foreground font-semibold">Team B</span>
            </div>
            <div className="border border-border rounded-sm overflow-hidden mb-4">
              <div className="grid grid-cols-5 px-4 py-2 text-xs text-muted-foreground border-b border-border uppercase tracking-wider">
                <span>Player</span>
                <span className="text-right">Rating</span>
                <span className="text-right">ADR</span>
                <span className="text-right">KAST</span>
                <span className="text-right">Impact</span>
              </div>
              {[
                { name: "vex", rating: "1.32", adr: "91", kast: "78%", impact: "1.41" },
                { name: "mono", rating: "1.18", adr: "84", kast: "74%", impact: "1.19" },
                { name: "kira", rating: "1.05", adr: "76", kast: "71%", impact: "1.02" },
                { name: "frost", rating: "0.92", adr: "64", kast: "62%", impact: "0.87" },
              ].map((p, i) => (
                <div
                  key={p.name}
                  className={`grid grid-cols-5 px-4 py-2.5 text-sm ${i !== 3 ? "border-b border-border" : ""}`}
                >
                  <span className="text-foreground font-mono">{p.name}</span>
                  <span className="text-right font-mono" style={{ color: TEAL }}>{p.rating}</span>
                  <span className="text-right text-foreground font-mono">{p.adr}</span>
                  <span className="text-right text-muted-foreground font-mono">{p.kast}</span>
                  <span className="text-right text-muted-foreground font-mono">{p.impact}</span>
                </div>
              ))}
            </div>
            <div
              className="rounded-sm p-3 text-xs text-muted-foreground leading-relaxed"
              style={{ background: "oklch(0.72 0.17 195 / 0.08)", borderLeft: `2px solid ${TEAL_MID}` }}
            >
              <span className="block text-foreground mb-1 font-medium text-xs uppercase tracking-wider">AI report</span>
              Mid control collapsed after first contact. Review spacing and trade distance before A splits on Round 18.
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}


function Problem() {
  const problems = [
    {
      title: "Stats without context",
      desc: "Rating, ADR and KAST matter more when connected to rounds, sides and positions.",
    },
    {
      title: "Rounds are hard to review manually",
      desc: "Radar replay lets you inspect spacing, trades, rotations and grenade timing.",
    },
    {
      title: "Teams repeat the same mistakes",
      desc: "Zone heatmaps expose where players lose space, take bad duels or arrive late.",
    },
  ]

  return (
    <section className="py-28 px-6 border-t border-border" id="product">
      <div className="max-w-6xl mx-auto">
        <div className="max-w-2xl mb-16" data-reveal>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">The problem</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance leading-tight">
            Most demo reviews stop at the scoreboard
          </h2>
          <p className="mt-5 text-muted-foreground leading-relaxed text-pretty">
            Kills and deaths explain what happened. They rarely explain why it happened. Syntra shows where rounds broke,
            which zones created losses, who won openings, who died untraded, and whether utility actually created value.
          </p>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          {problems.map((item, i) => (
            <div
              key={item.title}
              data-reveal
              className="border border-border rounded-sm p-6 bg-card"
              style={{ transitionDelay: `${i * 80}ms` }}
            >
              <div
                className="w-8 h-8 rounded-sm flex items-center justify-center mb-4 text-xs font-mono"
                style={{ background: TEAL_DIM, color: TEAL }}
              >
                0{i + 1}
              </div>
              <p className="text-foreground font-medium mb-2">{item.title}</p>
              <p className="text-sm text-muted-foreground leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}


function Dashboard() {
  return (
    <section className="py-28 px-6 border-t border-border">
      <div className="max-w-6xl mx-auto grid md:grid-cols-2 gap-16 items-center">
        <div data-reveal>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">Dashboard</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance leading-tight mb-6">
            One dashboard for the whole match
          </h2>
          <p className="text-muted-foreground leading-relaxed text-pretty mb-8">
            See the match from every angle: player performance, team comparison, round outcomes, side splits and key
            indicators in one calm workspace built for review sessions.
          </p>
          <a
            href="#"
            className="inline-flex items-center gap-2 text-sm font-medium transition-all duration-200 group"
            style={{ color: TEAL }}
          >
            Open dashboard preview
            <svg
              width="14" height="14" viewBox="0 0 14 14" fill="none"
              className="group-hover:translate-x-0.5 transition-transform duration-200"
              aria-hidden
            >
              <path d="M1 7h12M7 1l6 6-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        </div>

        <div data-reveal className="border border-border rounded-sm bg-card overflow-hidden" style={{ transitionDelay: "100ms" }}>
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <span className="text-sm font-medium text-foreground font-mono">Match review</span>
            <span className="text-xs text-muted-foreground font-mono">Mirage · Best of 1</span>
          </div>
          <div className="p-5">
            <div className="flex items-center justify-center gap-5 mb-5">
              <span className="text-sm text-foreground font-semibold">Tempo</span>
              <span className="text-xl font-semibold tabular-nums font-mono" style={{ color: TEAL }}>13 : 10</span>
              <span className="text-sm text-foreground font-semibold">Axiom</span>
            </div>
            <p className="text-xs text-muted-foreground uppercase tracking-widest mb-3">Avg ADR per half</p>
            <div className="space-y-2 mb-5">
              {[
                { name: "vex", t: 92, ct: 87 },
                { name: "mono", t: 74, ct: 81 },
                { name: "kira", t: 68, ct: 72 },
              ].map((p) => (
                <div key={p.name} className="flex items-center gap-3">
                  <span className="text-xs font-mono text-muted-foreground w-10 shrink-0">{p.name}</span>
                  <div className="flex-1 flex gap-1 h-4 items-center">
                    <div
                      className="h-2.5 rounded-full"
                      style={{ width: `${(p.t / 100) * 100}%`, background: TEAL, opacity: 0.85 }}
                    />
                  </div>
                  <span className="text-xs font-mono text-muted-foreground w-6 text-right">{p.t}</span>
                </div>
              ))}
            </div>
            <div
              className="rounded-sm p-3 flex items-center gap-3 text-sm"
              style={{ background: TEAL_DIM }}
            >
              <span className="text-xs font-mono" style={{ color: TEAL }}>Round 18</span>
              <span className="text-muted-foreground text-xs flex-1 text-pretty">
                First kill secured — mid control lost before site hit. Trade distance too wide.
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}


function HowItWorks() {
  const steps = [
    {
      num: "01",
      label: "Upload or sync",
      desc: "Upload a .dem manually or import recent FACEIT matches.",
    },
    {
      num: "02",
      label: "Parse every round",
      desc: "Syntra extracts players, ticks, kills, damage, grenades, sides and movement.",
    },
    {
      num: "03",
      label: "Build tactical stats",
      desc: "Rating, ADR, KAST, impact, opening duels, trades, utility and zone metrics.",
    },
    {
      num: "04",
      label: "Replay the match",
      desc: "Radar view shows positioning, grenade paths, deaths and movement by round.",
    },
    {
      num: "05",
      label: "Generate analysis",
      desc: "AI turns the facts into match and player notes: what went wrong and what to fix.",
    },
  ]

  return (
    <section id="how-it-works" className="py-28 px-6 border-t border-border">
      <div className="max-w-6xl mx-auto">
        <div className="mb-16" data-reveal>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">How it works</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance">
            From raw demo to actionable review
          </h2>
        </div>

        <div className="relative" data-reveal style={{ transitionDelay: "80ms" }}>
          <div
            className="hidden md:block absolute top-[22px] left-8 right-8 h-px"
            style={{
              background: `linear-gradient(90deg, oklch(0.26 0.006 240), ${TEAL_MID}, oklch(0.26 0.006 240))`,
            }}
            aria-hidden
          />
          <div className="grid md:grid-cols-5 gap-6">
            {steps.map((s, i) => (
              <div key={s.num} className="relative flex flex-col gap-3">
                {i < steps.length - 1 && (
                  <div
                    className="md:hidden absolute left-5 top-12 bottom-0 w-px"
                    style={{ background: "oklch(0.26 0.006 240)" }}
                    aria-hidden
                  />
                )}
                <span
                  className="inline-flex w-11 h-11 items-center justify-center border border-border rounded-sm text-xs font-mono text-muted-foreground bg-background relative z-10 shrink-0 transition-all duration-200 hover:border-accent hover:text-accent"
                  style={{ transitionDelay: `${i * 60}ms` }}
                >
                  {s.num}
                </span>
                <p className="text-sm font-medium text-foreground">{s.label}</p>
                <p className="text-xs text-muted-foreground leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-12" data-reveal style={{ transitionDelay: "200ms" }}>
          <Link
            href={uploadIntent}
            className="inline-flex items-center gap-2 text-sm font-medium px-5 py-2.5 border border-border text-foreground rounded-sm hover:border-muted-foreground transition-all duration-200"
          >
            Start with one demo
          </Link>
        </div>
      </div>
    </section>
  )
}


function Analytics() {
  const blocks = [
    {
      label: "Player Performance",
      pos: "top-left",
      desc: "Compare players by impact, not just kills. Spot who creates openings, who survives useful rounds and who needs positional review.",
      visual: (
        <div className="flex items-end gap-2 h-20 mt-3" aria-label="Player performance bar chart">
          {[
            { name: "vex", h: 85, highlight: true },
            { name: "mono", h: 70, highlight: false },
            { name: "kira", h: 58, highlight: false },
            { name: "frost", h: 45, highlight: false },
            { name: "sol", h: 38, highlight: false },
          ].map((p) => (
            <div key={p.name} className="flex flex-col items-center gap-1 flex-1">
              <div
                className="w-full rounded-t-sm transition-all duration-500"
                style={{
                  height: `${p.h}%`,
                  background: p.highlight ? TEAL : "oklch(0.26 0.006 240)",
                }}
              />
              <span className="text-[9px] text-muted-foreground font-mono">{p.name}</span>
            </div>
          ))}
        </div>
      ),
    },
    {
      label: "Zone Heatmap",
      pos: "top-right",
      desc: "Find the areas where rounds collapse. Review deaths, time spent and repeated mistakes by zone.",
      visual: (
        <div className="relative aspect-video mt-3 rounded-sm overflow-hidden" aria-label="Zone heatmap">
          <div className="absolute inset-0 bg-muted" style={{ background: "oklch(0.19 0.006 240)" }} />
          {[
            { x: "18%", y: "25%", size: "44px", opacity: 0.55 },
            { x: "55%", y: "15%", size: "60px", opacity: 0.45 },
            { x: "70%", y: "55%", size: "50px", opacity: 0.6 },
            { x: "30%", y: "60%", size: "38px", opacity: 0.35 },
            { x: "80%", y: "30%", size: "30px", opacity: 0.4 },
          ].map((zone, i) => (
            <div
              key={i}
              className="absolute rounded-full blur-lg"
              style={{
                left: zone.x,
                top: zone.y,
                width: zone.size,
                height: zone.size,
                background: TEAL,
                opacity: zone.opacity,
                transform: "translate(-50%, -50%)",
              }}
              aria-hidden
            />
          ))}
          <div
            className="absolute bottom-2 left-2 text-[9px] font-mono px-1.5 py-0.5 rounded-sm"
            style={{ background: TEAL_DIM, color: TEAL }}
          >
            Mirage — Deaths by zone
          </div>
        </div>
      ),
    },
    {
      label: "Round Timeline",
      pos: "bottom-left",
      desc: "See momentum clearly: lost advantages, key rounds, weak halves and patterns across the match.",
      visual: (
        <div className="mt-3 space-y-1.5" aria-label="Round timeline">
          {[
            { r: "01–05", t: "TTTTT", wins: [1, 0, 1, 1, 0] },
            { r: "06–10", t: "TTTTT", wins: [0, 0, 1, 0, 1] },
            { r: "13–17", t: "CCCCC", wins: [1, 1, 0, 1, 1] },
            { r: "18–23", t: "CCCCC", wins: [0, 1, 1, 0, 1] },
          ].map((row) => (
            <div key={row.r} className="flex items-center gap-2">
              <span className="text-[9px] font-mono text-muted-foreground w-12 shrink-0">{row.r}</span>
              <div className="flex gap-0.5">
                {row.wins.map((w, i) => (
                  <div
                    key={i}
                    className="w-5 h-3.5 rounded-sm"
                    style={{
                      background: w ? TEAL : "oklch(0.55 0.22 25 / 0.7)",
                    }}
                    aria-hidden
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ),
    },
    {
      label: "Utility Value",
      pos: "bottom-right",
      desc: "Separate useful utility from thrown utility. Track whether grenades created damage, space or trade opportunities.",
      visual: (
        <div className="mt-3 space-y-2" aria-label="Utility value breakdown">
          {[
            { label: "HE damage", val: 72 },
            { label: "Molotov dmg", val: 58 },
            { label: "Flash assists", val: 41 },
            { label: "Enemies blind", val: 88 },
          ].map((row) => (
            <div key={row.label} className="flex items-center gap-2">
              <span className="text-[9px] font-mono text-muted-foreground w-20 shrink-0">{row.label}</span>
              <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden" style={{ background: "oklch(0.26 0.006 240)" }}>
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${row.val}%`, background: TEAL, opacity: 0.8 }}
                />
              </div>
              <span className="text-[9px] font-mono text-muted-foreground w-6 text-right">{row.val}</span>
            </div>
          ))}
        </div>
      ),
    },
  ]

  return (
    <section id="analytics" className="py-28 px-6 border-t border-border">
      <div className="max-w-6xl mx-auto">
        <div className="mb-16" data-reveal>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">Analytics</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance">
            Review graphs that point to decisions
          </h2>
        </div>

        <div className="grid md:grid-cols-2 gap-5">
          {blocks.map((block, i) => (
            <div
              key={block.label}
              data-reveal
              className="border border-border rounded-sm p-6 bg-card flex flex-col"
              style={{ transitionDelay: `${i * 80}ms` }}
            >
              <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">{block.label}</p>
              {block.visual}
              <p className="text-sm text-muted-foreground leading-relaxed mt-4">{block.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}


function RadarReplay() {
  const features = [
    "Round selector",
    "Playback speed",
    "Player trails",
    "Grenade paths",
    "CT/T color coding",
    "Health and player labels",
  ]

  return (
    <section className="py-28 px-6 border-t border-border">
      <div className="max-w-6xl mx-auto grid md:grid-cols-2 gap-16 items-center">
        <div data-reveal className="border border-border rounded-sm bg-card p-6 order-2 md:order-1">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">Radar Replay</p>
          <div className="relative aspect-square max-w-xs mx-auto">
            <svg viewBox="0 0 240 240" className="w-full h-full" aria-label="Radar map preview" role="img">
              {[40, 80, 120, 160, 200].map((v) => (
                <circle key={v} cx="120" cy="120" r={v / 2} fill="none" stroke="oklch(0.26 0.006 240)" strokeWidth="1" />
              ))}
              <line x1="20" y1="120" x2="220" y2="120" stroke="oklch(0.26 0.006 240)" strokeWidth="1" />
              <line x1="120" y1="20" x2="120" y2="220" stroke="oklch(0.26 0.006 240)" strokeWidth="1" />
              {[[80, 90], [110, 60], [145, 75], [170, 110], [100, 140]].map(([x, y], i) => (
                <circle key={`t-${i}`} cx={x} cy={y} r="5" fill={`${TEAL}`} fillOpacity="0.85" />
              ))}
              {[[60, 160], [130, 170], [175, 150], [155, 60], [90, 40]].map(([x, y], i) => (
                <circle key={`ct-${i}`} cx={x} cy={y} r="5" fill="oklch(0.94 0.005 60)" fillOpacity="0.5" />
              ))}
              <polyline
                points="80,90 110,60 145,75 170,110"
                fill="none"
                stroke={TEAL}
                strokeWidth="1.5"
                strokeOpacity="0.45"
                strokeDasharray="4 2"
              />
              <path
                d="M 100,140 Q 130,80 160,60"
                fill="none"
                stroke="oklch(0.83 0.13 70)"
                strokeWidth="1.2"
                strokeOpacity="0.55"
                strokeDasharray="3 3"
              />
            </svg>
            <div
              className="absolute bottom-2 left-2 text-[10px] font-mono px-2 py-0.5 rounded-sm"
              style={{ background: TEAL_DIM, color: TEAL }}
            >
              Round 18 — T side
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {["Pause", "1×", "2×", "Trails", "Nades"].map((ctrl) => (
              <button
                key={ctrl}
                className="px-2 py-1 text-[10px] font-mono border border-border rounded-sm text-muted-foreground hover:text-foreground hover:border-muted-foreground transition-colors duration-150"
              >
                {ctrl}
              </button>
            ))}
          </div>
        </div>

        <div data-reveal className="order-1 md:order-2" style={{ transitionDelay: "100ms" }}>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">Radar Replay</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance leading-tight mb-6">
            Replay rounds like a tactical coach
          </h2>
          <p className="text-muted-foreground leading-relaxed text-pretty mb-8">
            Watch players move through the round, inspect grenade trajectories, pause key fights and understand spacing
            before the scoreboard tells the final story.
          </p>
          <ul className="space-y-3 mb-8">
            {features.map((f) => (
              <li key={f} className="flex items-center gap-3 text-sm text-muted-foreground">
                <span className="w-4 h-px shrink-0" style={{ background: TEAL }} aria-hidden />
                {f}
              </li>
            ))}
          </ul>
          <Link
            href={uploadIntent}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium border border-border text-foreground rounded-sm hover:border-muted-foreground transition-all duration-200"
          >
            Watch radar replay
          </Link>
        </div>
      </div>
    </section>
  )
}


function AISection() {
  return (
    <section className="py-28 px-6 border-t border-border">
      <div className="max-w-6xl mx-auto">
        <div className="mb-16 max-w-2xl" data-reveal>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">AI Analysis</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance leading-tight">
            AI notes that stay grounded in match facts
          </h2>
          <p className="mt-5 text-muted-foreground leading-relaxed text-pretty">
            Syntra does not guess. It uses parsed facts from the demo: team stats, openings, trades, utility, zones,
            key rounds and player metrics. The result is a review you can actually use after the match.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-5">
          <div
            data-reveal
            className="border border-border rounded-sm bg-card p-6"
          >
            <div className="flex items-center justify-between mb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-widest">Match analysis</p>
              <span
                className="inline-flex items-center gap-1.5 text-[10px] font-mono px-2 py-0.5 rounded-full"
                style={{ background: TEAL_DIM, color: TEAL }}
              >
                <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: TEAL }} aria-hidden />
                Generated
              </span>
            </div>
            <p className="text-foreground text-sm leading-relaxed text-pretty">
              Team A lost too many opening duels and failed to trade several deaths around mid.
              The key round was Round 18, where the team got the first kill but lost map control
              before the site hit.
            </p>
            <div className="mt-5 pt-5 border-t border-border">
              <p className="text-xs text-muted-foreground mb-2 uppercase tracking-widest">Key indicators</p>
              <div className="flex flex-wrap gap-2">
                {["Opening duels: −4", "Untraded: 6", "Mid control: 38%"].map((tag) => (
                  <span key={tag} className="text-xs font-mono px-2 py-0.5 border border-border text-muted-foreground rounded-sm">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div
            data-reveal
            className="border border-border rounded-sm bg-card p-6"
            style={{ transitionDelay: "100ms" }}
          >
            <div className="flex items-center justify-between mb-4">
              <p className="text-xs text-muted-foreground uppercase tracking-widest">Player analysis</p>
              <span
                className="inline-flex items-center gap-1.5 text-[10px] font-mono px-2 py-0.5 rounded-full"
                style={{ background: TEAL_DIM, color: TEAL }}
              >
                <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: TEAL }} aria-hidden />
                Generated
              </span>
            </div>
            <p className="text-foreground text-sm leading-relaxed text-pretty">
              This player had solid ADR but low KAST, which suggests impact without enough round
              conversion. Review untraded deaths and positions in the most-played zone.
            </p>
            <div className="mt-5 pt-5 border-t border-border">
              <p className="text-xs text-muted-foreground mb-2 uppercase tracking-widest">Player flags</p>
              <div className="flex flex-wrap gap-2">
                {["ADR: 88", "KAST: 61%", "Untraded: 4"].map((tag) => (
                  <span key={tag} className="text-xs font-mono px-2 py-0.5 border border-border text-muted-foreground rounded-sm">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-10" data-reveal style={{ transitionDelay: "200ms" }}>
          <Link
            href={uploadIntent}
            className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium bg-foreground text-background rounded-sm hover:bg-accent hover:text-accent-foreground transition-all duration-200"
          >
            Generate my analysis
          </Link>
        </div>
      </div>
    </section>
  )
}


function Faceit() {
  return (
    <section className="py-28 px-6 border-t border-border">
      <div className="max-w-6xl mx-auto grid md:grid-cols-2 gap-16 items-center">
        <div data-reveal>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">FACEIT Sync</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance leading-tight mb-6">
            Bring your FACEIT history into one review space
          </h2>
          <p className="text-muted-foreground leading-relaxed text-pretty mb-8">
            Connect your FACEIT nickname and import recent matches automatically. No manual file hunting,
            no scattered notes, no separate workflow for each demo.
          </p>

          <div className="flex flex-wrap items-center gap-2 mb-8">
            {["FACEIT nickname", "Match history", ".dem import", "Parsed report"].map((step, i, arr) => (
              <div key={step} className="flex items-center gap-2">
                <span
                  className="px-3 py-1.5 text-xs font-mono border border-border rounded-sm text-muted-foreground"
                  style={{ background: "oklch(0.19 0.006 240)" }}
                >
                  {step}
                </span>
                {i < arr.length - 1 && (
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
                    <path d="M1 6h10M6 1l5 5-5 5" stroke="oklch(0.58 0.008 240)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </div>
            ))}
          </div>

          <Link href={faceitIntent} className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium border border-border text-foreground rounded-sm hover:border-muted-foreground transition-all duration-200">
            Connect FACEIT
          </Link>
        </div>

        <div
          data-reveal
          className="border border-border rounded-sm bg-card"
          style={{ transitionDelay: "100ms" }}
        >
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">Recent matches</span>
            <span
              className="text-xs px-2 py-0.5 rounded-full font-mono"
              style={{ background: TEAL_DIM, color: TEAL }}
            >
              Synced
            </span>
          </div>
          <div className="divide-y divide-border">
            {[
              { map: "Mirage", result: "W", score: "13–8", date: "2h ago" },
              { map: "Inferno", result: "L", score: "10–13", date: "Yesterday" },
              { map: "Nuke", result: "W", score: "13–11", date: "2d ago" },
              { map: "Ancient", result: "W", score: "13–7", date: "3d ago" },
            ].map((m) => (
              <div key={m.map + m.date} className="flex items-center justify-between px-5 py-3.5 group hover:bg-surface transition-colors duration-150">
                <span className="text-sm text-foreground font-mono">{m.map}</span>
                <span className="text-sm font-mono text-muted-foreground">{m.score}</span>
                <span
                  className="text-xs font-mono px-2 py-0.5 rounded-sm"
                  style={{
                    background: m.result === "W" ? TEAL_DIM : "oklch(0.55 0.22 25 / 0.12)",
                    color: m.result === "W" ? TEAL : "oklch(0.65 0.18 25)",
                  }}
                >
                  {m.result}
                </span>
                <span className="text-xs text-muted-foreground">{m.date}</span>
                <svg
                  width="12" height="12" viewBox="0 0 12 12" fill="none"
                  className="text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity duration-150"
                  aria-hidden
                >
                  <path d="M1 6h10M6 1l5 5-5 5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}


function Pricing() {
  const plans = [
    {
      name: "Free",
      price: "$0",
      period: "forever",
      tagline: "For trying the workflow.",
      features: [
        "Manual demo upload",
        "Basic player stats",
        "Demo history",
      ],
      cta: "Start free",
      href: "/register",
      highlight: false,
    },
    {
      name: "Starter",
      price: "$5",
      period: "/ month",
      tagline: "For players who review regularly.",
      features: [
        "More demo uploads",
        "Radar replay",
        "FACEIT imports",
        "Dashboard tools",
      ],
      cta: "Upgrade to Starter",
      href: "/register",
      highlight: true,
    },
    {
      name: "Pro",
      price: "$20",
      period: "/ month",
      tagline: "For serious players, teams and coaches.",
      features: [
        "AI match analysis",
        "AI player analysis",
        "Custom zones",
        "Advanced review workflow",
      ],
      cta: "Upgrade to Pro",
      href: "/register",
      highlight: false,
    },
  ]

  return (
    <section id="pricing" className="py-28 px-6 border-t border-border">
      <div className="max-w-6xl mx-auto">
        <div className="mb-16 text-center" data-reveal>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">Pricing</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance">
            Choose how deep you want to review
          </h2>
        </div>

        <div className="grid md:grid-cols-3 gap-4">
          {plans.map((plan, i) => (
            <div
              key={plan.name}
              data-reveal
              className="relative flex flex-col p-7 border rounded-sm transition-all duration-200"
              style={{
                background: plan.highlight ? "oklch(0.18 0.006 240)" : "transparent",
                borderColor: plan.highlight ? `${TEAL_MID}` : "oklch(0.26 0.006 240)",
                transitionDelay: `${i * 80}ms`,
              }}
            >
              {plan.highlight && (
                <span
                  className="absolute -top-px left-6 right-6 h-px"
                  style={{ background: `oklch(0.72 0.17 195 / 0.7)` }}
                  aria-hidden
                />
              )}

              <div className="mb-6">
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-3xl font-semibold text-foreground tabular-nums">{plan.price}</span>
                  <span className="text-sm text-muted-foreground">{plan.period}</span>
                </div>
                <p className="text-sm font-medium text-foreground mb-0.5">{plan.name}</p>
                <p className="text-xs text-muted-foreground">{plan.tagline}</p>
              </div>

              <ul className="space-y-3 mb-8 flex-1">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-center gap-3 text-sm text-muted-foreground">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
                      <path d="M2 6l3 3 5-5" stroke={TEAL} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {f}
                  </li>
                ))}
              </ul>

              <Link
                href={plan.href}
                className="text-center px-4 py-2.5 text-sm font-medium rounded-sm border transition-all duration-200"
                style={
                  plan.highlight
                    ? { background: TEAL, color: "oklch(0.12 0.005 240)", borderColor: "transparent" }
                    : { background: "transparent", color: "oklch(0.94 0.005 60)", borderColor: "oklch(0.26 0.006 240)" }
                }
              >
                {plan.cta}
              </Link>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}


function FAQ() {
  const [open, setOpen] = useState(null)

  const faqs = [
    {
      q: "What file formats does Syntra support?",
      a: "Syntra accepts .dem files from CS2 matchmaking and FACEIT. You can upload them manually or connect your FACEIT account for automatic imports.",
    },
    {
      q: "How does the AI analysis work?",
      a: "The AI uses parsed match data — openings, trades, zones, utility and round outcomes — to produce a structured review. It does not hallucinate: every note is based on facts extracted from the demo.",
    },
    {
      q: "Can I use Syntra for team reviews?",
      a: "Yes. The Pro plan is designed for teams and coaches. You get access to shared dashboards, custom zones and the full AI review workflow.",
    },
    {
      q: "Is my demo data private?",
      a: "Demos are stored securely and are only accessible to your account. We do not share, sell or use your demo data for any other purpose.",
    },
  ]

  return (
    <section id="faq" className="py-28 px-6 border-t border-border">
      <div className="max-w-3xl mx-auto">
        <div className="mb-16" data-reveal>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-4">FAQ</p>
          <h2 className="text-3xl md:text-4xl font-semibold text-foreground tracking-tight text-balance">
            Common questions
          </h2>
        </div>

        <div className="space-y-3">
          {faqs.map((faq, i) => (
            <div
              key={faq.q}
              data-reveal
              className="border border-border rounded-sm overflow-hidden"
              style={{ transitionDelay: `${i * 60}ms` }}
            >
              <button
                className="w-full flex items-center justify-between px-5 py-4 text-left gap-4 hover:bg-card transition-colors duration-150"
                onClick={() => setOpen(open === i ? null : i)}
                aria-expanded={open === i}
              >
                <span className="text-sm font-medium text-foreground">{faq.q}</span>
                <span
                  className="shrink-0 w-4 h-4 flex items-center justify-center transition-transform duration-200"
                  style={{ transform: open === i ? "rotate(45deg)" : "rotate(0deg)", color: TEAL }}
                  aria-hidden
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                    <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </span>
              </button>
              {open === i && (
                <div className="px-5 pb-5 text-sm text-muted-foreground leading-relaxed border-t border-border pt-4 animate-in slide-in-from-top-1 duration-200">
                  {faq.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}


function FinalCTA() {
  return (
    <section className="py-36 px-6 border-t border-border relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-[0.03]"
        aria-hidden
      >
        <span className="text-[28vw] font-semibold tracking-tight text-foreground select-none whitespace-nowrap">
          SYNTRA
        </span>
      </div>
      <div
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[300px] rounded-full opacity-[0.06] blur-3xl"
        style={{ background: TEAL }}
        aria-hidden
      />
      <div className="relative max-w-2xl mx-auto text-center" data-reveal>
        <h2 className="text-3xl md:text-5xl font-semibold text-foreground tracking-tight text-balance leading-tight mb-4">
          Your next improvement is probably already inside your last demo
        </h2>
        <p className="text-muted-foreground text-lg mb-10 text-pretty">
          Upload one match and see the rounds, zones and decisions that actually changed the result.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            href={uploadIntent}
            className="px-7 py-3.5 text-sm font-medium bg-foreground text-background rounded-sm hover:bg-accent hover:text-accent-foreground transition-all duration-200 flex items-center gap-2 w-full sm:w-auto justify-center"
          >
            Analyze a demo now
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
              <path d="M1 7h12M7 1l6 6-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
          <Link href={faceitIntent} className="px-7 py-3.5 text-sm font-medium border border-border text-foreground rounded-sm hover:border-muted-foreground transition-all duration-200 w-full sm:w-auto">
            Sync FACEIT instead
          </Link>
        </div>
      </div>
    </section>
  )
}


function Footer() {
  return (
    <footer className="border-t border-border px-6 py-12">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-8 mb-8">
          <div>
            <p className="text-sm font-semibold text-foreground tracking-tight mb-1">
              SYN<span style={{ color: TEAL }}>TRA</span>
            </p>
            <p className="text-xs text-muted-foreground max-w-xs leading-relaxed">
              Syntra helps CS2 players and teams review demos with structured stats, radar replay and tactical analysis.
            </p>
          </div>
          <nav className="flex flex-wrap items-center gap-5" aria-label="Footer navigation">
            {["Product", "Pricing", "Privacy", "Terms", "Contact"].map((l) => (
              <a
                key={l}
                href="#"
                className="text-xs text-muted-foreground hover:text-foreground transition-colors duration-150"
              >
                {l}
              </a>
            ))}
          </nav>
        </div>
        <p className="text-xs text-muted-foreground border-t border-border pt-6">
          &copy; {new Date().getFullYear()} Syntra. All rights reserved.
        </p>
      </div>
    </footer>
  )
}


export default function Page() {
  useReveal()

  return (
    <main>
      <Nav />
      <Hero />
      <Problem />
      <Dashboard />
      <HowItWorks />
      <Analytics />
      <RadarReplay />
      <AISection />
      <Faceit />
      <Pricing />
      <FAQ />
      <FinalCTA />
      <Footer />

      <style>{`
        [data-reveal] {
          opacity: 0;
          transform: translateY(22px);
          transition:
            opacity 0.6s cubic-bezier(0.22, 1, 0.36, 1),
            transform 0.6s cubic-bezier(0.22, 1, 0.36, 1);
        }
        [data-reveal].is-visible {
          opacity: 1;
          transform: translateY(0);
        }
      `}</style>
    </main>
  )
}

