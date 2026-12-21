import React, { useEffect, useState, useCallback } from 'react';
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
  idle: { bg: '#0a0a15', border: '#2a2a3a', text: '#555', glow: 'none', pulse: false },
  running: { bg: '#0a1a2f', border: '#00d4ff', text: '#00d4ff', glow: '0 0 16px rgba(0,212,255,0.5)', pulse: true },
  done: { bg: '#0a1a12', border: '#10b981', text: '#10b981', glow: '0 0 12px rgba(16,185,129,0.4)', pulse: false },
  error: { bg: '#1a0d0d', border: '#ef4444', text: '#ef4444', glow: '0 0 12px rgba(239,68,68,0.4)', pulse: false },
};

const STATUS_ICONS = {
  idle: '◯',
  running: '⟳',
  done: '✓',
  error: '✗',
};

const NODE_LABELS = {
  planner: 'Planner',
  researcher1: 'Researcher 1',
  researcher2: 'Researcher 2',
  researcher3: 'Researcher 3',
  synthesizer: 'Synthesizer',
};

const NODE_STYLE = {
  width: 140,
  height: 70,
  borderRadius: 12,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 11,
  fontWeight: 700,
  fontFamily: "'Space Mono', monospace",
  letterSpacing: '0.06em',
  gap: 4,
};

const initialNodes = [
  { id: 'planner', type: 'statusNode', position: { x: 100, y: 150 }, data: { label: 'Planner', status: 'idle' } },
  { id: 'researcher1', type: 'statusNode', position: { x: 300, y: 50 }, data: { label: 'Researcher 1', status: 'idle' } },
  { id: 'researcher2', type: 'statusNode', position: { x: 300, y: 150 }, data: { label: 'Researcher 2', status: 'idle' } },
  { id: 'researcher3', type: 'statusNode', position: { x: 300, y: 250 }, data: { label: 'Researcher 3', status: 'idle' } },
  { id: 'synthesizer', type: 'statusNode', position: { x: 500, y: 150 }, data: { label: 'Synthesizer', status: 'idle' } },
];

const initialEdges = [
  { id: 'e1', source: 'planner', target: 'researcher1', type: 'smoothstep' },
  { id: 'e2', source: 'planner', target: 'researcher2', type: 'smoothstep' },
  { id: 'e3', source: 'planner', target: 'researcher3', type: 'smoothstep' },
  { id: 'e4', source: 'researcher1', target: 'synthesizer', type: 'smoothstep' },
  { id: 'e5', source: 'researcher2', target: 'synthesizer', type: 'smoothstep' },
  { id: 'e6', source: 'researcher3', target: 'synthesizer', type: 'smoothstep' },
];

function StatusNode({ data }) {
  const colors = STATUS_COLORS[data.status] || STATUS_COLORS.idle;
  const icon = STATUS_ICONS[data.status] || STATUS_ICONS.idle;

  return (
    <motion.div
      initial={{ scale: 0.9, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      whileHover={{ scale: 1.05 }}
      transition={{ type: 'spring', stiffness: 300, damping: 20 }}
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
      {/* Source handle (right side) */}
      <Handle type="source" position={Position.Right} style={{ background: colors.border, width: 8, height: 8 }} />
      {/* Target handle (left side) */}
      <Handle type="target" position={Position.Left} style={{ background: colors.border, width: 8, height: 8 }} />
      {/* Pulse ring when running */}
      {colors.pulse && (
        <motion.div
          initial={{ scale: 1, opacity: 0.8 }}
          animate={{ scale: 1.6, opacity: 0 }}
          transition={{ duration: 1.2, repeat: Infinity, ease: 'easeOut' }}
          style={{
            position: 'absolute',
            inset: -6,
            borderRadius: 16,
            border: `2px solid ${colors.border}`,
            pointerEvents: 'none',
          }}
        />
      )}
      <span style={{ fontSize: 18, filter: colors.glow !== 'none' ? `drop-shadow(${colors.glow})` : 'none' }}>
        {icon}
      </span>
      <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em' }}>
        {data.label}
      </span>
      <span style={{ fontSize: 8, opacity: 0.7, textTransform: 'uppercase', letterSpacing: '0.1em' }}>
        {data.status}
      </span>
    </motion.div>
  );
}

const nodeTypes = { statusNode: StatusNode };

export default function AgentDAGView({ events }) {
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  useEffect(() => {
    if (!events || events.length === 0) return;

    // Extract the latest status for each agent from events
    const statusMap = {};

    events.forEach((event) => {
      const type = event._type || 'message';
      if (type === 'agent_status' && event.agent && event.status) {
        // Map agent names: planner, researcher_1, etc.
        const agentName = event.agent;
        if (agentName === 'planner') {
          statusMap.Planner = event.status;
        } else if (agentName.startsWith('researcher')) {
          // Track individual researcher statuses
          statusMap[`Researcher_${agentName.split('_')[1]}`] = event.status;
          // Also set generic Researcher status (use latest)
          statusMap.Researcher = event.status;
        } else if (agentName === 'synthesizer') {
          statusMap.Synthesizer = event.status;
        }
      }
      // Also handle legacy format (agent + status directly)
      if (event.agent && event.status && !event._type) {
        statusMap[event.agent] = event.status;
      }
    });

    // Update node statuses based on events
    setNodes((nds) =>
      nds.map((node) => {
        let newStatus = 'idle';
        if (node.id === 'planner') {
          newStatus = statusMap.Planner || 'idle';
        } else if (node.id.startsWith('researcher')) {
          // Map researcher1 -> Researcher_1, etc.
          const researcherNum = node.id.replace('researcher', '');
          newStatus = statusMap[`Researcher_${researcherNum}`] || statusMap.Researcher || 'idle';
        } else if (node.id === 'synthesizer') {
          newStatus = statusMap.Synthesizer || 'idle';
        }

        return {
          ...node,
          data: { ...node.data, status: newStatus },
        };
      })
    );
  }, [events, setNodes]);

  const onConnect = (params) => setEdges((eds) => addEdge(params, eds));

  return (
    <div style={{ width: '100%', height: 400, background: '#0a0a15', borderRadius: 12, padding: 16, border: '1px solid #1e1e30', fontFamily: "'Space Mono', monospace" }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        fitView
        attributionPosition="bottom-left"
      >
        <Background color="#272727" gap={16} />
        <Controls />
        <MiniMap
          style={{ backgroundColor: '#18181b', border: '1px solid #3f3f4f' }}
        />
      </ReactFlow>
    </div>
  );
}