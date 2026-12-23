// Types for port-esbuild.mjs. Kept hand-written and minimal (no "esbuild"
// type dependency) rather than generated, since the plugin shape this
// returns is a small, stable subset of esbuild's Plugin interface.
export interface ThreePluginEsbuild {
  name: string;
  setup(build: {
    onResolve(
      options: { filter: RegExp },
      callback: (args: { path: string }) => unknown,
    ): void;
    onEnd(callback: () => void): void;
    initialOptions: { outdir?: string; outfile?: string };
  }): void;
}

export const threeLoaders: Record<string, never>;
export function threePlugin(): ThreePluginEsbuild;
export default threePlugin;
