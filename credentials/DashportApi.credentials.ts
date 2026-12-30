import type {
	ICredentialTestRequest,
	IAuthenticateGeneric,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class DashportApi implements ICredentialType {
	name = 'dashportApi';
	displayName = 'Dashport Sender API';
	icon = {
		light: 'file:../nodes/Dashport/dashport.svg',
		dark: 'file:../nodes/Dashport/dashport.dark.svg',
	} as const;
	documentationUrl = 'https://github.com/behlulbozal/n8n-nodes-dashport#credentials';
	properties: INodeProperties[] = [
		{
			displayName: 'Dashport Origin',
			name: 'origin',
			type: 'string',
			required: true,
			default: 'https://dashport.org',
			noDataExpression: true,
			description: 'HTTPS origin of the Dashport platform that issued the sender key',
		},
		{
			displayName: 'Sender Key',
			name: 'apiKey',
			type: 'string',
			required: true,
			typeOptions: { password: true },
			default: '',
			noDataExpression: true,
			description: 'Create an environment-specific dp_push_ key under Notifications in the web console',
		},
	];
	test: ICredentialTestRequest = {
		request: {
			method: 'GET',
			url: '={{ /^https:\\/\\/[a-z0-9.-]+(:[0-9]+)?\\/?$/i.test($credentials.origin) ? $credentials.origin.replace(/\\/$/, "") + "/api/v1/push/templates" : "" }}',
			disableFollowRedirect: true,
		},
	};
	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};
}
