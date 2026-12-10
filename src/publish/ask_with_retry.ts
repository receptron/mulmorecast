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

export interface RetriedAnswer<Answer> {
  answer: Answer;
  remaining: string[];
}

// An answer with problems is asked for once more with them listed; the caller decides what problems left after that mean.
export const askAndRetryOnce = async <Answer>(
  text: TextModel,
  prompt: string,
  read: (reply: string) => Answer,
  check: (answer: Answer) => string[],
): Promise<RetriedAnswer<Answer>> => {
  const firstReply = await text.ask(prompt);
  const first = read(firstReply);
  const problems = check(first);
  if (problems.length === 0) {
    return { answer: first, remaining: [] };
  }
  const second = read(await text.ask(buildRetryPrompt(prompt, firstReply, problems)));
  return { answer: second, remaining: check(second) };
};

export const retryFailure = (remaining: readonly string[]): Error =>
  new Error(`the model's text still breaks the limits after one retry: ${remaining.join("; ")}`);

// Limits are checked in code; an answer over them is asked for once more with the problems listed, then refused.
export const askWithOneRetry = async <Answer>(
  text: TextModel,
  prompt: string,
  read: (reply: string) => Answer,
  check: (answer: Answer) => string[],
): Promise<Answer> => {
  const { answer, remaining } = await askAndRetryOnce(text, prompt, read, check);
  if (remaining.length > 0) {
    throw retryFailure(remaining);
  }
  return answer;
};
