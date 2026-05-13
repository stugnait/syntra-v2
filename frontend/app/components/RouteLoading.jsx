export default function RouteLoading() {
  return (
    <main
      className="min-h-screen overflow-hidden text-white"
      aria-busy="true"
      style={{
        background:
          'radial-gradient(circle at 20% 20%, rgba(0, 189, 189, 0.16), transparent 28%), radial-gradient(circle at 80% 0%, rgba(139, 92, 246, 0.12), transparent 22%), linear-gradient(180deg, #050607 0%, #090b0f 100%)',
      }}
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.22]"
        aria-hidden="true"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.05) 1px, transparent 1px)',
          backgroundSize: '52px 52px',
        }}
      />

      <div className="relative flex min-h-screen items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-5xl overflow-hidden rounded-[28px] border border-white/10 bg-white/5 p-5 shadow-2xl shadow-black/40 backdrop-blur-xl sm:p-6 lg:p-8">
          <div className="flex flex-col gap-5 border-b border-white/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[11px] font-black tracking-[0.22em] text-cyan-300 uppercase">Syntra</p>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Loading workspace
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-white/60">
                Pulling the next page into place. This is just a temporary shell, so you can swap it later.
              </p>
            </div>

            <div className="inline-flex items-center gap-3 self-start rounded-full border border-cyan-300/25 bg-cyan-300/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-200">
              <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-300" />
              Please wait
            </div>
          </div>

          <div className="mt-6 grid gap-5 lg:grid-cols-[1.35fr_0.85fr]">
            <section className="rounded-2xl border border-white/10 bg-black/20 p-4 sm:p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="space-y-2">
                  <div className="h-3 w-20 rounded-full bg-white/10" />
                  <div className="h-7 w-60 max-w-full rounded-full bg-white/10" />
                </div>
                <div className="h-9 w-24 rounded-full border border-white/10 bg-white/5" />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="h-3 w-24 rounded-full bg-white/10" />
                  <div className="mt-4 h-10 w-28 rounded-full bg-cyan-300/15" />
                  <div className="mt-4 h-2 w-full rounded-full bg-white/10" />
                  <div className="mt-2 h-2 w-3/4 rounded-full bg-white/10" />
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="h-3 w-28 rounded-full bg-white/10" />
                  <div className="mt-4 h-10 w-36 rounded-full bg-violet-400/15" />
                  <div className="mt-4 h-2 w-full rounded-full bg-white/10" />
                  <div className="mt-2 h-2 w-2/3 rounded-full bg-white/10" />
                </div>
              </div>

              <div className="mt-5 grid gap-3">
                <div className="h-28 rounded-2xl border border-white/10 bg-[linear-gradient(90deg,rgba(255,255,255,0.04),rgba(255,255,255,0.08),rgba(255,255,255,0.04))] bg-[length:200%_100%] animate-[pulse_1.8s_ease-in-out_infinite]" />
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="h-16 rounded-xl border border-white/10 bg-white/[0.03]" />
                  <div className="h-16 rounded-xl border border-white/10 bg-white/[0.03]" />
                  <div className="h-16 rounded-xl border border-white/10 bg-white/[0.03]" />
                </div>
              </div>
            </section>

            <aside className="grid gap-5">
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
                <div className="h-3 w-24 rounded-full bg-white/10" />
                <div className="mt-4 space-y-3">
                  <div className="h-11 rounded-xl bg-white/10" />
                  <div className="h-11 rounded-xl bg-white/10" />
                  <div className="h-11 rounded-xl bg-white/10" />
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
                <div className="flex items-center justify-between">
                  <div className="h-3 w-20 rounded-full bg-white/10" />
                  <div className="h-6 w-16 rounded-full bg-cyan-300/15" />
                </div>
                <div className="mt-4 space-y-3">
                  <div className="h-2 w-full rounded-full bg-white/10" />
                  <div className="h-2 w-4/5 rounded-full bg-white/10" />
                  <div className="h-2 w-2/3 rounded-full bg-white/10" />
                </div>
              </div>
            </aside>
          </div>
        </div>
      </div>
    </main>
  );
}
