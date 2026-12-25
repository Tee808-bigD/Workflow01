import React, { useEffect, useState, useCallback, useMemo } from 'react';
import ReactFlow, {
  useNodesState,
  useEdgesState,
  addEdge,
  Background,
  MiniMap,
  Controls,
  Handle,
  Position,
} from 'reactflow';
import { motion } from 'framer-motion';
import 'reactflow/dist/style.css';

const STATUS_COLORS = {
  idle: { bg: '#0a0a15', border: '#3a3a4a', text: '#666', glow: 'none', pulse: false, dot: '#444' },
  running: { bg: '#0a1a2f', border: '#00d4ff', text: '#00d4ff', glow: '0 0 18px rgba(0,212,255,0.45)', pulse: true, dot: '#00d4ff' },
  done: { bg: '#0a1a12', border: '#10b981', text: '#10b981', glow: '0 0 14px rgba(16,185,129,0.35)', pulse: false, dot: '#10b981' },
  error: { bg: '#1a0d0d', border: '#ef4444', text: '#ef4444', glow: '0 0 14px rgba(239,68,68,0.35)', pulse: false, dot: '#ef4444' },
};

const NODE_STYLE = {
  width: 132,
  height: 64,
  borderRadius: 10,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 11,
  fontWeight: 700,
  fontFamily: "'Space Mono', monospace",
  letterSpacing: '0.06em',
  gap: 3,
};

const initialNodes = [
  { id: 'planner', type: 'statusNode', position: { x: 60, y: 130 }, data: { label: 'Planner', status: 'idle', role: 'planner' } },
  { id: 'researcher1', type: 'statusNode', position: { x: 260, y: 30 }, data: { label: 'Researcher 1', status: 'idle', role: 'researcher' } },
  { id: 'researcher2', type: 'statusNode', position: { x: 260, y: 130 }, data: { label: 'Researcher 2', status: 'idle', role: 'researcher' } },
  { id: 'researcher3', type: 'statusNode', position: { x: 260, y: 230 }, data: { label: 'Researcher 3', status: 'idle', role: 'researcher' } },
  { id: 'synthesizer', type: 'statusNode', position: { x: 460, y: 130 }, data: { label: 'Synthesizer', status: 'idle', role: 'synthesizer' } },
];

const initialEdges = [
  { id: 'e1', source: 'planner', target: 'researcher1', sourceHandle: 'planner-out', targetHandle: 'researcher-in', type: 'smoothstep', animated: false },
  { id: 'e2', source: 'planner', target: 'researcher2', sourceHandle: 'planner-out', targetHandle: 'researcher-in', type: 'smoothstep', animated: false },
  { id: 'e3', source: 'planner', target: 'researcher3', sourceHandle: 'planner-out', targetHandle: 'researcher-in', type: 'smoothstep', animated: false },
  { id: 'e4', source: 'researcher1', target: 'synthesizer', sourceHandle: 'researcher-out', targetHandle: 'synthesizer-in', type: 'smoothstep', animated: false },
  { id: 'e5', source: 'researcher2', target: 'synthesizer', sourceHandle: 'researcher-out', targetHandle: 'synthesizer-in', type: 'smoothstep', animated: false },
  { id: 'e6', source: 'researcher3', target: 'synthesizer', sourceHandle: 'researcher-out', targetHandle: 'synthesizer-in', type: 'smoothstep', animated: false },
];

