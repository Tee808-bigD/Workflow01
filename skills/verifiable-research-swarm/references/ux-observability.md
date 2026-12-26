# UX and Observability

## Answer-First Layout

Order on screen:

1. Verdict and one-line bottom line
2. Key findings / evidence grouped by provenance cluster
3. Verification badges and metrics
4. Process drawer/tab: pipeline, DAG, trace, raw events

The DAG and chain-of-thought stay inspectable but do not push the answer off screen.
Tabs/components: `FindingsPanel`, `ClaimCheckPanel`, `TracePanel`, `ProcessPanel`,
`AgentDAGView`, `MetricsPanel`.

## Visual System

- Dark arctic theme; preserve it for all UI changes.
- Glassy cards, cyan/teal accents, amber warnings, red for echo/critical warnings.
- Motion background: `SnowyMountainBackground` uses canvas 2D.
- Keep typography readable on mobile; long URLs use `word-break: break-all` or
  `overflow-wrap: anywhere`.

## Motion and Battery-Saver Fallback

The background must not freeze or drain:

- `safeRoundRect(ctx, x, y, w, h, r)` checks `ctx.roundRect` before using it and
  falls back to manual arcs/lines for older browsers/canvas contexts.
- Respect `prefers-reduced-motion: reduce` from `matchMedia`.
- Store manual choice under `swarm_motion`; support `Motion: Auto` / On / Off.
- Listen to `visibilitychange`; pause the animation loop when the tab is hidden and
  restart cleanly when visible.
- Remove listeners on unmount.
- On battery saver / low-end devices, reduce particle count and skip heavy trails.

## Observability

Events in `TracePanel` should show:

- Search provider calls: `provider=<name> status=<code> results=N images=M`,
  including error text when blocked
- Provider timeouts and cache hits
- Planner angles and subtask assignment
- Researcher timing, token usage, source/image counts
- Verification badges, diversity, lineage metrics
- Single-Source Echo warning and editor guidance in trace
- Document/Office export generation events

`MetricsPanel` shows total latency, total tokens, per-agent latency, trust score,
source diversity, and lineage metrics. Never display secret env values.

## Accessibility and Responsiveness Checklist

- Buttons have clear labels and visible focus states.
- Warning text is not color-only; include words ("Single-Source Echo").
- Tables/cards wrap without horizontal scroll on a 360 px screen.
- Print CSS for claim report: hide navigation/buttons, keep warning, verdict,
  evidence cluster, and missing-source hints on one page when possible.
- Verify `HIGH-QUALITY DOC` toggle tooltip explains that it uses more research
  detail and longer documents.

## QA Notes

The reference app has not been visually reviewed in this pass for every screen size
or browser. When changing UI, check:

1. Desktop and mobile answer-first order.
2. Process/DAG drawer opens and closes.
3. Motion auto fallback with reduced motion enabled.
4. Claim Check print preview is one page.
5. Export buttons work in a real browser (downloads are browser APIs).
