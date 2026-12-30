import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { PanelError, request } from './api';
import { respond, responses } from './respond';
import { run, templateTypes } from './actions';
import { resumeWebhook } from './continuation';
import type {
	IWebhookFunctions,
	IWebhookResponseData,
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';

const direct = ['send', 'sendAndWait', 'approval', 'form', 'choice', 'file', 'refresh', 'openPage'];
const sendOnly = { show: { operation: [...direct, 'broadcast'] } };
const userOnly = { show: { operation: ['users'] } };
const toolOperations = ['send', 'approval', 'choice', 'form', 'openPage', 'templates', 'panels'];

export class Dashport implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Dashport',
		name: 'dashport',
		icon: { light: 'file:dashport.svg', dark: 'file:dashport.dark.svg' },
		group: ['transform'],
		version: 1,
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
					{ name: 'Broadcast', value: 'broadcast', action: 'Notify selected users' },
					{ name: 'Open Page', value: 'openPage', action: 'Send a notification that opens a reviewed page' },
					{ name: 'Refresh Widget', value: 'refresh', action: 'Request a widget refresh' },
					{ name: 'Send File', value: 'file', action: 'Send a file link on an approved origin' },
					{ name: 'Send Notification or Question', value: 'send', action: 'Send a notification or question' },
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
					{ name: 'Request Form Input', value: 'form', action: 'Request a form response' },
					{
						name: 'Send Approval Request',
						value: 'approval',
						action: 'Request approval rejection or clarification',
					},
					{ name: 'Send Multiple Choice', value: 'choice', action: 'Ask the user to choose an option' },
					{
						name: 'Send and Wait for Response',
						value: 'sendAndWait',
						action: 'Send and wait for a response',
					},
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
					{ name: 'Get Published Targets', value: 'panels', action: 'Get published panels and targets' },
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
				displayName: 'Approved Template Name or ID',
				name: 'templateId',
				type: 'options',
				default: '',
				required: true,
				typeOptions: { loadOptionsMethod: 'approvedTemplates', loadOptionsDependsOn: ['operation'] },
				displayOptions: sendOnly,
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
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
				displayName: 'Recipient ID',
				name: 'recipientId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { operation: direct, recipientMode: ['id'] } },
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
				displayName: 'File URL',
				name: 'fileUrl',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { operation: ['file'] } },
				description: 'HTTPS file link on the approved origin. Use a short-lived URL.',
			},
			{
				displayName: 'Recipient IDs',
				name: 'recipients',
				type: 'json',
				default: '[]',
				required: true,
				displayOptions: { show: { operation: ['broadcast'] } },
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
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				description: 'Max number of results to return',
				default: 50,
				required: true,
				typeOptions: { minValue: 1, maxValue: 100 },
				displayOptions: userOnly,
			},
			{
				displayName: 'Additional Options',
				name: 'pageOptions',
				type: 'collection',
				default: {},
				placeholder: 'Add Option',
				displayOptions: userOnly,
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
				displayName: 'Request ID',
				name: 'requestId',
				type: 'string',
				default: '={{$execution.id + "_" + $itemIndex}}',
				required: true,
				displayOptions: sendOnly,
				description: 'Use a stable business event ID to deduplicate across executions and correlate replies',
			},
			{
				displayName: 'Variables',
				name: 'variables',
				type: 'json',
				required: true,
				default: '{}',
				displayOptions: sendOnly,
				description: 'Exact approved variable names with string values',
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
		loadOptions: {
			async approvedTemplates(this: ILoadOptionsFunctions) {
				const { data } = await request(this, 'templates');
				if (!Array.isArray(data)) throw new NodeOperationError(this.getNode(), 'Invalid template list');
				const types = templateTypes[String(this.getCurrentNodeParameter('operation'))];
				return (data as IDataObject[])
					.filter((row) => !types || types.includes(row.answer_type as string | null))
					.map((template) => ({
						name: `${template.title} · ${template.name} v${template.revision} (${template.answer_type ?? 'notification'})`,
						value: String(template.id),
						description: String(template.body),
					}));
			},
		},
	};

	constructor() {
		// The AI picker must not offer webhook replies, bulk sends, file links,
		// registration or a suspension of the agent's own execution.
		const properties = this.description.properties.flatMap((property) => {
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
				'Send an approved notification or question to one recipient or inspect approved templates and panel targets',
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
		if (this.getNode().type.endsWith('Tool') && !toolOperations.includes(op)) {
			throw new NodeOperationError(
				this.getNode(),
				'Use a single-recipient question, notification, page or template/panel lookup as an AI tool',
			);
		}
		if (responses.includes(op)) return await respond(this);
		if (op === 'sendAndWait' && this.getNode().executeOnce) {
			throw new NodeOperationError(
				this.getNode(),
				'Turn off Execute Once so n8n can persist the timeout result',
			);
		}
		if (['sendAndWait', 'broadcast'].includes(op) && this.getInputData().length !== 1) {
			throw new NodeOperationError(this.getNode(), 'Use one input per broadcast or waiting execution');
		}
		const results: INodeExecutionData[] = [];
		for (const [index, item] of this.getInputData().entries()) {
			try {
				results.push({ json: await run(this, index, item.json), pairedItem: { item: index } });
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
