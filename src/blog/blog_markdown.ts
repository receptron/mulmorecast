import { formatTimestamp } from "../transcript/timestamps.js";
import type { BlogOutline } from "./blog_outline.js";
import { joinTurns, renderTurn, type Turn } from "./dialog.js";

export interface BlogOpening {
  title: string;
  lead: string;
}

export const renderOpening = ({ title, lead }: BlogOpening): string => (lead === "" ? `# ${title}\n` : `# ${title}\n\n${lead}\n`);

const renderSection = (heading: string, turns: readonly Turn[], outline: BlogOutline): string =>
  [`## ${heading}`, ...joinTurns(turns).map((turn) => renderTurn(turn, outline.speakers))].join("\n\n");

// YouTube reads "m:ss heading" lines as chapters, so the list can be pasted into a description as it is.
const renderChapters = (outline: BlogOutline): string =>
  ["## チャプター", outline.sections.map((section) => `${formatTimestamp(section.start_s)} ${section.title}`).join("\n")].join("\n\n");

// sectionTurns[i] holds the dialog of outline.sections[i]; a section with no speech keeps its heading in the chapters only.
export const renderBlog = (outline: BlogOutline, sectionTurns: readonly (readonly Turn[])[]): string => {
  const sections = outline.sections
    .map((section, index) => ({ heading: section.title, turns: sectionTurns.at(index) ?? [] }))
    .filter(({ turns }) => turns.length > 0)
    .map(({ heading, turns }) => renderSection(heading, turns, outline));
  return `${[renderOpening(outline).trimEnd(), ...sections, renderChapters(outline)].join("\n\n")}\n`;
};

const splitOpening = (markdown: string): { titleLine: string | undefined; leadLines: string[] } => {
  const lines = markdown.trim().split("\n");
  const titleAt = lines.findIndex((line) => line.startsWith("# "));
  return titleAt === -1 ? { titleLine: undefined, leadLines: [] } : { titleLine: lines.at(titleAt), leadLines: lines.slice(titleAt + 1) };
};

// What is wrong with a rewritten opening; a heading after the title means the reply carried article body, which would repeat the dialog.
export const openingProblems = (markdown: string): string[] => {
  const { titleLine, leadLines } = splitOpening(markdown);
  if (titleLine === undefined || titleLine.slice("# ".length).trim() === "") {
    return ["「# 題名」の行がないか、題名が空です。"];
  }
  return leadLines.some((line) => line.startsWith("#")) ? ["題名と導入のほかに見出しや本文が入っています。題名の行と導入の段落だけにしてください。"] : [];
};

// The inverse of renderOpening, for a rewritten opening: the first "# " line is the title, the rest the lead.
export const parseOpening = (markdown: string): BlogOpening => {
  const problems = openingProblems(markdown);
  if (problems.length > 0) {
    throw new Error(`the rewritten opening is malformed: ${problems.join(" ")}`);
  }
  const { titleLine = "", leadLines } = splitOpening(markdown);
  return { title: titleLine.slice("# ".length).trim(), lead: leadLines.join("\n").trim() };
};
