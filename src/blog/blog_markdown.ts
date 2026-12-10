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

// The inverse of renderOpening, for a rewritten opening: the first "# " line is the title, the rest the lead.
export const parseOpening = (markdown: string): BlogOpening => {
  const lines = markdown.trim().split("\n");
  const titleAt = lines.findIndex((line) => line.startsWith("# "));
  if (titleAt === -1) {
    throw new Error("the rewritten opening has no '# ' title line");
  }
  const title = (lines.at(titleAt) ?? "").slice("# ".length).trim();
  if (title === "") {
    throw new Error("the rewritten opening has a blank title");
  }
  const lead = lines
    .slice(titleAt + 1)
    .join("\n")
    .trim();
  return { title, lead };
};
