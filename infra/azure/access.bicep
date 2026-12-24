param principalId string
param registryName string
param storageName string
param tableName string
param vaultName string
param keyName string
param relayName string

resource registry 'Microsoft.ContainerRegistry/registries@2025-11-01' existing = {
  name: registryName
}
resource devices 'Microsoft.Storage/storageAccounts/tableServices/tables@2025-06-01' existing = {
  name: '${storageName}/default/${tableName}'
}
resource key 'Microsoft.KeyVault/vaults/keys@2026-02-01' existing = {
  name: '${vaultName}/${keyName}'
}
resource relay 'Microsoft.SignalRService/webPubSub@2024-03-01' existing = {
  name: relayName
}

var pullRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')

resource pull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, principalId, pullRole)
  properties: { principalId: principalId, principalType: 'ServicePrincipal', roleDefinitionId: pullRole }
}

// Storage Table Data Contributor also permits deleting the table itself.
resource tableRole 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(resourceGroup().id, 'browseriq-devices')
  properties: {
    roleName: 'BrowserIQ device entities ${storageName}'
    type: 'CustomRole'
    assignableScopes: [resourceGroup().id]
    permissions: [
      {
        actions: []
        dataActions: [
          'Microsoft.Storage/storageAccounts/tableServices/tables/entities/read'
          'Microsoft.Storage/storageAccounts/tableServices/tables/entities/write'
          'Microsoft.Storage/storageAccounts/tableServices/tables/entities/add/action'
          'Microsoft.Storage/storageAccounts/tableServices/tables/entities/update/action'
          'Microsoft.Storage/storageAccounts/tableServices/tables/entities/delete'
        ]
      }
    ]
  }
}

resource metadata 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: devices
  name: guid(devices.id, principalId, tableRole.id)
  properties: { principalId: principalId, principalType: 'ServicePrincipal', roleDefinitionId: tableRole.id }
}

resource signingRole 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(resourceGroup().id, 'browseriq-sign')
  properties: {
    roleName: 'BrowserIQ signer ${vaultName}'
    type: 'CustomRole'
    assignableScopes: [resourceGroup().id]
    permissions: [
      {
        actions: []
        dataActions: [
          'Microsoft.KeyVault/vaults/keys/read'
          'Microsoft.KeyVault/vaults/keys/sign/action'
        ]
      }
    ]
  }
}

resource sign 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: key
  name: guid(key.id, principalId, signingRole.id)
  properties: { principalId: principalId, principalType: 'ServicePrincipal', roleDefinitionId: signingRole.id }
}

resource relayRole 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(resourceGroup().id, 'browseriq-connections')
  properties: {
    roleName: 'BrowserIQ connections ${relayName}'
    type: 'CustomRole'
    assignableScopes: [resourceGroup().id]
    permissions: [
      {
        actions: []
        dataActions: [
          'Microsoft.SignalRService/WebPubSub/clientConnection/generateToken/action'
          'Microsoft.SignalRService/WebPubSub/clientConnection/write'
          'Microsoft.SignalRService/WebPubSub/clientConnection/send/action'
        ]
      }
    ]
  }
}

resource connections 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: relay
  name: guid(relay.id, principalId, relayRole.id)
  properties: { principalId: principalId, principalType: 'ServicePrincipal', roleDefinitionId: relayRole.id }
}
