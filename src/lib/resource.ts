/** Reading a Solid resource while it is in its errored state re-throws the
 *  error into the render pass, which takes the whole screen down.
 *
 *  This app treats a failed fetch as a designed view, not an exception —
 *  "Couldn't reach TMDB. Your log is local and unaffected." — so screens read
 *  their resources through this and check `resource.error` separately. */

import type { Resource } from "solid-js";

export function settled<T>(resource: Resource<T>): T | undefined {
  const state = resource.state;
  return state === "ready" || state === "refreshing" ? resource() : undefined;
}
