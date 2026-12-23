// Types for port-vite.mjs. Kept hand-written and minimal (no "vite" type
// dependency) rather than generated, since the plugin shape this returns is
// a small, stable subset of Vite's Plugin interface.
export interface ThreePluginVite {
  name: string;
  enforce: "pre";
  resolveId(
    id: string,
    importer: string | undefined,
    options: Record<string, unknown>,
  ): Promise<unknown>;
  config(): { assetsInclude: string[]; optimizeDeps: { exclude: string[] } };
}

export function threePlugin(): ThreePluginVite;
export default threePlugin;
