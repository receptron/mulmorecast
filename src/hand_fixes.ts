import { createHash } from "node:crypto";

// What a generated file records about itself: what it was made from, and whether a person has fixed it since.
export interface HandFixOrigin {
  madeFrom?: string;
  handFixed?: boolean;
}

// The same inputs give the same output, so a hand fix still lines up while this hash is unchanged.
export const hashSource = (source: unknown): string => createHash("sha256").update(JSON.stringify(source)).digest("hex");

type HandFixPlan = "reuse" | "generate";

export interface HandFixDecision {
  plan: HandFixPlan;
  // Hand fixes that this run generates over, so they are kept aside first.
  setsAsideHandFixes: boolean;
}

export const decideHandFixes = (saved: HandFixOrigin | undefined, source: string, regenerate: boolean): HandFixDecision => {
  const handFixed = saved?.handFixed === true;
  const reuse = handFixed && !regenerate && saved.madeFrom === source;
  return { plan: reuse ? "reuse" : "generate", setsAsideHandFixes: handFixed && !reuse };
};

export const oneLine = (text: string): string => text.replaceAll(/\s+/gu, " ").trim();
