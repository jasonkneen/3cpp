// Types for port-webpack.mjs.
export interface ThreeResolveResult {
  alias: Record<string, string>;
}

export function threeResolve(): ThreeResolveResult;
export default threeResolve;
