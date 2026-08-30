export class InputError extends Error {
  constructor(message, path = "$") {
    super(`${path}: ${message}`);
    this.name = "InputError";
    this.path = path;
  }
}
