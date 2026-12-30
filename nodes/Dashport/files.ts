import { NodeOperationError, UserError, type IDataObject, type IExecuteFunctions } from 'n8n-workflow';

function approvedUrl(value: unknown, origin: unknown) {
	if (typeof value !== 'string' || value.length > 2048 || /[^\x21-\x7e]/.test(value)) {
		throw new UserError('Use an HTTPS file URL up to 2048 characters. Encode non-ASCII characters.');
	}
	const parts = /^https:\/\/([a-zA-Z0-9.-]+)(?::[1-9][0-9]{0,4})?(?:[/?][^\s#\\]*)?$/.exec(value);
	if (
		!parts ||
		parts[1].split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)) ||
		!URL.canParse(value)
	) {
		throw new UserError('Use an HTTPS link without spaces, credentials or fragments');
	}
	const url = new URL(value);
	if (url.hostname !== parts[1].toLowerCase() || url.origin !== origin) {
		throw new UserError(
			'The download must use the approved file origin. For binary input, approve the public n8n HTTPS origin.',
		);
	}
	return value;
}

export function filePayload(ctx: IExecuteFunctions, index: number, origin: unknown): IDataObject {
	const source = ctx.getNodeParameter('fileSource', index, 'url');
	if (source === 'url') return { file_url: approvedUrl(ctx.getNodeParameter('fileUrl', index), origin) };
	if (source !== 'binary') throw new UserError('Choose an HTTPS link or n8n binary data');
	const name = String(ctx.getNodeParameter('binaryPropertyName', index, 'data')).trim();
	const minutes = Number(ctx.getNodeParameter('fileMinutes', index, 60));
	if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
		throw new UserError('Choose a file lifetime between 1 and 1440 minutes');
	if (!name) throw new UserError('Choose the input binary field containing the file');
	const binary = ctx.helpers.assertBinaryData(index, name);
	if (!binary.id || typeof ctx.helpers.createBinarySignedUrl !== 'function') {
		throw new UserError(
			'Use persistent n8n binary storage with signed download support, or provide an HTTPS file URL',
		);
	}
	let address: string;
	try {
		// The file stays in n8n. Only n8n issues the time-limited download token.
		address = ctx.helpers.createBinarySignedUrl(binary, minutes + 'm');
	} catch {
		throw new NodeOperationError(
			ctx.getNode(),
			'n8n could not sign this file. Check binary storage or provide an HTTPS file URL.',
		);
	}
	return { file_url: approvedUrl(address, origin), wait_minutes: minutes };
}
