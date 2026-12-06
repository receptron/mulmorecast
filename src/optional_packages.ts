// Packages only some commands use, declared as optional peers so installing mulmorecast does not download them.
export const FACE_DETECTION_PACKAGES = ["@vladmandic/human", "@tensorflow/tfjs-core", "@tensorflow/tfjs-backend-wasm", "@tensorflow/tfjs-converter"] as const;
export const HTML_TELOP_PACKAGES = ["playwright-core"] as const;
export const BLOG_CHECK_PACKAGES = ["chaffjs"] as const;

const isResolvable = (specifier: string): boolean => {
  try {
    import.meta.resolve(specifier);
    return true;
  } catch {
    return false;
  }
};

// Says which of them are missing and how to add them, before anything tries to load one.
export const requireOptionalPackages = (packages: readonly string[], purpose: string): void => {
  const missing = packages.filter((specifier) => !isResolvable(specifier));
  if (missing.length > 0) {
    throw new Error(`${purpose} needs packages that are not installed: ${missing.join(", ")}. Install them with "npm install ${packages.join(" ")}"`);
  }
};

// The module, checked to be the shape this code calls.
export const importOptional = async <Module>(specifier: string, isModule: (loaded: unknown) => loaded is Module): Promise<Module> => {
  const loaded: unknown = await import(specifier);
  if (!isModule(loaded)) {
    throw new Error(`${specifier} did not provide what mulmorecast uses from it`);
  }
  return loaded;
};
