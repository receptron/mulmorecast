import { requireFontFiles, requireReadableFile } from "./stage_fonts.js";
import type { CaptionStyle } from "./style.js";

// Every file a caption style names (fonts, the opening's picture), checked before any model call or render.
export const requireCaptionStyleFiles = async (style: CaptionStyle): Promise<void> => {
  await requireFontFiles(style.fonts);
  const image = style.opening?.image;
  if (image === undefined) {
    return;
  }
  try {
    await requireReadableFile(image);
  } catch (error) {
    throw new Error(`cannot read the opening image ${image}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};
