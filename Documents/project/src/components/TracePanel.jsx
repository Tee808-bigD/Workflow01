import React, { useMemo, useRef, useState, useEffect } from 'react';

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

function preview(text) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > 36 ? clean.slice(0, 36) + '…' : clean;
}

export default function TracePanel({ events, fullWidth = false }) {
  const [panelOpen, setPanelOpen] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState({});
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const containerRef = useRef(null);

  const { groups, thinking } = useMemo(() => {
    const groups = [];
    const thinking = [];

    events.forEach((event, i) => {
      const eventType = event._type || 'message';
      const agent = event.agent;
      const text = event.text || event.message || event.token;
      if (!agent || !text) return;

      // Collect thinking text into blocks per agent.
      if (eventType === 'thinking') {
        const last = thinking[thinking.length - 1];
        if (last && last.agent === agent) {
          last.text += ' ' + text;
        } else {
          thinking.push({ id: `thinking-${i}`, agent, text });
        }
        return;
      }

      const color = AGENT_COLORS[agent.toLowerCase()] || '#888';
      const icon = getStatusIcon(event.status, eventType);
      const line = {
        key: `${agent}-${eventType}-${i}`,
        icon,
        agent,
        message: text,
        color: eventType === 'retry' ? '#f59e0b' : color,
        status: event.status,
        eventType,
      };

      const prev = groups[groups.length - 1];
      if (prev && prev.agent === agent && prev.eventType === eventType) {
        prev.lines.push(line);
      } else {
        groups.push({
          id: `group-${i}`,
          agent,
          eventType,
          lines: [line],
        });
      }
    });

    return { groups, thinking };
  }, [events]);

  const totalLines = useMemo(
    () => groups.reduce((n, g) => n + g.lines.length, 0),
    [groups]
  );

  // Auto-scroll to bottom when new trace lines arrive.
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [totalLines]);

  const toggleGroup = (id) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const scrollTo = (where) => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({
      top: where === 'top' ? 0 : el.scrollHeight,
      behavior: 'smooth',
    });
  };

  return (
    <div
      className="trace-card"
      style={{
        width: '100%',
        maxWidth: fullWidth ? '100%' : 360,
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
          borderBottom: panelOpen ? '1px solid #1e1e30' : 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0,
        }}
      >
        <button
          onClick={() => setPanelOpen((o) => !o)}
          aria-expanded={panelOpen}
          aria-label={panelOpen ? 'Collapse agent trace' : 'Expand agent trace'}
          style={{
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: 0,
            fontFamily: "'Space Mono', monospace",
          }}
        >
          <span style={{ color: '#00d4ff', fontSize: 10, lineHeight: 1 }}>
            {panelOpen ? '▼' : '▶'}
          </span>
          <span style={{ fontWeight: 700, color: '#00d4ff', letterSpacing: '0.04em', fontSize: 12 }}>
            AGENT TRACE
          </span>
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 9, color: '#555', fontFamily: "'Space Mono', monospace" }}>
            {totalLines} live events
          </span>
        </div>
      </div>

      {panelOpen && (
        <>
          {/* Scrollable trace content */}
          <div
            ref={containerRef}
            aria-live="polite"
            aria-label="Agent trace output"
            style={{
              flex: 1,
              overflow: 'auto',
              maxHeight: 320,
              padding: '12px 16px',
              fontFamily: "'Space Mono', monospace",
              fontSize: 10,
              lineHeight: 1.6,
            }}
          >
            {totalLines === 0 && (
              <div style={{ color: '#333', opacity: 0.5, textAlign: 'center', paddingTop: 40 }}>
                No agent activity yet.
              </div>
            )}

            {groups.map((group) => {
              const isExpanded = !!expandedGroups[group.id];
              const first = group.lines[0];
              const isMulti = group.lines.length > 1;

              if (!isMulti) {
                return (
                  <div
                    key={group.id}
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
                        color: first.color,
                        fontWeight: 700,
                        minWidth: 14,
                        fontSize: 12,
                        textAlign: 'center',
                      }}
                    >
                      {first.icon}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ color: first.color, fontWeight: 700, fontSize: 10 }}>
                        {first.agent}
                      </span>
                      <span style={{ color: '#888', fontSize: 10, marginLeft: 6 }}>
                        {first.message}
                      </span>
                    </div>
                  </div>
                );
              }

              return (
                <div key={group.id} style={{ borderBottom: '1px solid #1a1a2e' }}>
                  <button
                    onClick={() => toggleGroup(group.id)}
                    aria-expanded={isExpanded}
                    style={{
                      width: '100%',
                      background: 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '6px 0',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 8,
                      textAlign: 'left',
                      fontFamily: "'Space Mono', monospace",
                      fontSize: 10,
                    }}
                  >
                    <span
                      style={{
                        color: first.color,
                        fontWeight: 700,
                        minWidth: 14,
                        fontSize: 10,
                        textAlign: 'center',
                      }}
                    >
                      {isExpanded ? '▼' : '▶'}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ color: first.color, fontWeight: 700, fontSize: 10 }}>
                        {group.agent}
                      </span>
                      <span style={{ color: '#888', fontSize: 10, marginLeft: 6 }}>
                        {isExpanded ? `${group.lines.length} events` : preview(first.message)}
                      </span>
                      {!isExpanded && (
                        <span style={{ color: '#555', fontSize: 9, marginLeft: 6 }}>
                          +{group.lines.length - 1} more
                        </span>
                      )}
                    </div>
                  </button>

                  {isExpanded && (
                    <div style={{ paddingBottom: 6 }}>
                      {group.lines.map((line) => (
                        <div
                          key={line.key}
                          style={{
                            padding: '4px 0 4px 22px',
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
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ color: line.color, fontWeight: 700, fontSize: 10 }}>
                              {line.agent}
                            </span>
                            <span
                              style={{
                                color: '#888',
                                fontSize: 10,
                                marginLeft: 6,
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                              }}
                            >
                              {line.message}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Collapsible thinking block */}
            {thinking.length > 0 && (
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #1e1e30' }}>
                <button
                  onClick={() => setThinkingOpen((o) => !o)}
                  aria-expanded={thinkingOpen}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    padding: 0,
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 11,
                    color: '#00d4ff',
                    letterSpacing: '0.08em',
                    marginBottom: thinkingOpen ? 12 : 0,
                    textAlign: 'left',
                  }}
                >
                  {thinkingOpen ? '▼' : '▶'} Planner Chain-of-Thought (+{thinking.length} segments)
                </button>
                {thinkingOpen &&
                  thinking.map((section, i) => (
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

          {/* Footer with jump buttons */}
          <div
            style={{
              padding: '10px 16px',
              borderTop: '1px solid #1e1e30',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 9,
              color: '#555',
              fontFamily: "'Space Mono', monospace",
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              flexShrink: 0,
            }}
          >
            <span>Live trace</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                onClick={() => scrollTo('top')}
                aria-label="Jump to top of trace"
                style={{
                  background: '#0a0a15',
                  color: '#00d4ff',
                  border: '1px solid #1e1e30',
                  borderRadius: 6,
                  padding: '4px 8px',
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 9,
                  fontWeight: 700,
                  cursor: 'pointer',
                  letterSpacing: '0.04em',
                }}
              >
                ↑ TOP
              </button>
              <button
                onClick={() => scrollTo('bottom')}
                aria-label="Jump to bottom of trace"
                style={{
                  background: '#0a0a15',
                  color: '#00d4ff',
                  border: '1px solid #1e1e30',
                  borderRadius: 6,
                  padding: '4px 8px',
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 9,
                  fontWeight: 700,
                  cursor: 'pointer',
                  letterSpacing: '0.04em',
                }}
              >
                ↓ BOTTOM
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
