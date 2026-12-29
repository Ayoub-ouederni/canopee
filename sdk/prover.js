/**
 * Picks the pieces of a satellite image that the contract needs, in a browser or in Node.
 *
 * The work is done by `prover.wasm`, built from `crates/prover`. It uses the same code as the
 * contract to read images, so a proof made here is a proof that the contract accepts.
 */

/** Kinds of files, in the order used everywhere: classification, band 8A, band 12. */
export const FILES = ["classes", "near", "short"];

const SUFFIXES = { classes: "_SCL_20m.jp2", near: "_B8A_60m.jp2", short: "_B12_60m.jp2" };

export class Prover {
  #wasm;

  /** @param {BufferSource | WebAssembly.Module} wasm content of `prover.wasm` */
  static async load(wasm) {
    const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm);
    const prover = new Prover();
    prover.#wasm = (await WebAssembly.instantiate(module)).exports;
    return prover;
  }

  /** Cuts a complete `.jp2` file into a pack that is enough for some parcels. */
  cutFile(name, bytes, parcels) {
    return this.#run(0, [name === "classes" ? 1 : 0], bytes, parcels.flatMap(numbers));
  }

  /** BLAKE3 hash of a complete `.jp2` file, in hexadecimal. */
  fileHash(name, bytes) {
    return hex(this.#run(5, [name === "classes" ? 1 : 0], bytes));
  }

  /** Cuts a pack into a smaller one. */
  cut(pack, parcels) {
    return this.#run(1, pack, parcels.flatMap(numbers));
  }

  /** BLAKE3 hash of the complete file that a pack comes from, in hexadecimal. */
  root(pack) {
    return hex(this.#run(2, pack));
  }

  /**
   * What the contract will see in a parcel: one object per pixel, row by row. `index` tells how much
   * the pixel looks like living forest, from 0 to 200, or 255 if the image has no data there.
   */
  look(packs, parcel) {
    const values = toNumbers(this.#run(4, ...FILES.map((name) => packs[name]), numbers(parcel)));
    const pixel = (i) => ({
      clear: values[i] === 1,
      index: values[i + 1],
      near: values[i + 2],
      short: values[i + 3],
    });
    return Array.from({ length: values.length / 4 }, (_, i) => pixel(4 * i));
  }

  /** The classification that comes with an image: nine classes of 20 m for each pixel. */
  classes(pack, parcel) {
    return this.#run(8, pack, numbers(parcel));
  }

  /** Fails with the reason if the contract refuses to read a parcel of this size at this place. */
  check(parcel) {
    this.#run(6, numbers(parcel));
  }

  /** The RSA modulus of a certificate (DER). */
  modulus(certificate) {
    return this.#run(7, certificate);
  }

  /** The pieces of one file for one parcel, as the contract expects them. */
  part(pack, parcel) {
    const small = this.cut(pack, [parcel]);
    const view = new DataView(small.buffer, small.byteOffset, small.byteLength);
    let at = 8;
    const next = () => view.getUint32((at += 4) - 4);
    const [header, tileCount] = [next(), next()];
    at += 4 * tileCount;
    const [chunks, spanCount] = [next(), next()];
    const spans = small.slice(at, at + 8 * spanCount);
    at += spans.length;
    const [dataLength, siblingsLength] = [next(), next()];
    const data = small.slice(at, at + dataLength);
    const siblings = small.slice(at + dataLength, at + dataLength + siblingsLength);
    const tiles = [...toNumbers(this.#run(3, small, numbers(parcel)))];
    return { chunks, spans, data, siblings, header, tiles };
  }

  /** Hash of a block of a radar image, from its position in the file. */
  hashBlock(index, block) {
    return this.#run(9, [index], block);
  }

  /** Blocks of a radar image that every proof needs. The first one tells which. */
  endBlocks({ chunks }, first) {
    return [...toNumbers(this.#run(10, [chunks], first))];
  }

  /**
   * Where a radar image shows a parcel: the window, and the first and last blocks that hold it.
   *
   * @param outline `{ chunks, hashes }`: see `RadarFile.outline`
   * @param ends the blocks that `endBlocks` tells: `[[index, bytes]]`
   */
  radarWindow(outline, ends, parcel) {
    const place = [letters(parcel.tile), numbers(parcel)];
    const values = toNumbers(this.#run(11, ...outlined(outline, ends), ...place));
    const [row, column, height, width, point, first, end] = values;
    return { window: { row, column, height, width, point }, blocks: range(first, end) };
  }

  /**
   * The pieces that prove some lines of the window, and the hash of the whole file:
   * `{ root, pieces }`.
   */
  radarPieces(outline, blocks, parcel, firstLine, end) {
    const place = [letters(parcel.tile), numbers(parcel)];
    return unpack(this.#run(12, ...outlined(outline, blocks), ...place, [firstLine], [end]));
  }

  /**
   * The pieces of a calibration file that the contract reads, where its numbers start, and the hash
   * of the whole file: `{ root, pieces, at }`.
   */
  gains(calibration) {
    const answer = this.#run(13, calibration);
    const at = new DataView(answer.buffer).getUint32(0, true);
    return { at, ...unpack(answer.slice(4)) };
  }

  /** What the contract will find: from where the radar sees a parcel, and the level of its pixels. */
  radarLevels(outline, blocks, parcel, calibration) {
    const place = [letters(parcel.tile), numbers(parcel)];
    const answer = this.#run(14, ...outlined(outline, blocks), ...place, calibration);
    return { view: new DataView(answer.buffer).getUint32(0, true), levels: answer.slice(4) };
  }

  /**
   * How much a forest changed on the radar, in hundredths of square decibels, or nothing if these
   * images cannot be compared.
   *
   * @param days of the three passes, then of the six references, as numbers `yyyymmdd`
   * @param forest one boolean per pixel
   * @param levels for each band, levels of the same nine images, as `radarLevels` gives them
   */
  radarChange(days, forest, levels) {
    const answer = this.#run(15, days, Uint8Array.from(forest, Number), ...levels.flat());
    return answer.length ? toNumbers(answer)[0] : undefined;
  }

  #run(operation, ...buffers) {
    const parts = buffers.map((buffer) =>
      buffer instanceof Uint8Array ? buffer : new Uint8Array(Uint32Array.from(buffer).buffer),
    );
    const length = parts.reduce((sum, part) => sum + 4 + part.length, 0);
    const message = this.#wasm.reserve(length);
    let memory = new Uint8Array(this.#wasm.memory.buffer);
    let at = message;
    for (const part of parts) {
      new DataView(memory.buffer).setUint32(at, part.length, true);
      memory.set(part, at + 4);
      at += 4 + part.length;
    }
    const answer = this.#wasm.run(operation, message, length);
    memory = new Uint8Array(this.#wasm.memory.buffer);
    const view = new DataView(memory.buffer);
    const [failed, size] = [view.getUint32(answer, true), view.getUint32(answer + 4, true)];
    const result = memory.slice(answer + 8, answer + 8 + size);
    this.#wasm.release(answer, 8 + size);
    if (failed) throw new Error(new TextDecoder().decode(result));
    return result;
  }
}

/** Where a signed receipt lists the three files, their hashes, and the name of the image. */
export function readReceipt(message) {
  const text = new TextDecoder().decode(message);
  const start = '{"hash":"';
  const entries = {};
  const hashes = {};
  let product;
  for (const name of FILES) {
    const at = text.lastIndexOf(start, text.indexOf(SUFFIXES[name]));
    if (at < 0) throw new Error("WrongFile");
    entries[name] = at;
    hashes[name] = text.slice(at + start.length, at + start.length + 64);
    product = text.slice(at + start.length + 64 + '","path":"'.length).slice(0, 60);
  }
  return { product, entries, hashes };
}

function numbers({ column, row, width, height }) {
  return [column, row, width, height];
}

function range(start, end) {
  return Array.from({ length: end - start }, (_, i) => start + i);
}

function letters(text) {
  return new TextEncoder().encode(text);
}

/** An outline and some blocks, as the operations on radar images expect them. */
function outlined({ chunks, hashes }, blocks) {
  return [[chunks], hashes, blocks.map(([index]) => index), ...blocks.map(([, block]) => block)];
}

/** Pieces of a file, from the five buffers that prove them. */
function unpack(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const next = () => {
    const start = at + 4;
    at = start + view.getUint32(at, true);
    return bytes.slice(start, at);
  };
  const [root, chunks, spans, data, siblings] = [next(), next(), next(), next(), next()];
  const pieces = { chunks: toNumbers(chunks)[0], spans, data, siblings };
  return { root: hex(root), pieces };
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toNumbers(bytes) {
  return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}
