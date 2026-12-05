// Browser bundle for the npm modules used by web/static/scripts/redisCommander.js.
// Built with `npm run build` into web/static/scripts/vendor.js.
// Exposes a global `require(name)` limited to these modules, as the former browserify bundle did.
const modules = {
  'cmdparser': require('cmdparser'),
  'lossless-json': require('lossless-json'),
  'readline-browserify': require('readline-browserify')
};

window.require = function (name) {
  if (Object.prototype.hasOwnProperty.call(modules, name)) {
    return modules[name];
  }
  const err = new Error("Cannot find module '" + name + "'");
  err.code = 'MODULE_NOT_FOUND';
  throw err;
};
