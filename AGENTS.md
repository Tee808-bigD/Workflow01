# ResearchSwarm — Agent Instructions

## Stack
- Frontend: React + Vite (or Next.js — match existing)
- Backend: FastAPI / Node (match existing)
- Styling: Tailwind CSS
- Animation: Framer Motion
- Graph: React Flow

## Architecture
User Query → Planner → (Researcher × 3 parallel) → Synthesizer → Final Report

## Rules
- Never change the agent orchestration logic without a test
- All UI changes must keep the dark theme
- Prefer small, reviewable diffs
- Run `npm run build` after any frontend change
