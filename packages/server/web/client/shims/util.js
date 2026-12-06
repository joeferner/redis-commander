// Minimal browser replacement for Node's "util" module.
// readline-browserify only needs util.inherits().
export function inherits(ctor, superCtor) {
  ctor.super_ = superCtor;
  Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
}
