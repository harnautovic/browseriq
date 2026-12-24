import assert from "node:assert/strict";
import { json } from "node:stream/consumers";

// Inspect the emitted nested ARM deployments, not comments or property names in Bicep source.
const template = await json(process.stdin);
const pilot = template.resources.pilot.properties.template.resources;
const { app, vault, key, access } = pilot;
assert.equal(vault.properties.enableRbacAuthorization, true);
assert.equal(vault.properties.enableSoftDelete, true);
assert.equal(vault.properties.enablePurgeProtection, true);
assert.equal(key.properties.attributes.exportable, false);
assert.deepEqual(key.properties.keyOps.toSorted(), ["sign", "verify"]);

const bindings = access.properties.parameters;
assert.equal(app.identity.type, "SystemAssigned");
assert.match(bindings.principalId.value, /^\[reference\('app', .+\)\.identity\.principalId\]$/);
assert.equal(bindings.vaultName.value, vault.name);
assert.equal(bindings.keyName.value, "lease-signing");

function flatten(deployment) {
  return Object.values(deployment.resources).flatMap(resource =>
    resource.type === "Microsoft.Resources/deployments" ? flatten(resource.properties.template) : [resource]);
}

const resources = flatten(template);
assert.ok(!resources.some(r => r.type === "Microsoft.KeyVault/vaults/secrets"), "No secrets should be seeded");
const grants = resources.filter(r => r.type === "Microsoft.Authorization/roleAssignments");
for (const grant of grants) {
  assert.ok(grant.scope, "Do not grant access across the entire deployment scope");
  assert.equal(grant.properties.principalType, "ServicePrincipal");
  assert.equal(grant.properties.principalId, "[parameters('principalId')]");
}
const vaultGrants = grants.filter(r => r.scope.includes("Microsoft.KeyVault/"));
assert.equal(vaultGrants.length, 1, "Only the signing key needs a role assignment");
const [grant] = vaultGrants;
assert.match(grant.scope, /'Microsoft\.KeyVault\/vaults\/keys'.*'vaultName'.*'keyName'/);
const role = resources.find(r => r.type === "Microsoft.Authorization/roleDefinitions" &&
  grant.properties.roleDefinitionId.includes(r.name.slice(1, -1)));
assert.ok(role, "The signing grant must reference a custom role");
const [permission] = role.properties.permissions;
assert.equal(role.properties.permissions.length, 1);
assert.deepEqual(permission.actions, []);
assert.deepEqual(permission.dataActions.toSorted(), [
  "Microsoft.KeyVault/vaults/keys/read",
  "Microsoft.KeyVault/vaults/keys/sign/action",
]);
console.log("Key Vault: purge protection enabled, managed identity limited to key read/sign, no secret provisioning.");
