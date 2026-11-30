import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

/**
 * Stream a top-level JSON array (`[ {...}, {...}, ... ]`) one element at a time
 * without loading the entire JSON document into memory.
 */
export async function* streamJsonArray<T = unknown>(readable: Readable): AsyncGenerator<T> {
  const decoder = new StringDecoder("utf8");
  let startedArray = false;
  let inString = false;
  let escaped = false;
  let depth = 0;
  let elementBuf = "";

  const processChunk = function* (text: string): Generator<T> {
    for (let i = 0; i < text.length; i++) {
      const ch = text.charAt(i);

      if (!startedArray) {
        if (ch === "[") {
          startedArray = true;
        }
        continue;
      }

      if (depth === 0) {
        if (ch === "]" || ch === "," || /\s/.test(ch)) {
          continue;
        }
        if (ch === "{" || ch === "[") {
          depth = 1;
          elementBuf = ch;
        }
        continue;
      }

      elementBuf += ch;

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === "{" || ch === "[") {
        depth++;
      } else if (ch === "}" || ch === "]") {
        depth--;
        if (depth === 0) {
          const parsed = JSON.parse(elementBuf) as T;
          elementBuf = "";
          yield parsed;
        }
      }
    }
  };

  for await (const chunk of readable) {
    const str = typeof chunk === "string" ? chunk : decoder.write(chunk as Buffer);
    yield* processChunk(str);
  }

  const trailing = decoder.end();
  if (trailing.length > 0) {
    yield* processChunk(trailing);
  }
}
