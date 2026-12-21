import React, { useRef, useEffect, useState } from 'react';

const AGENT_COLORS = {
  planner: '#00d4ff',
  researcher: '#ff6b35',
  synthesizer: '#a855f7',
  system: '#888',
};

function getStatusIcon(status, eventType) {
  if (eventType === 'retry') return '↻';
  if (status === 'running') return '▶';
  if (status === 'done') return '✓';
  if (status === 'error') return '✗';
  return '·';
}

export default function TracePanel({ events, isOpen }) {
  const [lines, setLines] = useState([]);
  const [thinkingSections, setThinkingSections] = useState([]);
  const containerRef = useRef(null);

  useEffect(() => {
    // Build trace lines from events and extract thinking blocks
    const newLines = [];
    let currentThinking = null;

    events.forEach((event, i) => {
      const eventType = event._type || 'message';
      const agent = event.agent;
      const text = event.text || event.message || event.token;

      if (!agent || !text) return;

      // Handle thinking events - collect as a block
      if (eventType === 'thinking') {
        if (!currentThinking) {
          currentThinking = {
            id: `thinking-${i}`,
            agent,
            text: text,
            startIdx: i,
          };
        } else {
          currentThinking.text += ' ' + text;
        }
        return;
      }

      // If we had a thinking block, add it to thinking sections first
      if (currentThinking && eventType !== 'thinking') {
        setThinkingSections((prev) => [...prev, currentThinking]);
        currentThinking = null;
      }

      const color = AGENT_COLORS[agent.toLowerCase()] || '#888';
      const icon = getStatusIcon(event.status, eventType);

      const lineIcon = eventType === 'retry' ? '↻' : icon;
      const lineColor = eventType === 'retry' ? '#f59e0b' : color;
      newLines.push({
        key: `${agent}-${eventType}-${i}`,
        icon: lineIcon,
        agent,
        message: text,
        color: lineColor,
        status: event.status,
        eventType,
      });
    });

    // Flush any remaining thinking block
    if (currentThinking) {
      setThinkingSections((prev) => [...prev, currentThinking]);
    }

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
        width: isOpen ? '100%' : 0,
        maxWidth: 360,
        minHeight: 240,
        background: '#0a0a15',
        border: '1px solid #1e1e30',
        borderRadius: 12,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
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
            {lines.length} live events
          </span>
        </div>
      </div>

      {/* Scrollable trace content */}
      <div
        ref={containerRef}
        aria-live="polite"
        aria-label="Agent trace output"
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

        {/* Collapsible thinking blocks */}
        {thinkingSections.length > 0 && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #1e1e30' }}>
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 11,
                color: '#00d4ff',
                letterSpacing: '0.08em',
                marginBottom: 12,
                cursor: 'pointer',
              }}
              onClick={() => {}}
            >
              🧠 Planner Chain-of-Thought (+{thinkingSections.length} segments)
            </div>
            {thinkingSections.map((section, i) => (
              <div
                key={section.id}
                style={{
                  marginTop: 8,
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 10,
                  color: '#888',
                  lineHeight: 1.7,
                  whiteSpace: 'pre-wrap',
                }}
              >
                <strong>Planner (step {i + 1}):</strong> {section.text}
              </div>
            ))}
          </div>
        )}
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