import {
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeExecutionData,
} from 'n8n-workflow';

export const responses = ['list', 'record', 'data', 'ack', 'identity', 'forbidden', 'validation'];

export async function respond(ctx: IExecuteFunctions): Promise<INodeExecutionData[][]> {
	const items = ctx.getInputData();
	const first = items[0].json;
	let statusCode = 200;
	let body: IDataObject;
	switch (ctx.getNodeParameter('operation', 0)) {
		case 'list':
			body = { data: items.map((item) => item.json) };
			break;
		case 'record':
			body = { data: first };
			break;
		case 'data':
			body = { data: first.data };
			break;
		case 'ack':
			body = { data: { ok: true } };
			break;
		case 'identity':
			body = { data: first.identity };
			break;
		case 'forbidden':
			statusCode = 403;
			body = { error: { code: 'forbidden' } };
			break;
		case 'validation':
			statusCode = 422;
			body = { errors: first.errors };
			break;
		default:
			throw new NodeOperationError(ctx.getNode(), 'Invalid response mode');
	}
	if (
		Object.values(body).some((value) => value == null) ||
		Buffer.byteLength(JSON.stringify(body)) > 2097152
	) {
		throw new NodeOperationError(ctx.getNode(), 'Missing response field or response above 2 MiB');
	}
	await ctx.sendResponse({
		statusCode,
		body,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
	});
	return [items];
}
