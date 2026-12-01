/**
 * Exercises pinned n8n pagination (requestWithAuthenticationPaginated) and the
 * pinned legacy HTTP client (executeLegacyRequest). HTTP is mocked with nock.
 * Expressions go through n8n-workflow's WorkflowExpression. Nothing here
 * replaces those functions.
 */
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import nock from 'nock';

const upstream = process.env.N8N_UPSTREAM;
if (!upstream) {
	throw new Error('N8N_UPSTREAM is required');
}

const { requestWithAuthenticationPaginated, applyPaginationRequestData } = await import(
	pathToFileURL(
		path.join(
			upstream,
			'packages/core/src/execution-engine/node-execution-context/utils/request-helpers/pagination.ts',
		),
	).href
);
const { executeLegacyRequest } = await import(
	pathToFileURL(path.join(upstream, 'packages/@n8n/backend-network/src/http/legacy-request.ts'))
		.href
);
const { Workflow } = await import(
	pathToFileURL(path.join(upstream, 'packages/workflow/dist/esm/index.js')).href
);

const HOST = 'http://203.0.113.10';
const logger = { debug() {}, info() {}, warn() {}, error() {} };

const node = {
	id: 'osi63-http',
	name: 'HTTP Request',
	type: 'n8n-nodes-base.httpRequest',
	typeVersion: 4.2,
	position: [0, 0],
	parameters: {},
};

const workflow = new Workflow({
	id: 'osi-63',
	name: 'osi-63-pagination',
	nodes: [node],
	connections: {},
	active: false,
	nodeTypes: {
		getByNameAndVersion() {
			return undefined;
		},
	},
	settings: { timezone: 'UTC' },
});

// Same branch as getRequestHelperFunctions: objects and "=" strings go through
// the real expression engine; plain values pass through.
function resolveValue(
	parameterValue,
	itemIndex,
	runIndex,
	executeData,
	additionalKeys = {},
	returnObjectAsString = false,
) {
	if (
		(typeof parameterValue === 'object' && parameterValue !== null) ||
		(typeof parameterValue === 'string' && parameterValue.charAt(0) === '=')
	) {
		return workflow.expression.getParameterValue(
			parameterValue,
			null,
			runIndex,
			itemIndex,
			node.name,
			[],
			'internal',
			additionalKeys,
			executeData,
			returnObjectAsString,
		);
	}
	return parameterValue;
}

function paginate(requestOptions, paginationOptions) {
	const context = {
		getExecutionCancelSignal() {
			return undefined;
		},
		getNode() {
			return node;
		},
		helpers: {
			request(options) {
				return executeLegacyRequest(options, undefined, logger);
			},
		},
	};
	return requestWithAuthenticationPaginated.call(
		context,
		requestOptions,
		0,
		paginationOptions,
		resolveValue,
		node,
	);
}

function requestFor(pathname) {
	return { method: 'GET', uri: `${HOST}${pathname}`, json: true, qs: {} };
}

function idsOf(responses) {
	return responses.flatMap((response) => response.body.items.map((item) => item.id));
}

function assertFullPageSet(ids) {
	assert.deepEqual(ids, [1, 2, 3, 4, 5, 6]);
}

// Matches HttpRequestV3 "other" completion when Never Error is off: keep going
// while the caller's completion expression is false, and also while the status
// is outside 2xx so the helper's manual error path runs.
const nextUrlContinue =
	'={{ !(!$response.body.next) || ($response.statusCode < 200 || $response.statusCode >= 300) }}';

function nextUrlPagination(extra = {}) {
	return {
		continue: nextUrlContinue,
		request: { url: '={{ $response.body.next }}' },
		requestInterval: 0,
		...extra,
	};
}

nock.disableNetConnect();

test('seccomp denies a raw TCP connect in this process', async () => {
	await assert.rejects(
		() =>
			new Promise((resolve, reject) => {
				const socket = net.connect({ host: '203.0.113.10', port: 9 });
				socket.setTimeout(500);
				socket.once('connect', () => {
					socket.destroy();
					resolve();
				});
				socket.once('timeout', () => {
					socket.destroy();
					reject(Object.assign(new Error('connect timed out'), { code: 'TIMEOUT' }));
				});
				socket.once('error', (error) => {
					socket.destroy();
					reject(error);
				});
			}),
		(error) => error && (error.code === 'EACCES' || error.code === 'EPERM'),
	);
});

