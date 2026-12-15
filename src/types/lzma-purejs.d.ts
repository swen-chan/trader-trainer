declare module 'lzma-purejs' {
  interface LzmaPureJsModule {
    compressFile(input: Uint8Array | number[]): number[];
    decompressFile(input: Uint8Array | number[]): number[];
  }
  const lzma: LzmaPureJsModule;
  export default lzma;
}
