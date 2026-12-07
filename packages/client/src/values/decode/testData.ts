/** Test data: the bytes compressed by the platform (CompressionStream; jsdom's Blob has no stream()) */
export async function compress(bytes: Uint8Array, format: CompressionFormat): Promise<Uint8Array> {
  const input = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  });
  return new Uint8Array(await new Response(input.pipeThrough(new CompressionStream(format))).arrayBuffer());
}
