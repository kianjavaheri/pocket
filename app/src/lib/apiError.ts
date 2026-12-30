/** Anything the server (or the on-device library) refused, with a message fit to show. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** Whatever else the server said. */
    public data?: unknown,
  ) {
    super(message);
  }
}
