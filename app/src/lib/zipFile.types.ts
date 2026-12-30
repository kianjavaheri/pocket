/** A file that's here now, with its checksum. `body` is what goes in the zip. */
export interface Fetched {
  size: number;
  crc: number;
  /** A Blob in the browser, a file's address on the iPhone. */
  body: unknown;
  dispose(): void;
}

export interface ZipTarget {
  /** Bytes, or the body of something fetched. */
  write(part: unknown): Promise<void>;
  /** All of it is written: hand it over. */
  done(): Promise<void>;
  cancel(): Promise<void>;
}
