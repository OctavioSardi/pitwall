export class NotFoundError extends Error {
  readonly status = 404;
}

export class UnavailableError extends Error {
  readonly status = 503;
}
