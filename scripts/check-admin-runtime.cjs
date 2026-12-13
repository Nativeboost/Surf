// A second copy of @strapi/admin creates a separate React Auth context.
const { createRequire } = require('node:module');
const { realpathSync } = require('node:fs');

const fromBootstrap = createRequire(require.resolve('@strapi/strapi/package.json'));
const runtime = from => realpathSync(from.resolve('@strapi/admin/strapi-admin'));
const expected = runtime(fromBootstrap);
for (const plugin of ['content-manager', 'upload', 'content-type-builder']) {
  const pluginEntry = fromBootstrap.resolve('@strapi/' + plugin + '/strapi-admin');
  const actual = runtime(createRequire(pluginEntry));
  if (actual !== expected) {
    throw new Error(plugin + ' resolves a different Strapi admin runtime. Install dependencies with npm ci.');
  }
}
