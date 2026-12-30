import { authenticate } from '../../credentials/DashportPanelApi.credentials';
import {
	NodeConnectionTypes,
	type IDataObject,
	type INodeType,
	type INodeTypeDescription,
	type IHookFunctions,
	NodeOperationError,
	type IWebhookFunctions,
	type IWebhookResponseData,
} from 'n8n-workflow';

export class DashportTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Dashport Trigger',
		name: 'dashportTrigger',
		icon: { light: 'file:dashport.svg', dark: 'file:dashport.dark.svg' },
		group: ['trigger'],
		version: 1,
		defaults: { name: 'Dashport Trigger' },
		description: 'Receive a direct HTTPS request from a Dashport panel',
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		supportsCORS: true,
		subtitle: '={{$parameter.httpMethod + " /" + $parameter.path}}',
		credentials: [
			{ name: 'dashportPanelApi', required: true, displayOptions: { show: { authentication: ['bearer'] } } },
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: '={{$parameter.httpMethod}}',
				path: '={{$parameter.path}}',
				isFullPath: true,
				responseMode: 'responseNode',
			},
		],
		properties: [
			{
				displayName: 'HTTP Method',
				name: 'httpMethod',
				required: true,
				type: 'options',
				default: 'GET',
				options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ name: value, value })),
				noDataExpression: true,
			},
			{
				displayName: 'Path',
				name: 'path',
				type: 'string',
				default: 'dashport-items',
				required: true,
				noDataExpression: true,
				description: 'Unique path below the n8n webhook prefix',
			},
			{
				displayName: 'Authentication',
				name: 'authentication',
				type: 'options',
				options: [
					{ name: 'Panel Token', value: 'bearer' },
					{ name: 'Public', value: 'public' },
				],
				default: 'bearer',
				noDataExpression: true,
			},
			{
				displayName: 'Anyone can call this endpoint. Use only for intentionally public data.',
				name: 'warning',
				type: 'notice',
				default: '',
				displayOptions: { show: { authentication: ['public'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				default: {},
				placeholder: 'Add Option',
				options: [
					{
						displayName: 'Allowed Origins (CORS)',
						name: 'allowedOrigins',
						type: 'string',
						default: 'https://dashport.org',
						noDataExpression: true,
						description:
							'Comma-separated Dashport web origins. Defaults to https://dashport.org. Native requests have no Origin.',
					},
				],
			},
			{
				displayName: 'Finish each branch with Dashport → Response. Paste the Production URL into Dashport.',
				name: 'instructions',
				type: 'notice',
				default: '',
			},
		],
	};

	// The panel calls a local n8n route. There is no remote subscription.
	// Track the configured route across activations and reject unsafe paths.
	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions) {
				const route = this.getNodeParameter('httpMethod') + ' ' + this.getNodeParameter('path');
				return this.getWorkflowStaticData('node').dashportRoute === route;
			},
			async create(this: IHookFunctions) {
				const path = String(this.getNodeParameter('path'));
				if (!/^[a-zA-Z0-9_-]+(?:\/:?[a-zA-Z0-9_-]+)*$/.test(path)) {
					throw new NodeOperationError(
						this.getNode(),
						'Use a relative webhook path, for example dashport-items',
					);
				}
				this.getWorkflowStaticData('node').dashportRoute = this.getNodeParameter('httpMethod') + ' ' + path;
				return true;
			},
			async delete(this: IHookFunctions) {
				delete this.getWorkflowStaticData('node').dashportRoute;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const response = this.getResponseObject();
		response.setHeader('Cache-Control', 'no-store');
		const fail = (status: number, code: string) => {
			response.status(status).json({ error: { code } });
			return { noWebhookResponse: true };
		};
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const allowed = String(options.allowedOrigins || 'https://dashport.org')
			.split(',')
			.map((v) => v.trim());
		if (request.headers.origin && !allowed.includes(request.headers.origin))
			return fail(403, 'origin_denied');
		let identity = null;
		if (this.getNodeParameter('authentication') !== 'public') {
			try {
				identity = authenticate(
					await this.getCredentials('dashportPanelApi'),
					request.headers.authorization ?? '',
				);
			} catch {
				return fail(503, 'panel_credentials_invalid');
			}
			if (!identity) return fail(401, 'authentication_required');
		}
		const body = request.body ?? {};
		if (
			request.method !== 'GET' &&
			request.method !== 'DELETE' &&
			!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')
		) {
			return fail(415, 'json_required');
		}
		if (typeof body !== 'object' || Array.isArray(body) || Buffer.isBuffer(body))
			return fail(400, 'object_required');
		if (Buffer.byteLength(JSON.stringify(body)) > 1048576) return fail(413, 'request_too_large');
		// Never merge client-controlled values into the verified identity or return request headers.
		return {
			workflowData: [
				[
					{
						json: {
							method: request.method,
							identity,
							query: this.getQueryData(),
							params: this.getParamsData(),
							body,
						},
					},
				],
			],
		};
	}
}
