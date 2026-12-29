import "server-only";

import { headers } from "next/headers";

import { SURFACE_HEADER, parseSurface, surface, type Surface } from "@/lib/surface";

/**
 * The surface this request is served as (docs/operations/services.md#one-process-several-hosts): the proxy's
 * `SURFACE_HEADER`, which follows the host (a product process answers for the admin console's host as `admin`).
 * Outside a request (tests, the minute ticker) it is the process's own `NEURALGTR_SURFACE`.
 */
export async function requestSurface(): Promise<Surface> {
  let value: string | null = null;
  try {
    value = (await headers()).get(SURFACE_HEADER);
  } catch {
    return surface();
  }
  return value ? parseSurface(value) : surface();
}
