import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { PanelError } from './api';
import { respond, responses } from './respond';
import { isAgent, run, templateReader } from './actions';
import { approvedTemplates, templateVariables } from './templates';
import { recipientRoles, registeredRecipients } from './directory';
import { resumeWebhook } from './continuation';
import type {
	IWebhookFunctions,
	IWebhookResponseData,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';

const direct = ['send', 'sendAndWait', 'approval', 'form', 'choice', 'file', 'refresh', 'openPage'];
const sendOnly = { show: { operation: [...direct, 'broadcast', 'sendToRole'] } };
const rolePicker = {
	type: 'options' as const,
	default: '',
	noDataExpression: true,
	displayOptions: { show: { operation: ['sendToRole'] } },
};
const userOnly = { show: { operation: ['users'] } };
const singlePage = { show: { operation: ['users'], returnAll: [false] } };
const binaryOnly = { show: { operation: ['file'], fileSource: ['binary'] } };
const rawVariables = {
	displayName: 'Variables',
	name: 'variables',
	type: 'json' as const,
	required: true,
	default: '{}',
	description: 'Exact approved variable names with string values',
};
const toolOperations = [
	'send',
	'sendToRole',
	'teamReply',
	'approval',
	'choice',
	'form',
	'openPage',
	'templates',
	'panels',
];

export class Dashport implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Dashport',
		name: 'dashport',
		icon: { light: 'file:dashport.svg', dark: 'file:dashport.dark.svg' },
		group: ['transform'],
		version: [1, 1.1],
		defaultVersion: 1.1,
		defaults: { name: 'Dashport' },
		subtitle: '={{$parameter.operation}}',
		description: 'Send notifications and process verified device registrations and question replies',
		usableAsTool: true,
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				responseData: '',
				path: '={{ $nodeId }}',
				restartWebhook: true,
				isFullPath: true,
			},
		],
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{ name: 'dashportApi', required: true, displayOptions: { hide: { resource: ['success', 'error'] } } },
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				default: 'notification',
				options: [
					{ name: 'Error', value: 'error' },
					{ name: 'Notification', value: 'notification' },
					{ name: 'Panel', value: 'panel' },
					{ name: 'Panel Session', value: 'session' },
					{ name: 'Question', value: 'question' },
					{ name: 'Response', value: 'success' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'send',
				displayOptions: { show: { resource: ['notification'] } },
				options: [
					{
						name: 'Broadcast',
						value: 'broadcast',
						action: 'Broadcast a notification to selected users',
					},
					{ name: 'Open Page', value: 'openPage', action: 'Send a notification that opens a reviewed page' },
					{ name: 'Refresh Widget', value: 'refresh', action: 'Request a widget refresh' },
					{ name: 'Send File', value: 'file', action: 'Send a file from n8n or an approved HTTPS link' },
					{ name: 'Send Notification or Question', value: 'send', action: 'Send a notification or question' },
					{ name: 'Send to Role', value: 'sendToRole', action: 'Notify members of a fixed role' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'sendAndWait',
				displayOptions: { show: { resource: ['question'] } },
				options: [
					{ name: 'Get Team Reply', value: 'teamReply', action: 'Get the reply to a team question' },
					{ name: 'Request Form Input', value: 'form', action: 'Request a form response' },
					{
						name: 'Send and Wait for Response',
						value: 'sendAndWait',
						action: 'Send and wait for a response',
					},
					{
						name: 'Send Approval Request',
						value: 'approval',
						action: 'Request approval rejection or clarification',
					},
					{ name: 'Send Multiple Choice', value: 'choice', action: 'Ask the user to choose an option' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'templates',
				displayOptions: { show: { resource: ['panel'] } },
				options: [
					{ name: 'Get Panels and Widgets', value: 'panels', action: 'Get panels and refresh targets' },
					{ name: 'Get Users', value: 'users', action: 'Get eligible recipient ids' },
					{ name: 'List Approved Templates', value: 'templates', action: 'List approved templates' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'questions',
				displayOptions: { show: { resource: ['session'] } },
				options: [
					{ name: 'Claim Question Reply', value: 'claim', action: 'Claim a question reply once' },
					{ name: 'Confirm Device', value: 'confirm', action: 'Confirm a device registration' },
					{ name: 'List Pending Questions', value: 'questions', action: 'List pending questions' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'list',
				displayOptions: { show: { resource: ['success'] } },
				options: [
					{ name: 'Acknowledgement', value: 'ack', action: 'Return acknowledgement' },
					{ name: 'Authenticated Identity', value: 'identity', action: 'Return authenticated identity' },
					{
						name: 'Data From First Item',
						value: 'data',
						action: 'Return data from first item',
						description: 'Send the data field, including arrays or empty lists',
					},
					{ name: 'First Record', value: 'record', action: 'Return first record' },
					{ name: 'List of Records', value: 'list', action: 'Return list of records' },
				],
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'forbidden',
				displayOptions: { show: { resource: ['error'] } },
				options: [
					{ name: 'Forbidden (403)', value: 'forbidden', action: 'Return forbidden (403)' },
					{ name: 'Validation Failure (422)', value: 'validation', action: 'Return validation errors (422)' },
				],
			},
			{
				displayName: 'Question Type',
				name: 'questionType',
				type: 'options',
				default: 'any',
				required: true,
				noDataExpression: true,
				displayOptions: { show: { operation: ['sendAndWait'] } },
				options: [
					{ name: 'Any Question', value: 'any' },
					{ name: 'Approval', value: 'approval' },
					{ name: 'Form Input', value: 'form' },
					{ name: 'Multiple Choice', value: 'choice' },
					{ name: 'Text', value: 'text' },
					{ name: 'Yes or No', value: 'confirm' },
				],
				description: 'Filter approved templates and require this response type before sending',
			},
			{
				displayName: 'Delivery ID',
				name: 'deliveryId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { operation: ['teamReply'] } },
				description: 'The delivery ID returned by Send to Role. Use the same sender credential within 24 hours.',
			},
			{
				displayName: 'Approved Template Name or ID',
				name: 'templateId',
				type: 'options',
				default: '',
				required: true,
				typeOptions: {
					loadOptionsMethod: 'approvedTemplates',
					loadOptionsDependsOn: ['operation', 'questionType'],
				},
				displayOptions: sendOnly,
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				...rolePicker,
				displayName: 'Role Name or ID',
				name: 'recipientRole',
				required: true,
				typeOptions: { loadOptionsMethod: 'recipientRoles' },
				description:
					'Choose a fixed team or UI role. Dashport checks membership and connected devices at delivery time.',
			},
			{
				displayName: 'Recipient',
				name: 'recipientMode',
				type: 'options',
				default: 'subject',
				required: true,
				noDataExpression: true,
				displayOptions: { show: { operation: direct } },
				options: [
					{ name: 'Customer Subject', value: 'subject' },
					{ name: 'Recipient ID', value: 'id' },
				],
			},
			{
				displayName: 'Recipient Name or ID',
				name: 'recipientId',
				type: 'options',
				default: '',
				required: true,
				typeOptions: { loadOptionsMethod: 'registeredRecipients' },
				displayOptions: { show: { operation: direct, recipientMode: ['id'], '@version': [1.1] } },
				description:
					'Shows up to 500 eligible IDs from Get Users. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Recipient ID',
				name: 'recipientId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { operation: direct, recipientMode: ['id'], '@version': [1] } },
			},
			{
				displayName: 'Subject',
				name: 'subject',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { operation: direct, recipientMode: ['subject'] } },
			},
			{
				displayName: 'Additional Options',
				name: 'recipientOptions',
				type: 'collection',
				default: {},
				placeholder: 'Add Option',
				displayOptions: { show: { operation: direct, recipientMode: ['subject'] } },
				options: [{ displayName: 'Tenant', name: 'tenant', type: 'string', default: '' }],
			},
			{
				displayName: 'File Source',
				name: 'fileSource',
				required: true,
				type: 'options',
				noDataExpression: true,
				default: 'url',
				displayOptions: { show: { operation: ['file'] } },
				options: [
					{ name: 'HTTPS URL', value: 'url' },
					{ name: 'Input Binary File', value: 'binary' },
				],
			},
			{
				displayName: 'File URL',
				name: 'fileUrl',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { operation: ['file'], fileSource: ['url'] } },
				description: 'HTTPS file link on the approved origin. Use a short-lived URL.',
			},
			{
				displayName: 'Input Binary Field',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				required: true,
				displayOptions: binaryOnly,
				description: 'The name of the input field containing the file to share',
			},
			{
				displayName: 'File Lifetime (Minutes)',
				name: 'fileMinutes',
				type: 'number',
				default: 60,
				required: true,
				typeOptions: { minValue: 1, maxValue: 1440 },
				displayOptions: binaryOnly,
				description: 'How long the signed download and pending file remain available',
			},
			{
				displayName:
					'Approve the public n8n HTTPS origin in the file template. Keep binary data for the full lifetime. Anyone with the signed link can download the file until it expires.',
				name: 'fileNotice',
				type: 'notice',
				default: '',
				displayOptions: binaryOnly,
			},
			{
				displayName: 'Recipient Names or IDs',
				name: 'recipients',
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'registeredRecipients' },
				default: [],
				required: true,
				displayOptions: { show: { operation: ['broadcast'], '@version': [1.1] } },
				description:
					'Select 1–30 distinct recipients. Shows up to 500 eligible IDs from Get Users. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Recipient IDs',
				name: 'recipients',
				type: 'json',
				default: '[]',
				required: true,
				displayOptions: { show: { operation: ['broadcast'], '@version': [1] } },
				description:
					'JSON array of 1–30 unique recipient IDs from Get Users. Only plain notifications can be broadcast.',
			},
			{
				displayName: 'Timeout (Minutes)',
				name: 'waitMinutes',
				type: 'number',
				default: 60,
				required: true,
				typeOptions: { minValue: 1, maxValue: 1440 },
				displayOptions: { show: { operation: ['sendAndWait'] } },
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				displayOptions: userOnly,
				description: 'Whether to return all results or only up to a given limit',
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				description: 'Max number of results to return',
				default: 50,
				required: true,
				typeOptions: { minValue: 1, maxValue: 100 },
				displayOptions: singlePage,
			},
			{
				displayName: 'Additional Options',
				name: 'pageOptions',
				type: 'collection',
				default: {},
				placeholder: 'Add Option',
				displayOptions: singlePage,
				options: [
					{
						displayName: 'Cursor',
						name: 'cursor',
						type: 'string',
						default: '',
						description: 'Next cursor from the previous page of users',
					},
				],
			},
			{
				displayName: 'Include Conversation',
				name: 'includeConversation',
				required: true,
				type: 'boolean',
				noDataExpression: true,
				default: false,
				displayOptions: { show: { operation: ['sendToRole', 'send', 'sendAndWait', 'approval', 'choice', 'form'] } },
				description: 'Whether to include earlier messages above the answer field of a question',
			},
			{
				displayName: 'Conversation',
				name: 'conversation',
				type: 'json',
				required: true,
				default: '[]',
				displayOptions: { show: { operation: ['sendToRole', 'send', 'sendAndWait', 'approval', 'choice', 'form'], includeConversation: [true] } },
				description: 'Up to 20 messages in chronological order. Each has role (user or assistant) and content (up to 2000 characters).',
			},
			{
				displayName: 'Request ID',
				name: 'requestId',
				type: 'string',
				default: '={{$execution.id + "_" + $itemIndex}}',
				required: true,
				displayOptions: { show: { ...sendOnly.show, '@version': [1] } },
				description: 'Use a stable business event ID to deduplicate across executions and correlate replies',
			},
			{
				displayName: 'Delivery Options',
				name: 'deliveryOptions',
				type: 'collection',
				default: {},
				placeholder: 'Add Option',
				displayOptions: { show: { ...sendOnly.show, '@version': [1.1] } },
				options: [
					{
						displayName: 'Request ID',
						name: 'requestId',
						type: 'string',
						default: '',
						placeholder: 'Automatic',
						description:
							'Leave empty for an ID per execution, node, run and item. Use a stable business event ID to deduplicate across executions.',
					},
				],
			},
			{
				displayName: 'Set Variables',
				name: 'variableMode',
				required: true,
				type: 'options',
				noDataExpression: true,
				default: 'fields',
				displayOptions: { show: { ...sendOnly.show, '@version': [1.1] } },
				options: [
					{ name: 'Using Fields Below', value: 'fields' },
					{ name: 'Using JSON', value: 'json' },
				],
			},
			{
				displayName: 'Variables',
				name: 'variableFields',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Variable',
				default: {},
				displayOptions: { show: { ...sendOnly.show, '@version': [1.1], variableMode: ['fields'] } },
				options: [
					{
						name: 'values',
						displayName: 'Variable',
						values: [
							{
								displayName: 'Variable Name or ID',
								name: 'name',
								type: 'options',
								default: '',
								required: true,
								typeOptions: { loadOptionsMethod: 'templateVariables', loadOptionsDependsOn: ['templateId'] },
								description:
									'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
							},
							{ displayName: 'Value', name: 'value', type: 'string', default: '', required: true },
						],
					},
				],
			},
			{
				...rawVariables,
				displayOptions: { show: { ...sendOnly.show, '@version': [1] } },
			},
			{
				...rawVariables,
				displayOptions: { show: { ...sendOnly.show, '@version': [1.1], variableMode: ['json'] } },
			},
			{
				displayName:
					'Connect directly to an authenticated Dashport Trigger. Use GET for questions and POST for registration or replies.',
				name: 'triggerNotice',
				type: 'notice',
				default: '',
				displayOptions: { show: { operation: ['confirm', 'claim', 'questions'] } },
			},
		],
	};

	methods = {
		loadOptions: { approvedTemplates, recipientRoles, registeredRecipients, templateVariables },
	};

	constructor() {
		// The AI picker must not offer webhook replies, recipient lists, file links,
		// registration or a suspension of the agent's own execution.
		const properties = this.description.properties.flatMap((property) => {
			const operations = property.displayOptions?.show?.operation;
			if (operations && !operations.some((value) => toolOperations.includes(String(value)))) return [];
			if (property.name === 'templateId') {
				// Keep the agent's audience and notification template under workflow control.
				return [
					{ ...property, displayOptions: { show: { operation: direct } } },
					{ ...property, ...rolePicker, description: 'Select a fixed, approved notification or team question for this role' },
				];
			}
			if (!property.options || !['resource', 'operation'].includes(property.name)) return [property];
			const permitted = property.name === 'resource' ? ['notification', 'panel', 'question'] : toolOperations;
			const options = property.options.filter(
				(option) => 'value' in option && permitted.includes(String(option.value)),
			);
			if (!options.length) return [];
			const first = options[0];
			return [
				{
					...property,
					options,
					default: permitted.includes(String(property.default))
						? property.default
						: 'value' in first
							? first.value
							: '',
				},
			];
		});
		const replacements = {
			description:
				'Send a notification or question, get a team reply, or inspect approved templates and panel targets',
			properties,
			webhooks: [],
		};
		this.description.usableAsTool = { replacements };
	}

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		return await resumeWebhook(this);
	}

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const op = String(this.getNodeParameter('operation', 0));
		// n8n selects signed waiting webhooks by the literal operation name.
		const wait = op === 'sendAndWait';
		if (isAgent(this) && (wait || !toolOperations.includes(op))) {
			throw new NodeOperationError(
				this.getNode(),
				'Use a fixed role notification, individual question, notification, page or template/panel lookup as an AI tool',
			);
		}
		if (responses.includes(op)) return await respond(this);
		if (wait && this.getNode().executeOnce) {
			throw new NodeOperationError(
				this.getNode(),
				'Turn off Execute Once so n8n can persist the timeout result',
			);
		}
		if ((wait || op === 'broadcast' || op === 'sendToRole') && this.getInputData().length !== 1) {
			throw new NodeOperationError(
				this.getNode(),
				'Use one input per role send, broadcast or waiting execution',
			);
		}
		const templates = templateReader(this);
		const results: INodeExecutionData[] = [];
		for (const [index, item] of this.getInputData().entries()) {
			try {
				results.push({
					json: await run(this, index, item.json, templates),
					pairedItem: { item: index },
				});
			} catch (error) {
				const message = error instanceof Error ? error.message : 'Dashport operation failed';
				if (!this.continueOnFail()) {
					const operation = this.getNodeParameter('operation', index);
					if (error instanceof PanelError && ['confirm', 'questions', 'claim'].includes(String(operation))) {
						await this.sendResponse({
							statusCode: error.status,
							body: { error: { code: 'request_rejected' } },
							headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
						});
					}
					throw new NodeOperationError(this.getNode(), message, { itemIndex: index });
				}
				results.push({ json: { error: message }, pairedItem: { item: index } });
			}
		}
		return [results];
	}
}
