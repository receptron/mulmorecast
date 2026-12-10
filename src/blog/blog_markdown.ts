import { formatTimestamp } from "../transcript/timestamps.js";
import type { BlogOutline } from "./blog_outline.js";
import { joinTurns, renderTurn, type Turn } from "./dialog.js";

export interface BlogOpening {
  title: string;
  lead: string;
}

export const renderOpening = ({ title, lead }: BlogOpening): string => (lead === "" ? `# ${title}\n` : `# ${title}\n\n${lead}\n`);

const renderTurns = (turns: readonly Turn[], outline: BlogOutline): string[] => joinTurns(turns).map((turn) => renderTurn(turn, outline.speakers));

const renderSection = (heading: string, turns: readonly Turn[], outline: BlogOutline): string => [`## ${heading}`, ...renderTurns(turns, outline)].join("\n\n");

// YouTube reads "m:ss heading" lines as chapters, so the list can be pasted into a description as it is.
const renderChapters = (outline: BlogOutline): string =>
  ["## チャプター", outline.sections.map((section) => `${formatTimestamp(section.start_s)} ${section.title}`).join("\n")].join("\n\n");

// Every paragraph the body prints, so a rewritten lead can be checked for repeating any of them.
export const renderedBodyParagraphs = (outline: BlogOutline, sectionTurns: readonly (readonly Turn[])[]): string[] =>
  sectionTurns.flatMap((turns) => renderTurns(turns, outline));

// sectionTurns[i] holds the dialog of outline.sections[i]; a section with no speech keeps its heading in the chapters only.
export const renderBlog = (outline: BlogOutline, sectionTurns: readonly (readonly Turn[])[]): string => {
  const sections = outline.sections
    .map((section, index) => ({ heading: section.title, turns: sectionTurns.at(index) ?? [] }))
    .filter(({ turns }) => turns.length > 0)
    .map(({ heading, turns }) => renderSection(heading, turns, outline));
  return `${[renderOpening(outline).trimEnd(), ...sections, renderChapters(outline)].join("\n\n")}\n`;
};
