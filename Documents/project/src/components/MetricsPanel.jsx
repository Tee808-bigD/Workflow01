import React from 'react';

const STATUS_COLORS = {
  planner: '#00d4ff',
  researcher: '#ff6b35',
  synthesizer: '#a855f7',
  system: '#888',
};

export default function MetricsPanel({ metrics }) {
  if (!metrics) return null;

  const plannerLatency = metrics.planner_latency_ms || 0;
  const researcherLatencies = metrics.researcher_latencies_ms || [];
  const synthLatency = metrics.synth_latency_ms || 0;
  const totalLatency = metrics.total_latency_ms || 0;
  const p95Latency = metrics.p95_latency_ms || 0;
  const totalTokens = metrics.total_tokens || 0;
  const plannerTokens = metrics.planner_tokens || 0;
  const researcherTokens = metrics.researcher_tokens || 0;
  const synthTokens = metrics.synth_tokens || 0;
  const estimatedCost = metrics.estimated_cost_usd || 0;

  const avgResearcherLatency =
    researcherLatencies.length > 0
      ? researcherLatencies.reduce((a, b) => a + b, 0) / researcherLatencies.length
      : 0;

  const maxResearcherLatency =
    researcherLatencies.length > 0
      ? Math.max(...researcherLatencies)
      : 0;

  return (
    <div
      style={{
        width: '400px',
        background: '#0a0a15',
        border: '1px solid #1e1e30',
        borderRadius: 12,
        padding: '20px',
        fontFamily: "'Space Mono', monospace",
        marginTop: 24,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <span
          style={{
            fontWeight: 700,
            color: '#00d4ff',
            fontSize: 12,
            letterSpacing: '0.04em',
          }}
        >
          METRICS
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>

        {/* Total Latency */}
        <div>
          <span style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#555' }}>
            TOTAL LATENCY
          </span>
          <span
            style={{
              fontWeight: 700,
              fontSize: 24,
              color: '#fff',
              marginTop: 4,
              display: 'block',
            }}
          >
            {totalLatency} ms
          </span>
          <span
            style={{
              fontSize: 9,
              color: '#666',
              marginTop: 4,
              display: 'block',
            }}
          >
            P95: {p95Latency} ms
          </span>
        </div>

        {/* Per-Agent Latency */}
        <div>
          <span style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#555' }}>
            AGENT LATENCY
          </span>
          <div style={{ marginTop: 8 }}>
            <span
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                marginBottom: 4,
                fontSize: 10,
              }}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: '#00d4ff',
                  flexShrink: 0,
                }}
              />
              Planner: {plannerLatency} ms
            </span>
            <span
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                marginBottom: 4,
                fontSize: 10,
              }}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: '#ff6b35',
                  flexShrink: 0,
                }}
              />
              Researcher: avg {avgResearcherLatency.toFixed(0)} ms (max {maxResearcherLatency} ms)
            </span>
            <span
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                marginBottom: 4,
                fontSize: 10,
              }}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: '#a855f7',
                  flexShrink: 0,
                }}
              />
              Synthesizer: {synthLatency} ms
            </span>
          </div>
        </div>

        {/* Token Usage */}
        <div>
          <span style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#555' }}>
            TOKENS
          </span>
          <div style={{ marginTop: 8 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 10 }}>
              <span>Planner:</span>
              <span>{plannerTokens}</span>
            </span>
            <span style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 10 }}>
              <span>Researcher:</span>
              <span>{researcherTokens}</span>
            </span>
            <span style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 10 }}>
              <span>Synthesizer:</span>
              <span>{synthTokens}</span>
            </span>
            <span style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 10 }}>
              <span>Total:</span>
              <span>{totalTokens}</span>
            </span>
          </div>
        </div>

        {/* Cost Estimate */}
        <div>
          <span style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#555' }}>
            ESTIMATED COST
          </span>
          <div style={{ marginTop: 8, fontSize: 11, color: '#a855f7' }}>
            ${estimatedCost}
          </div>
        </div>

      </div>
    </div>
  );
}