function StatusNode({ data }) {
  const colors = STATUS_COLORS[data.status] || STATUS_COLORS.idle;
  const role = data.role || 'planner';

  // Determine which handles this node needs
  const needsTarget = role === 'researcher' || role === 'synthesizer';
  const targetId = role === 'synthesizer' ? 'synthesizer-in' : 'researcher-in';
  const needsSource = role === 'planner' || role === 'researcher';
  const sourceId = role === 'planner' ? 'planner-out' : 'researcher-out';

  return (
    <motion.div
      initial={{ scale: 0.85, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      whileHover={{ scale: 1.04 }}
      transition={{ type: 'spring', stiffness: 320, damping: 22 }}
      style={{
        ...NODE_STYLE,
        backgroundColor: colors.bg,
        color: colors.text,
        border: `2px solid ${colors.border}`,
        boxShadow: colors.glow,
        position: 'relative',
        overflow: 'visible',
      }}
    >
      {/* Target handle (left side) */}
      {needsTarget && (
        <Handle
          type="target"
          position={Position.Left}
          id={targetId}
          style={{
            background: colors.dot,
            width: 8,
            height: 8,
            border: '2px solid #0a0a15',
            boxSizing: 'border-box',
          }}
        />
      )}
      {/* Source handle (right side) */}
      {needsSource && (
        <Handle
          type="source"
          position={Position.Right}
          id={sourceId}
          style={{
            background: colors.dot,
            width: 8,
            height: 8,
            border: '2px solid #0a0a15',
            boxSizing: 'border-box',
          }}
        />
      )}

      {/* Status dot */}
      <span
        style={{
          display: 'inline-block',
          width: 8,
          height: 8,
          borderRadius: '50%',
          backgroundColor: colors.dot,
          boxShadow: colors.pulse ? `0 0 8px ${colors.dot}` : 'none',
          marginBottom: 2,
        }}
      />

      {/* Label */}
      <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em' }}>
        {data.label}
      </span>

      {/* Status text */}
      <span style={{ fontSize: 8, opacity: 0.7, textTransform: 'uppercase', letterSpacing: '0.1em' }}>
        {data.status}
      </span>

      {/* Pulse ring when running */}
      {colors.pulse && (
        <motion.div
          initial={{ scale: 1, opacity: 0.7 }}
          animate={{ scale: 1.7, opacity: 0 }}
          transition={{ duration: 1.3, repeat: Infinity, ease: 'easeOut' }}
          style={{
            position: 'absolute',
            inset: -8,
            borderRadius: 14,
            border: `2px solid ${colors.border}`,
            pointerEvents: 'none',
          }}
        />
      )}
    </motion.div>
  );
}

const nodeTypes = { statusNode: StatusNode };

function AgentDAGView({ events }) {
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  // Only recompute graph statuses when agent_status events change;
  // synthesis_token / thinking events must NOT re-render the DAG.
  const statusKey = useMemo(() => {
    if (!events || events.length === 0) return '';
    return events
      .filter((e) => (e._type || 'message') === 'agent_status' && e.agent && e.status)
      .map((e) => `${e.agent}:${e.status}`)
      .join('|');
  }, [events]);

  useEffect(() => {
    if (!events || events.length === 0) return;
    if (!statusKey) return;

    const statusMap = {};

    events.forEach((event) => {
      const type = event._type || 'message';
      if (type === 'agent_status' && event.agent && event.status) {
        const agentName = event.agent;
        if (agentName === 'planner') {
          statusMap.Planner = event.status;
        } else if (agentName.startsWith('researcher')) {
          const num = agentName.split('_')[1];
          statusMap[`Researcher_${num}`] = event.status;
          statusMap.Researcher = event.status;
        } else if (agentName === 'synthesizer' || agentName === 'claim_verifier') {
          statusMap.Synthesizer = event.status;
        }
      }
      if (event.agent && event.status && !event._type) {
        statusMap[event.agent] = event.status;
      }
    });

    setNodes((nds) =>
      nds.map((node) => {
        let newStatus = 'idle';
        if (node.id === 'planner') {
          newStatus = statusMap.Planner || 'idle';
        } else if (node.id.startsWith('researcher')) {
          const researcherNum = node.id.replace('researcher', '');
          newStatus = statusMap[`Researcher_${researcherNum}`] || statusMap.Researcher || 'idle';
        } else if (node.id === 'synthesizer') {
          newStatus = statusMap.Synthesizer || 'idle';
        }

        // Animate edges based on node status
        return {
          ...node,
          data: { ...node.data, status: newStatus, role: node.data.role },
        };
      })
    );

    // Update edge animation based on running state
    setEdges((eds) =>
      eds.map((edge) => {
        const sourceNode = nodes.find((n) => n.id === edge.source);
        const targetNode = nodes.find((n) => n.id === edge.target);
        const sourceStatus = sourceNode?.data?.status || 'idle';
        const targetStatus = targetNode?.data?.status || 'idle';
        const isFlowing = sourceStatus === 'done' || targetStatus === 'running';
        return {
          ...edge,
          animated: isFlowing,
          style: {
            stroke: isFlowing ? '#00d4ff' : '#2a2a3a',
            strokeWidth: isFlowing ? 2 : 1.5,
            opacity: isFlowing ? 1 : 0.6,
          },
        };
      })
    );
  }, [statusKey, setNodes, setEdges]);

  const onConnect = useCallback((params) => setEdges((eds) => addEdge(params, eds)), [setEdges]);

  return (
    <div
      className="dag-card"
      style={{
        width: '100%',
        height: 380,
        background: '#0a0a15',
        borderRadius: 12,
        padding: 12,
        border: '1px solid #1e1e30',
        fontFamily: "'Space Mono', monospace",
        position: 'relative',
      }}
    >
      <style>{`
        .react-flow__controls {
          background: rgba(10, 10, 21, 0.85) !important;
          border: 1px solid #1e1e30 !important;
          border-radius: 8px !important;
          box-shadow: none !important;
          backdrop-filter: blur(8px);
        }
        .react-flow__controls button {
          background: transparent !important;
          border: none !important;
          color: #555 !important;
          width: 24px !important;
          height: 24px !important;
        }
        .react-flow__controls button:hover {
          background: rgba(0, 212, 255, 0.1) !important;
          color: #00d4ff !important;
        }
        .react-flow__controls button svg {
          fill: currentColor !important;
          stroke: currentColor !important;
        }
        .react-flow__minimap {
          background: #0b0f17 !important;
          border: 1px solid #1e1e30 !important;
          border-radius: 6px !important;
        }
        @media (max-width: 640px) {
          .react-flow__minimap { display: none !important; }
        }
      `}</style>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        colorMode="dark"
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1.1 }}
        proOptions={{ hideAttribution: true }}
        minZoom={0.5}
        maxZoom={1.5}
      >
        <Background color="#1a1a2e" gap={20} size={1} />
        <Controls showInteractive={false} />
        <MiniMap
          style={{ backgroundColor: '#0b0f17', width: 120, height: 80 }}
          nodeColor={(node) => {
            const s = node.data?.status || 'idle';
            if (s === 'running') return '#00d4ff';
            if (s === 'done') return '#10b981';
            if (s === 'error') return '#ef4444';
            return '#3a3a4a';
          }}
          maskColor="rgba(10, 10, 21, 0.7)"
          pannable
          zoomable
        />
      </ReactFlow>
    </div>
  );
}
export default React.memo(AgentDAGView);
