// TextEncoder and TextDecoder are not part of the ECMAScript standard library, but Node.js and all
// browsers have them (WHATWG Encoding Standard). Declared here with only the parts used, because the
// tsconfig of this package leaves out the Node.js and DOM types.

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean });
  decode(input?: Uint8Array): string;
}
