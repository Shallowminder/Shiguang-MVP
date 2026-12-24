/** Shapes of the user-triggered AI entry (POST /ai/preview, /ai/run) and of local exploration (docs/API.md §8, §10). */
export type AiTask = "explore" | "distill" | "chat";

export type SentItem = { node: string; kind: "record" | "idea" | "memory"; date: string; text: string };

export type Preview = {
  task: AiTask;
  enabled: boolean;
  question: string;
  materials: SentItem[];
  chars: number;
  truncated: boolean;
  cached: boolean;
  key: string;
};

export type Cite = { node: string; date: string; quote: string };
export type Point = { text: string; cites: Cite[] };
export type Shared = { text: string; nodes: string[] };
export type Common = { terms: Shared[]; tags: Shared[]; memories: Shared[] };

export type Reflection = {
  task: "explore" | "distill";
  enabled: boolean;
  reused?: boolean;
  theme?: string;
  quotes?: Cite[];
  evidence?: Common;
  inferences?: Point[];
  questions?: Point[];
  dropped?: number;
  message: string;
};

export type ChatSource = {
  id: string;
  quote: string;
  record_date: string;
  source_type: "record" | "fact";
  source_quote?: string;
};
export type ChatAnswer = { id: string; message: string; interpretation: string; sources: ChatSource[]; reused?: boolean; failed?: boolean };

/** Where a node lives in the app. */
export function nodeHref(node: string) {
  const id = node.slice(2);
  return node.startsWith("i:") ? `/ideas/${id}` : `/records/${id}`;
}