test('next-page URL query keys are not copied back into qs', () => {
	const merged = applyPaginationRequestData(
		{
			uri: `${HOST}/items`,
			method: 'GET',
			qs: { cursor: 'old', keep: 'yes' },
		},
		{ url: `${HOST}/items?cursor=new` },
	);
	assert.equal(merged.uri, `${HOST}/items?cursor=new`);
	assert.equal(merged.qs.cursor, undefined);
	assert.equal(merged.qs.keep, 'yes');
});

test('next URL pagination collects three synthetic pages', async () => {
	nock.cleanAll();
	const scope = nock(HOST)
		.get('/items/1')
		.reply(200, { items: [{ id: 1 }, { id: 2 }], next: `${HOST}/items/2` })
		.get('/items/2')
		.reply(200, { items: [{ id: 3 }, { id: 4 }], next: `${HOST}/items/3` })
		.get('/items/3')
		.reply(200, { items: [{ id: 5 }, { id: 6 }], next: null });
	const responses = await paginate(requestFor('/items/1'), nextUrlPagination());
	assertFullPageSet(idsOf(responses));
	assert.equal(responses.length, 3);
	assert.equal(scope.isDone(), true);
});

test('query page parameter walks pages from $pageCount', async () => {
	nock.cleanAll();
	const scope = nock(HOST)
		.get('/items')
		.query({ page: '1' })
		.reply(200, { items: [{ id: 1 }, { id: 2 }] })
		.get('/items')
		.query({ page: '2' })
		.reply(200, { items: [{ id: 3 }, { id: 4 }] })
		.get('/items')
		.query({ page: '3' })
		.reply(200, { items: [{ id: 5 }, { id: 6 }] });
	const responses = await paginate(requestFor('/items'), {
		continue: '={{ $pageCount < 3 }}',
		request: { qs: { page: '={{ $pageCount + 1 }}' } },
		requestInterval: 0,
	});
	assertFullPageSet(idsOf(responses));
	assert.equal(scope.isDone(), true);
});

test('negative control: stopping after one page fails the full-set oracle', async () => {
	nock.cleanAll();
	nock(HOST)
		.get('/items/1')
		.reply(200, { items: [{ id: 1 }, { id: 2 }], next: `${HOST}/items/2` });
	const responses = await paginate(requestFor('/items/1'), nextUrlPagination({ maxRequests: 1 }));
	assert.equal(responses.length, 1);
	assert.throws(() => assertFullPageSet(idsOf(responses)));
});

test('500 while another page is still requested throws that status', async () => {
	nock.cleanAll();
	nock(HOST)
		.get('/items/1')
		.reply(200, { items: [{ id: 1 }], next: `${HOST}/items/2` })
		.get('/items/2')
		.reply(500, { message: 'broken' });
	await assert.rejects(
		() => paginate(requestFor('/items/1'), nextUrlPagination()),
		(error) => error.statusCode === 500 && String(error.message).includes('500'),
	);
});

test('429 while another page is still requested throws that status', async () => {
	nock.cleanAll();
	nock(HOST)
		.get('/items')
		.query({ page: '1' })
		.reply(200, { items: [{ id: 1 }] })
		.get('/items')
		.query({ page: '2' })
		.reply(429, { message: 'slow down' });
	await assert.rejects(
		() =>
			paginate(requestFor('/items'), {
				continue: '={{ $pageCount < 3 }}',
				request: { qs: { page: '={{ $pageCount + 1 }}' } },
				requestInterval: 0,
			}),
		(error) => error.statusCode === 429,
	);
});

test('a terminal 404 is kept and does not throw when continue is false', async () => {
	nock.cleanAll();
	const scope = nock(HOST)
		.get('/items/1')
		.reply(200, { items: [{ id: 1 }, { id: 2 }], next: `${HOST}/items/2` })
		.get('/items/2')
		.reply(404, { items: [], next: null });
	const responses = await paginate(requestFor('/items/1'), {
		continue: '={{ ![404].includes($response.statusCode) }}',
		request: { url: '={{ $response.body.next }}' },
		requestInterval: 0,
	});
	assert.equal(responses.length, 2);
	assert.equal(responses[1].statusCode, 404);
	assert.equal(scope.isDone(), true);
});

test('an unusable next URL fails inside the pinned helper', async () => {
	nock.cleanAll();
	nock(HOST).get('/items/1').reply(200, { items: [{ id: 1 }], next: 'not-a-url' });
	await assert.rejects(
		() => paginate(requestFor('/items/1'), nextUrlPagination()),
		(error) => error.type === 'invalid_url',
	);
});
