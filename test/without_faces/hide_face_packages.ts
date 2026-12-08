// Loaded with --import: the packages named in HIDE_PACKAGES (comma-separated) cannot be resolved, by import, require or import.meta.resolve,
// as on a machine without them; a relative ".js" that names a ".ts" source resolves to it, so src/ runs unbuilt.
import { registerHooks } from "node:module";

const hidden = (process.env["HIDE_PACKAGES"] ?? "").split(",").filter((name) => name !== "");
const isHidden = (specifier: string): boolean => hidden.some((name) => specifier === name || specifier.startsWith(`${name}/`));

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (isHidden(specifier)) {
      throw Object.assign(new Error(`Cannot find package '${specifier}' (hidden by the test)`), { code: "ERR_MODULE_NOT_FOUND" });
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith(".") && specifier.endsWith(".js")) return nextResolve(specifier.replace(/\.js$/, ".ts"), context);
      throw error;
    }
  },
});
