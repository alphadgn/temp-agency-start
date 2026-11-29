declare module "cloudflare:workers" {
  /** Extends the current request's lifetime until the supplied background task settles. */
  export function waitUntil(task: Promise<unknown>): void;
}
