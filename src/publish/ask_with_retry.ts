import type { TextModel } from "../providers/types.js";

export const buildRetryPrompt = (prompt: string, previousReply: string, problems: readonly string[]): string =>
  [
    prompt,
    "",
    "前の答え:",
    previousReply,
    "",
    "前の答えには次の問題がありました。直したうえで、同じ形の JSON だけで答え直してください。",
    ...problems.map((problem) => `- ${problem}`),
  ].join("\n");

// Limits are checked in code; an answer over them is asked for once more with the problems listed, then refused.
export const askWithOneRetry = async <Answer>(
  text: TextModel,
  prompt: string,
  read: (reply: string) => Answer,
  check: (answer: Answer) => string[],
): Promise<Answer> => {
  const firstReply = await text.ask(prompt);
  const first = read(firstReply);
  const problems = check(first);
  if (problems.length === 0) {
    return first;
  }
  const second = read(await text.ask(buildRetryPrompt(prompt, firstReply, problems)));
  const remaining = check(second);
  if (remaining.length > 0) {
    throw new Error(`the model's text still breaks the limits after one retry: ${remaining.join("; ")}`);
  }
  return second;
};
