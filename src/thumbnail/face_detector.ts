import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Config, Human } from "@vladmandic/human";
import { FACE_DETECTION_PACKAGES, importOptional, requireOptionalPackages } from "../optional_packages.js";
import { isRecord } from "../is_record.js";
import { type FaceMeasure, toFaceMeasure } from "./face_measure.js";

export interface RgbFrame {
  width: number;
  height: number;
  // Three bytes per pixel, row by row.
  pixels: Uint8Array;
}

export type FaceDetector = (frame: RgbFrame) => Promise<FaceMeasure | undefined>;

// The package's own exports map has no "./"-prefixed entry for its WebAssembly build, so it is loaded by file path.
const humanDistDir = (): string => path.dirname(fileURLToPath(import.meta.resolve("@vladmandic/human")));
const wasmDir = (): string => path.dirname(fileURLToPath(import.meta.resolve("@tensorflow/tfjs-backend-wasm")));

const isHumanModule = (value: unknown): value is { Human: typeof Human } =>
  typeof value === "object" && value !== null && "Human" in value && typeof value.Human === "function";

const loadHumanClass = (): typeof Human => {
  const loaded: unknown = createRequire(import.meta.url)(path.join(humanDistDir(), "human.node-wasm.js"));
  if (!isHumanModule(loaded)) {
    throw new Error("@vladmandic/human did not provide its Human class");
  }
  return loaded.Human;
};

const directoryUrl = (directory: string): string => `${pathToFileURL(directory).href}/`;

// Only the face models run: no body, hands, objects or face descriptors.
const HUMAN_CONFIG: Partial<Config> = {
  backend: "wasm",
  debug: false,
  face: {
    enabled: true,
    detector: { rotation: true, maxDetected: 3 },
    mesh: { enabled: true },
    iris: { enabled: true },
    description: { enabled: false },
    emotion: { enabled: false },
    antispoof: { enabled: false },
    liveness: { enabled: false },
  },
  body: { enabled: false },
  hand: { enabled: false },
  object: { enabled: false },
  segmentation: { enabled: false },
  gesture: { enabled: true },
};

// Human fetches its models by URL, and Node's fetch does not read file: URLs; the models ship inside the package.
// The override is global, so overlapping loads take turns: each one restores exactly what it replaced.
let fetchOverrideQueue: Promise<unknown> = Promise.resolve();

const withFileFetch = <Result>(work: () => Promise<Result>): Promise<Result> => {
  const turn = fetchOverrideQueue.then(() => overrideFetchDuring(work));
  fetchOverrideQueue = turn.catch(() => undefined);
  return turn;
};

const overrideFetchDuring = async <Result>(work: () => Promise<Result>): Promise<Result> => {
  const networkFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.startsWith("file:") ? new Response(await readFile(fileURLToPath(url))) : networkFetch(input, init);
  };
  try {
    return await work();
  } finally {
    globalThis.fetch = networkFetch;
  }
};

type TfjsCore = typeof import("@tensorflow/tfjs-core");

const isTfjsCore = (loaded: unknown): loaded is TfjsCore => isRecord(loaded) && typeof loaded["tensor3d"] === "function";

export const createFaceDetector = async (): Promise<FaceDetector> => {
  requireOptionalPackages(FACE_DETECTION_PACKAGES, "finding the speaker's face (thumbnail and shorts)");
  const { tensor3d } = await importOptional("@tensorflow/tfjs-core", isTfjsCore);
  const HumanClass = loadHumanClass();
  const human = new HumanClass({
    ...HUMAN_CONFIG,
    wasmPath: directoryUrl(wasmDir()),
    modelBasePath: directoryUrl(path.join(humanDistDir(), "..", "models")),
  });
  await withFileFetch(() => human.load());
  return async (frame) => {
    const input = tensor3d(frame.pixels, [frame.height, frame.width, 3], "int32");
    try {
      const result = await human.detect(input);
      return toFaceMeasure(result.face, result.gesture);
    } finally {
      input.dispose();
    }
  };
};
