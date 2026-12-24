// Parts of Predctr's converter/index.js, copied word for word by scripts/publish-privacy.mjs (commit 66eb8d3).
// The rest of this file (how the work is shared out) isn't published.

// ─── converter-start ───
// The converter runs with no internet access, and is handed only the slides
  async ready() {
    const c = this.ctx.container, until = Date.now() + START_MS;
    for (;;) {
      if (!c.running) { c.start({ enableInternet: false }); await c.setInactivityTimeout(IDLE_MS); }
      try { if ((await c.getTcpPort(PORT).fetch("http://converter/ok", { signal: AbortSignal.timeout(3e3) })).ok) return; } catch (e) { /* still starting */ }
      if (Date.now() > until) throw new Error("the converter didn't start in time");
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  async fetch(req) {
    const deck = await req.arrayBuffer();
    await (this.starting ||= this.ready().finally(() => { this.starting = null; }));
    return this.ctx.container.getTcpPort(PORT).fetch("http://converter/convert", { method: "POST", body: deck, signal: AbortSignal.timeout(CONVERT_MS) });
  }
