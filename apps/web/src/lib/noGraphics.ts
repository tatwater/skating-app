/**
 * A browser that won't draw a map: MapLibre asked it for WebGL2 and got nothing. The browser can
 * usually do it and has stopped, or was never let: its graphics process crashed too many times since
 * it was opened, hardware acceleration is off, the driver is blocked. Chrome and Edge used to draw in
 * software then, and no longer do.
 *
 * Told by its name and not by its class, so what stands in for a map needs no map library.
 */
export interface NoGraphicsError extends Error {
  /** The browser's own reason, where it gave one. */
  readonly statusMessage: string | null;
}

export const isNoGraphics = (error: unknown): error is NoGraphicsError =>
  error instanceof Error && error.name === 'GPUInitializationError';
