/** No Jev key to call with now: the next step decides. A file of its own, so what a screen's checks read imports nothing. */
export class JevOffError extends Error {
  constructor() {
    super("Jev has no key now");
    this.name = "JevOffError";
  }
}
