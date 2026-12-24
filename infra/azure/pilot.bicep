@export()
@sealed()
type ResourceNames = {
  environment: string
  app: string
  registry: string
  storage: string
  vault: string
  relay: string
}

@export()
@sealed()
type ClientSettings = {
  userTenantId: string
  apiAudience: string
  pluginClientId: string
  edgeClientId: string
  @minLength(32)
  @maxLength(32)
  extensionId: string
  callbackAudience: string
  @minLength(32)
  @maxLength(32)
  signingKeyVersion: string
}

param names ResourceNames
param tags object
param containerImage string
param clients ClientSettings?
param keyExpiresAt int

var location = resourceGroup().location
var bootstrap = containerImage == 'bootstrap'
var placeholder = 'mcr.microsoft.com/azuredocs/containerapps-helloworld@sha256:e9b3e7c34664c7cffd7144864b0e4eec369bfde80068f9095dc63b37058bec48'
var origin = 'https://${names.app}.${environment.properties.defaultDomain}'
var relayUrl = 'https://${relay.properties.hostName}'
var pinnedKeyUri = uri(vault.properties.vaultUri, '/keys/${key.name}/${clients.?signingKeyVersion ?? ''}')

resource environment 'Microsoft.App/managedEnvironments@2026-07-01' = {
  name: names.environment
  location: location
  tags: tags
  properties: {
    workloadProfiles: [
      { name: 'Consumption', workloadProfileType: 'Consumption' }
    ]
    peerTrafficConfiguration: { encryption: { enabled: true } }
    appLogsConfiguration: { destination: 'none' }
  }
}

resource registry 'Microsoft.ContainerRegistry/registries@2025-11-01' = {
  name: names.registry
  location: location
  tags: tags
  sku: { name: 'Basic' }
  properties: {
    adminUserEnabled: false
    anonymousPullEnabled: false
    roleAssignmentMode: 'LegacyRegistryPermissions'
    policies: { azureADAuthenticationAsArmPolicy: { status: 'enabled' } }
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2025-06-01' = {
  name: names.storage
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    defaultToOAuthAuthentication: true
  }
}

resource tables 'Microsoft.Storage/storageAccounts/tableServices@2025-06-01' existing = {
  parent: storage
  name: 'default'
}

resource devices 'Microsoft.Storage/storageAccounts/tableServices/tables@2025-06-01' = {
  parent: tables
  name: 'BrowserIQDevices'
  properties: {}
}

resource vault 'Microsoft.KeyVault/vaults@2026-02-01' = {
  name: names.vault
  location: location
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    enablePurgeProtection: true
    softDeleteRetentionInDays: 90
  }
}

resource key 'Microsoft.KeyVault/vaults/keys@2026-02-01' = {
  parent: vault
  name: 'lease-signing'
  properties: {
    kty: 'EC'
    curveName: 'P-256'
    keyOps: ['sign', 'verify']
    attributes: { enabled: true, exp: keyExpiresAt, exportable: false }
  }
}

resource relay 'Microsoft.SignalRService/webPubSub@2024-03-01' = {
  name: names.relay
  location: location
  tags: tags
  identity: { type: 'SystemAssigned' }
  sku: { name: 'Standard_S1', capacity: 1 }
  properties: {
    disableAadAuth: false
    disableLocalAuth: true
    liveTraceConfiguration: { enabled: 'false' }
  }
}

var settings = bootstrap
  ? {}
  : {
      HOSTING_MODE: 'container-apps'
      DEVICE_MODE: 'relay-preview'
      API_ORIGIN: origin
      ENTRA_TENANT_ID: clients!.userTenantId
      ENTRA_API_AUDIENCE: clients!.apiAudience
      PLUGIN_CLIENT_ID: clients!.pluginClientId
      EDGE_CLIENT_ID: clients!.edgeClientId
      EDGE_EXTENSION_ID: clients!.extensionId
      DEVICE_TABLE_ACCOUNT: storage.name
      WEB_PUBSUB_ENDPOINT: relayUrl
      WEB_PUBSUB_TENANT_ID: tenant().tenantId
      WEB_PUBSUB_AUDIENCE: clients!.callbackAudience
      WEB_PUBSUB_PRINCIPAL_ID: relay.identity.principalId
      SESSION_SIGNING_KEY_ID: pinnedKeyUri
    }

var probes = [
  for kind in ['Startup', 'Readiness', 'Liveness']: {
    type: kind
    tcpSocket: { port: 8080 }
    periodSeconds: 5
    timeoutSeconds: 2
    failureThreshold: kind == 'Startup' ? 36 : 3
  }
]

resource app 'Microsoft.App/containerApps@2026-07-01' = {
  name: names.app
  location: location
  tags: tags
  identity: { type: 'SystemAssigned' }
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      // Bootstrap establishes the pull identity without exposing it to the sample image.
      identitySettings: [
        { identity: 'system', lifecycle: bootstrap ? 'None' : 'Main' }
      ]
      ingress: bootstrap
        ? null
        : {
            external: true
            targetPort: 8080
            allowInsecure: false
            transport: 'auto'
          }
      registries: bootstrap
        ? []
        : [
            { server: registry.properties.loginServer, identity: 'system' }
          ]
    }
    template: {
      scale: { minReplicas: 1, maxReplicas: 1 }
      containers: [
        {
          name: 'browseriq'
          image: bootstrap ? placeholder : '${registry.properties.loginServer}/browseriq@sha256:${containerImage}'
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: map(items(settings), setting => {
            name: setting.key
            value: setting.value
          })
          probes: bootstrap ? [] : probes
        }
      ]
    }
  }
}

module access './access.bicep' = {
  params: {
    principalId: app.identity.principalId
    registryName: registry.name
    storageName: storage.name
    vaultName: vault.name
    keyName: key.name
    relayName: relay.name
    tableName: devices.name
  }
}

resource hub 'Microsoft.SignalRService/webPubSub/hubs@2024-03-01' = if (!bootstrap) {
  parent: relay
  name: 'browseriqpreview'
  properties: {
    anonymousConnectPolicy: 'Deny'
    eventHandlers: [
      {
        urlTemplate: '${origin}/relay/events'
        userEventPattern: 'message'
        systemEvents: ['disconnected']
        auth: {
          type: 'ManagedIdentity'
          managedIdentity: { resource: 'api://${clients!.callbackAudience}' }
        }
      }
    ]
  }
  dependsOn: [access]
}

output registry string = registry.properties.loginServer
output apiOrigin string = origin
output relayEndpoint string = relayUrl
output signingKeyId string = bootstrap ? key.properties.keyUriWithVersion : pinnedKeyUri
