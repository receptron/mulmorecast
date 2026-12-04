# feat: HTML-designed telops

Part of #29. Telops drawn as TV-show style banners (HTML/CSS) instead of ASS outlined text, opt-in through the caption style.

## Shape

- Style: `telopRenderer: "ass" | "html"` (default `"ass"`), `htmlTelop: { band, bandShade, border, label }`. Text keeps `telop`'s font, size, colour, outline and margin.
- `buildTelopPage` (pure) writes one full-frame transparent HTML page per telop; sizes are in 1920-wide pixels and the page is zoomed to the video's real width, read with ffprobe (`parseFrameSize`).
- `renderPagesInBrowser` renders the pages with playwright-core's headless Chromium to PNGs of exactly the frame size (`omitBackground`). It is injected into `makeCaptions`, so tests use a fake.
- `buildTelopSchedule` (pure) turns telops into back-to-back segments of "telop image" or "nothing"; a telop is cut short where the next starts. `buildTelopConcat` writes them as an ffconcat list, ending on the blank image because the concat demuxer ignores the last file's duration.
- `buildOverlayBurnArgs`: `ass` for the captions, then the concat stream overlaid with `eof_action=pass`, in one ffmpeg run.

## Decisions

- One image stream through the concat demuxer instead of one overlay input per telop: a long talk has many telops, and a large filter graph stalled renders before (#27).
- Opt-in: the default stays ASS so `captions` needs no browser unless asked; with no telops the browser is not started.
- Frames never leave the machine: the browser is local and only renders the telop text.
