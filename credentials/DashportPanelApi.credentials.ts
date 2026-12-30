import { timingSafeEqual } from 'node:crypto';
import { UserError } from 'n8n-workflow';
import type { ICredentialType, INodeProperties, ICredentialTestFunction, IDataObject } from 'n8n-workflow';

export function authenticate(credentials: IDataObject, authorization: string): IDataObject | null {
	const extra = credentials.accountTokens ? JSON.parse(String(credentials.accountTokens)) : [];
	if (!Array.isArray(extra)) throw new UserError('Invalid accounts');
	const seen = new Set<string>();
	const received = Buffer.from(authorization);
	let identity = null;
	for (const user of [credentials, ...extra]) {
		const { subject, tenant, token } = user;
		if (
			typeof token !== 'string' ||
			token.length < 32 ||
			token.length > 1024 ||
			!/^[A-Za-z0-9._~+/-]+=*$/.test(token) ||
			/^dp_(push|mcp)_/.test(token) ||
			seen.has(token) ||
			typeof subject !== 'string' ||
			!subject.trim() ||
			subject.length > 128 ||
			(tenant != null && (typeof tenant !== 'string' || tenant.length > 128))
		) {
			throw new UserError('Invalid panel credentials');
		}
		seen.add(token);
		const expected = Buffer.from('Bearer ' + token);
		if (expected.length === received.length && timingSafeEqual(expected, received)) {
			identity = { subject: subject.trim(), tenant: tenant?.trim() || null, permissions: {} };
		}
	}
	return identity;
}

export class DashportPanelApi implements ICredentialType {
	name = 'dashportPanelApi';
	displayName = 'Dashport Panel Access API';
	icon = {
		light: 'file:../nodes/Dashport/dashport.svg',
		dark: 'file:../nodes/Dashport/dashport.dark.svg',
	} as const;
	documentationUrl = 'https://github.com/behlulbozal/n8n-nodes-dashport#credentials';
	test: ICredentialTestFunction = async (credentials) => {
		try {
			const input = credentials.data as IDataObject;
			if (authenticate(input, 'Bearer ' + input.token))
				return { status: 'OK', message: 'Panel account configuration is valid' };
		} catch {
			return { status: 'Error', message: 'Check the account IDs, unique tokens and additional account JSON' };
		}
		return { status: 'Error', message: 'Panel token did not match an account' };
	};
	properties: INodeProperties[] = [
		{
			displayName: 'Panel Token',
			name: 'token',
			type: 'string',
			required: true,
			typeOptions: { password: true },
			default: '',
			noDataExpression: true,
			description:
				'Random per-user token (32+ characters) assigned as a backend credential in Dashport. Never use a sender or MCP key.',
		},
		{
			displayName: 'Subject',
			name: 'subject',
			type: 'string',
			default: '',
			required: true,
			noDataExpression: true,
			description: 'Stable customer ID for this token',
		},
		{
			displayName: 'Tenant',
			name: 'tenant',
			type: 'string',
			default: '',
			noDataExpression: true,
			description: 'Customer tenant ID, if applicable',
		},
		{
			displayName: 'Additional Accounts (JSON)',
			name: 'accountTokens',
			type: 'string',
			default: '',
			typeOptions: { password: true },
			noDataExpression: true,
			description:
				'Optional array of additional users, each with a unique token, subject and optional tenant',
		},
	];
}
