import React, { useRef, useEffect, useState } from 'react';

const AGENT_COLORS = {
  Planner: '#00d4ff',
  Researcher: '#ff6b35',
  Synthesizer: '#a855f7',
  system: '#888',
};

function getIcon(agent, status) {
  if (status === 'running') return '▶';
  if (status === 'done') return '✓';
  if (status === 'error') return '✗';
  if (status === 'trace') return '→';
  return '·';
}

export default function TracePanel({ events, isOpen }) {
  const containerRef = useRef(null);
  const [lines, setLines] = useState([]);

  useEffect(() => {
    // Build trace lines from events
    const newLines = [];
    events.forEach((event) => {
      if (!event.agent || !event.message) return;
      const color = AGENT_COLORS[event.agent] || '#888';
      const icon = getIcon(event.agent, event.status);
      const subtask = event.subtask_id ? ` (task ${event.subtask_id})` : '';
      newLines.push({
        key: `${event.agent}-${event.status}-${event.message}-${event.subtask_id}`,
        icon,
        agent: event.agent,
        message: event.message + subtask,
        color,
        status: event.status,
      });
    });
    setLines(newLines);
  }, [events]);

  // Auto-scroll to bottom when lines change
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [lines]);

  return (
    <div
      style={{
        position: 'fixed',
        right: 24,
        top: 100,
        width: isOpen ? 380 : 0,
        height: 'calc(100vh - 200px)',
        background: '#0a0a15',
        border: '1px solid #1e1e30',
        borderRadius: 12,
        overflow: 'hidden',
        transition: 'width 0.3s ease',
        display: 'flex',
        flexDirection: 'column',
        zIndex: 1000,
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '16px 20px',
          borderBottom: '1px solid #1e1e30',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        <span style={{ fontWeight: 700, color: '#00d4ff', letterSpacing: '0.04em', fontSize: 12, fontFamily: "'Space Mono', monospace" }}>
          AGENT TRACE
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 9, color: '#555', fontFamily: "'Space Mono', monospace" }}>
            {lines.length} lines
          </span>
        </div>
      </div>

      {/* Scrollable trace content */}
      <div
        ref={containerRef}
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '12px 16px',
          fontFamily: "'Space Mono', monospace",
          fontSize: 10,
          lineHeight: 1.6,
        }}
      >
        {lines.length === 0 && (
          <div style={{ color: '#333', opacity: 0.5, textAlign: 'center', paddingTop: 40 }}>
            No agent activity yet.
          </div>
        )}

        {lines.map((line, i) => (
          <div
            key={i}
            style={{
              padding: '6px 0',
              borderBottom: '1px solid #1a1a2e',
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              animation: 'fade-up 0.3s ease',
            }}
          >
            <span
              style={{
                color: line.color,
                fontWeight: 700,
                minWidth: 14,
                fontSize: 12,
                textAlign: 'center',
              }}
            >
              {line.icon}
            </span>
            <div style={{ flex: 1 }}>
              <span
                style={{
                  color: line.color,
                  fontWeight: 700,
                  fontSize: 10,
                }}
              >
                {line.agent}
              </span>
              <span style={{ color: '#888', fontSize: 10, marginLeft: 6 }}>
                {line.message}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Footer */}
      <div
        style={{
          padding: '12px 16px',
          borderTop: '1px solid #1e1e30',
          fontSize: 9,
          color: '#555',
          fontFamily: "'Space Mono', monospace",
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          flexShrink: 0,
        }}
      >
        Live trace • Events stream in real time
      </div>
    </div>
  );
}