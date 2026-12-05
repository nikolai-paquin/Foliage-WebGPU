// pngjs ships no types; the tests use only PNG.sync.read.
declare module 'pngjs' {
  export const PNG: { sync: { read(data: Uint8Array): { width: number; height: number; data: Uint8Array } } };
}
