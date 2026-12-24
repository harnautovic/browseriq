targetScope = 'subscription'

import { ResourceNames, ClientSettings } from './azure/pilot.bicep'

param location string
param resourceGroupName string
param names ResourceNames
param environmentName string
param sessionId string
param deployedBy string
param createdAt string

@description('UTC expiry for the initial P-256 key, in Unix seconds.')
@minValue(1)
param keyExpiresAt int

@description('Explicitly select bootstrap, or supply the 64 lowercase hex digits of the approved ACR image digest.')
param containerImage string
param clients ClientSettings?

var tags = {
  'app-onboard-skill': 'true'
  'app-onboard-session-id': sessionId
  'created-at': createdAt
  environment: environmentName
  'deployed-by': deployedBy
}

resource group 'Microsoft.Resources/resourceGroups@2025-04-01' = {
  name: resourceGroupName
  location: location
  tags: tags
}

module pilot './azure/pilot.bicep' = {
  scope: group
  params: {
    names: names
    tags: tags
    containerImage: containerImage
    clients: clients
    keyExpiresAt: keyExpiresAt
  }
}

output registry string = pilot.outputs.registry
output apiOrigin string = pilot.outputs.apiOrigin
output relayEndpoint string = pilot.outputs.relayEndpoint
output signingKeyId string = pilot.outputs.signingKeyId
