// Imported first by tests that change the config at runtime: node-config makes the config immutable on the
// first config.get() unless ALLOW_CONFIG_MUTATIONS is set. As a module of its own because imports run before
// the code of the importing module.
process.env.ALLOW_CONFIG_MUTATIONS = 'true';
