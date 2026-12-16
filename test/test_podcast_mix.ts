import { describe, expect, it } from "vitest";
import { layOutPodcast } from "../src/podcast/layout.js";
import { buildPodcastArgs, buildPodcastFilterScript, buildPodcastMetadata } from "../src/podcast/mix.js";

const DURATIONS = { intro_s: 5, stinger_s: 2, outro_s: 7 };

const layoutOf = (starts: readonly number[]) =>
  layOutPodcast(
    starts.map((start_s, index) => ({ start_s, title: `c${String(index)}` })),
    300,
    DURATIONS,
    0.5,
  );

describe("buildPodcastFilterScript", () => {
  it("splits the speech once per chapter and cuts each at its range", () => {
    const script = buildPodcastFilterScript(layoutOf([0, 100, 250]));
    expect(script).toContain("[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=3[speech_piece2][speech_piece6][speech_piece10]");
    expect(script).toContain("[speech_piece6]atrim=start=100.000000:end=250.000000,asetpts=PTS-STARTPTS[piece6]");
  });

  it("uses each jingle input with the jingle gain, splitting the stinger per break", () => {
    const script = buildPodcastFilterScript(layoutOf([0, 100, 250]));
    expect(script).toContain("[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=-4dB,anull[intro_piece0]");
    expect(script).toContain("[2:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=-4dB,asplit=2[stinger_piece4][stinger_piece8]");
    expect(script).toContain("[3:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=-4dB,anull[outro_piece12]");
  });

  it("leaves the stinger input unused when there is one chapter", () => {
    const script = buildPodcastFilterScript(layoutOf([0]));
    expect(script).not.toContain("[2:a]");
    expect(script).toContain("[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,anull[speech_piece2]");
  });

  it("makes silences, concatenates every piece in order and normalises loudness last", () => {
    const layout = layoutOf([0, 100]);
    const script = buildPodcastFilterScript(layout);
    expect(script).toContain("aevalsrc=0:channel_layout=stereo:sample_rate=48000:duration=0.500000,aformat=sample_fmts=fltp[piece1]");
    const labels = layout.pieces.map((_piece, index) => `[piece${String(index)}]`).join("");
    expect(script.split(";\n").at(-1)).toBe(
      `${labels}concat=n=${String(layout.pieces.length)}:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=11,aeval=exprs='if(isnan(val(ch))+isinf(val(ch)),0,val(ch))':c=same,aresample=44100[out]`,
    );
  });

  it("links every label once: each is written by one filter and read by one other", () => {
    const script = buildPodcastFilterScript(layoutOf([0, 60, 120, 180]));
    const labels = [...script.matchAll(/\[[a-z_]*\d+\]/gu)].map((match) => match[0]);
    const counts = labels.reduce((tally, label) => tally.set(label, (tally.get(label) ?? 0) + 1), new Map<string, number>());
    expect([...counts.values()].every((count) => count === 2)).toBe(true);
    expect(script.match(/\[out\]/gu)).toHaveLength(1);
  });
});

describe("buildPodcastArgs", () => {
  it("orders the inputs as the script numbers them and maps the metadata's chapters", () => {
    const args = buildPodcastArgs(
      { speechPath: "s.mp4", introPath: "i.wav", stingerPath: "st.wav", outroPath: "o.wav", metadataPath: "m.txt", filterScriptPath: "f.txt" },
      "out.mp3",
    );
    expect(args.join(" ")).toBe(
      "-hide_banner -nostats -loglevel error -y -i s.mp4 -i i.wav -i st.wav -i o.wav -f ffmetadata -i m.txt -/filter_complex f.txt -map [out] -map_metadata 4 -map_chapters 4 -c:a libmp3lame -q:a 2 -id3v2_version 3 out.mp3",
    );
  });
});

describe("buildPodcastMetadata", () => {
  it("writes the title and each chapter in milliseconds, escaping special characters", () => {
    const text = buildPodcastMetadata("A=B; #1", [
      { start_s: 0, end_s: 10.0004, title: "導入" },
      { start_s: 10.0004, end_s: 20.5, title: "a\\b\nc" },
    ]);
    expect(text).toBe(
      [
        ";FFMETADATA1",
        String.raw`title=A\=B\; \#1`,
        "[CHAPTER]",
        "TIMEBASE=1/1000",
        "START=0",
        "END=10000",
        "title=導入",
        "[CHAPTER]",
        "TIMEBASE=1/1000",
        "START=10000",
        "END=20500",
        "title=a\\\\b\\\nc",
        "",
      ].join("\n"),
    );
  });
});
