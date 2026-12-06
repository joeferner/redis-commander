'use strict';

// cyclonedx-npm run at the workspace root describes the private workspace root as main component
// and the published package (packages/server, "redis-commander") as one of its components.
// Make the published package the main component of sbom.json again.
// Usage: node scripts/sbom-main-component.js sbom.json

const fs = require('fs');

const file = process.argv[2];
const bom = JSON.parse(fs.readFileSync(file, 'utf8'));
const rootRef = bom.metadata.component['bom-ref'];
const rootDependency = bom.dependencies.find((d) => d.ref === rootRef);
if (!rootDependency || rootDependency.dependsOn.length !== 1) {
  throw new Error(`expected the workspace root "${rootRef}" to depend on exactly one workspace package`);
}
const mainRef = rootDependency.dependsOn[0];
const index = bom.components.findIndex((c) => c['bom-ref'] === mainRef);
const [main] = bom.components.splice(index, 1);

main.type = 'application';
main.properties = (main.properties || []).filter((p) => p.name !== 'cdx:npm:package:path');
bom.metadata.component = main;
bom.dependencies = bom.dependencies.filter((d) => d.ref !== rootRef);

fs.writeFileSync(file, JSON.stringify(bom, null, 2) + '\n');
console.log(`main component: ${main.name}@${main.version}, ${bom.components.length} components`);
