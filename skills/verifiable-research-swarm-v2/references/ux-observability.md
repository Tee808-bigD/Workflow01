# UX & Observability

## Hierarchy (Answer-First)
1. Compact Query Bar: mode toggle (`Deep Research` | `Claim Check`), suggestion chips, input, `LAUNCH SWARM` / `CANCEL RUN`.
2. Primary Panel: `Research Findings` — direct answer, verdict + Trust/Diversity summary, claim cards with visible inline `downgradeReasons` chips, recommendations, export toolbar.
3. Secondary Panel: `Inspect Process` (collapsed by default after run) — React Flow DAG (`Planner -> Researcher 1/2/3 -> Synthesizer`), Agent Trace, Planner Reasoning.
4. During run: compact live pipeline strip + latest trace event; toggle to expand full DAG/trace.

## React Flow & Visuals
- `colorMode="dark"`, `fitView`, `proOptions={{ hideAttribution: true }}`, dark translucent `<Controls>`, tiny dark `<MiniMap>` or hidden on mobile.
- Node states: `IDLE` muted grey, `RUNNING` pulsing cyan glow/spinner, `DONE` emerald border, `ERROR` red border.
- Never overlay Trace panel on top of DAG; use CSS grid (`minmax(0,1fr) 360px`).

## Snowy Mountain Canvas Safety
- Use Canvas 2D with `safeRoundRect` fallback (no crash on older browsers missing `ctx.roundRect`).
- Wrap `render()` in try/catch so errors don't kill `requestAnimationFrame`.
- Pause on `document.hidden`; restart on `visibilitychange`.
- Respect `prefers-reduced-motion`, plus manual `Motion: Auto / On` toggle in `localStorage` for battery-saver laptops.
