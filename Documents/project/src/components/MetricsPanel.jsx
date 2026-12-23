import React, { useEffect, useRef, useState } from 'react';

const AUTO_HIDE_MS = 20000;

export default function MetricsPanel({ metrics }) {
  const [open, setOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const closeTimer = useRef(null);
  const countdownTimer = useRef(null);

  const openFor20s = () => {
    clearTimeout(closeTimer.current);
    clearInterval(countdownTimer.current);
    setOpen(true);
    setSecondsLeft(Math.ceil(AUTO_HIDE_MS / 1000));
    closeTimer.current = setTimeout(() => {
      setOpen(false);
      setSecondsLeft(0);
    }, AUTO_HIDE_MS);
    countdownTimer.current = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
  };

  const closeNow = () => {
    clearTimeout(closeTimer.current);
    clearInterval(countdownTimer.current);
    setOpen(false);
    setSecondsLeft(0);
  };

  // Pop up automatically when new metrics arrive.
  useEffect(() => {
    if (metrics) openFor20s();
  }, [metrics]);

  // Clear timers on unmount.
  useEffect(() => {
    return () => {
      clearTimeout(closeTimer.current);
      clearInterval(countdownTimer.current);
    };
  }, []);

  if (!metrics) return null;

  const totalLatency = metrics.totalLatencyMs || metrics.total_latency_ms || 0;
  const totalTokens = metrics.totalTokens || metrics.total_tokens || 0;
  const estimatedCost = metrics.estimatedCostUsd || metrics.estimated_cost_usd || 0;
  const perAgent = metrics.perAgentLatencyMs || {};

  const plannerLatency = perAgent.planner || metrics.planner_latency_ms || 0;
  const researcherLatencies = metrics.researcher_latencies_ms || [];
  const synthLatency = perAgent.synthesizer || metrics.synth_latency_ms || 0;

  const avgResearcherLatency =
    researcherLatencies.length > 0
      ? researcherLatencies.reduce((a, b) => a + b, 0) / researcherLatencies.length
      : 0;

  const maxResearcherLatency =
    researcherLatencies.length > 0
      ? Math.max(...researcherLatencies)
      : 0;

  // Build researcher latency from perAgent if available
  const researcherLatencyValues = Object.entries(perAgent)
    .filter(([k]) => k.startsWith('researcher'))
    .map(([, v]) => v);
  const researcherAvg = researcherLatencyValues.length > 0
    ? researcherLatencyValues.reduce((a, b) => a + b, 0) / researcherLatencyValues.length
    : avgResearcherLatency;
  const researcherMax = researcherLatencyValues.length > 0
    ? Math.max(...researcherLatencyValues)
    : maxResearcherLatency;

  return (
    <>
      {open && (
        <div
          style={{
            position: 'fixed',
            bottom: 72,
            right: 24,
            width: 380,
            maxWidth: 'calc(100vw - 48px)',
            background: '#0a0a15',
            border: '1px solid #1e1e30',
            borderRadius: 12,
            padding: '20px',
            fontFamily: "'Space Mono', monospace",
            zIndex: 1000,
            boxShadow: '0 8px 32px rgba(0, 0, 0, 0.6)',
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 9, color: '#555' }}>
                {secondsLeft > 0 ? `closes in ${secondsLeft}s` : ''}
              </span>
              <button
                onClick={closeNow}
                aria-label="Close metrics"
                style={{
                  background: 'transparent',
                  border: '1px solid #1e1e30',
                  borderRadius: 6,
                  color: '#888',
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 10,
                  cursor: 'pointer',
                  padding: '2px 7px',
                }}
              >
                ✕
              </button>
            </div>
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
                  Researcher: avg {researcherAvg.toFixed(0)} ms (max {researcherMax} ms)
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
                ${Number(estimatedCost).toFixed(4)}
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Pop-up button */}
      <button
        onClick={() => (open ? closeNow() : openFor20s())}
        aria-expanded={open}
        style={{
          position: 'fixed',
          bottom: 24,
          right: 24,
          background: '#0a0a15',
          border: '1px solid #00d4ff44',
          borderRadius: 999,
          padding: '10px 16px',
          fontFamily: "'Space Mono', monospace",
          fontSize: 10,
          fontWeight: 700,
          letterSpacing: '0.06em',
          color: '#00d4ff',
          cursor: 'pointer',
          zIndex: 1001,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          boxShadow: '0 4px 20px rgba(0, 0, 0, 0.5)',
        }}
      >
        <span>{open ? '✕' : '▣'}</span>
        <span>METRICS</span>
      </button>
    </>
  );
}
