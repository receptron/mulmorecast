// No tools and no settings: the reply is plain text from the prompt alone, and the user's hooks or
// project instructions cannot leak into it. The prompt itself goes to stdin.
export const buildClaudeArgs = (): string[] => ["-p", "--output-format", "text", "--tools", "", "--no-session-persistence", "--setting-sources", ""];
