/**
 * The types this console uses of libheif-js's browser bundle (`libheif-wasm/libheif-bundle.mjs`, the
 * wasm embedded): the package types its Node entry, not this one. Only the decoder's surface.
 */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  export type HeifImage = {
    get_width(): number;
    get_height(): number;
    /** Fills `target.data` with the image's RGBA pixels, upright; `null` to the callback on failure. */
    display(
      target: { data: Uint8ClampedArray; width: number; height: number },
      done: (filled: { data: Uint8ClampedArray; width: number; height: number } | null) => void,
    ): void;
    free(): void;
  };
  export type LibHeif = {
    HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] };
  };
  /** Instantiates the module (synchronously: the wasm is in the bundle). */
  const factory: () => LibHeif;
  export default factory;
}
