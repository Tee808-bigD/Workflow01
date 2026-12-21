export type VerificationStatus = "VERIFIED" | "PARTIAL" | "UNVERIFIED";

export type ResearchImage = {
  url: string;
  thumbnailUrl?: string;
  caption: string;
  alt: string;
  sourceUrl: string;
  domain: string;
  license?: string;
};

export type ResearchSource = {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  verification: VerificationStatus;
  usedBy: string[]; // e.g. ["researcher_1", "researcher_3"]
};

export type ResearchRecommendation = {
  title: string;
  rationale: string;
  priority: "HIGH" | "MEDIUM" | "LOW";
  nextSteps: string[];
};

export type ResearchFinding = {
  heading: string;
  body: string;
  verification: VerificationStatus;
  sourceUrls: string[];
};

export type ResearchDocument = {
  id: string;
  question: string;
  generatedAt: string;
  model: string;
  summary: string;
  findings: ResearchFinding[];
  images: ResearchImage[];
  sources: ResearchSource[];
  recommendations: ResearchRecommendation[];
  metrics: {
    totalLatencyMs: number;
    totalTokens: number;
    sourceDiversityScore: number; // 0-100
  };
};