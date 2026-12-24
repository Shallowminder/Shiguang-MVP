import type { Common } from "../ai/types";

export type Material = { node: string; kind: "record" | "idea"; id: string; date: string; excerpt: string; tags: string[]; content: string };
export type Materials = {
  items: Material[];
  more: boolean;
  common: Common;
  isolated: string[];
  span: { first: string; last: string } | null;
  questions: { text: string; node: string | null }[];
  message: string;
};
