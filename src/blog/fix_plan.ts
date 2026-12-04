import { isRecord } from "../is_record.js";

export interface FixPlanSummary {
  ruleCount: number;
  signalCount: number;
}

const countArray = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

export const parseFixPlan = (jsonText: string): FixPlanSummary => {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed)) {
    throw new Error("chaff fix-plan output is not a JSON object");
  }
  return { ruleCount: countArray(parsed["rules"]), signalCount: countArray(parsed["signals"]) };
};

export const needsRewrite = (summary: FixPlanSummary): boolean => summary.ruleCount > 0 || summary.signalCount > 0;
