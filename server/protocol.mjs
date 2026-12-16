// The Model Context Protocol over standard input and output: one JSON-RPC
// message per line, read from the input and written to the output. It is
// written out by hand so that the server needs nothing but Node to run.
//
// Both generations of the protocol are served, and which one a request
// belongs to is read from the request itself:
//
//   - 2025-11-25 and earlier: the client opens with `initialize`, and its
//     requests carry no version of their own;
//   - 2026-07-28: there is no opening, and every request names its protocol
//     version in `params._meta`.
//
// Only tools are offered: no resources, no prompts, and nothing is ever asked
// of the client.

import { createInterface } from 'node:readline';

import { checkArguments } from './schema.mjs';

/** The version served to requests that carry their own. */
export const MODERN_VERSION = '2026-07-28';
/** The versions that open with `initialize`, newest first. */
export const HANDSHAKE_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07'];

const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const SERVER_INFO_KEY = 'io.modelcontextprotocol/serverInfo';
const SUBSCRIPTION_KEY = 'io.modelcontextprotocol/subscriptionId';

const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
const UNSUPPORTED_VERSION = -32022;

/** A request that is answered with a JSON-RPC error. */
class Refusal extends Error {
    constructor(code, message, data) {
        super(message);
        this.code = code;
        this.data = data;
    }
}

/** What a handler returns for a request that stays open and gets no answer yet. */
const HELD = Symbol('held');

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const isID = value => typeof value === 'string' || typeof value === 'number';
const failed = text => ({ content: [{ type: 'text', text }], isError: true });

/**
 * Serves until the input closes.
 *
 * A tool is `{ name, title, description, inputSchema, annotations, run }`.
 * `run` gets the checked arguments and returns the result of the call,
 * `{ content, isError? }`.
 *
 * @param {{
 *   input: import('node:stream').Readable,
 *   output: import('node:stream').Writable,
 *   log: (line: string) => void,
 *   serverInfo: { name: string, version: string, title?: string, websiteUrl?: string },
 *   instructions: string,
 *   tools: Array<{ name: string, inputSchema: object, run: (args: object) => Promise<object> }>
 * }} options
 * @returns {{ closed: Promise<void> }} `closed` settles once everything is answered.
 */
export function serve({ input, output, log, serverInfo, instructions, tools }) {
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    const listed = tools.map(({ run, ...described }) => described);
    const capabilities = { tools: {} };
    const stamp = { [SERVER_INFO_KEY]: serverInfo };

    /** Requests being worked on, by id, so that a cancelled one stays unanswered. */
    const running = new Map();
    /** The ids of the `subscriptions/listen` requests that are open. */
    const subscriptions = new Set();
    /** Lines whose answers are not written yet. */
    const unfinished = new Set();

    let outputGone = false;
    output.on('error', error => {
        outputGone = true;
        log(`cannot write to the client any more: ${error.message}`);
    });
    const write = message => {
        // JSON.stringify never puts a line break in its output, so this is one line.
        if (!outputGone) output.write(JSON.stringify(message) + '\n');
    };

    // --- reading -------------------------------------------------------------

    async function readLine(line) {
        const text = line.trim();
        if (text === '') return;
        let message;
        try {
            message = JSON.parse(text);
        } catch {
            log('skipped a line that is not JSON');
            return;
        }
        if (Array.isArray(message)) {
            // A batch, which 2025-03-26 allowed: one array back, if anything.
            const answers = (await Promise.all(message.map(answer))).filter(Boolean);
            if (answers.length > 0) write(answers);
            return;
        }
        const reply = await answer(message);
        if (reply) write(reply);
    }

    /** The response to one message, or nothing when it gets none. */
    async function answer(message) {
        if (!isObject(message)) {
            log('skipped a message that is not an object');
            return undefined;
        }
        const { id, method, params } = message;
        if (typeof method !== 'string') {
            if (isID(id) && !('result' in message) && !('error' in message)) {
                return { jsonrpc: '2.0', id, error: { code: INVALID_REQUEST, message: 'Invalid request: it names no method' } };
            }
            log('skipped a message that is not a request');
            return undefined;
        }
        if (!isID(id)) {
            notified(method, params);
            return undefined;
        }

        const state = { cancelled: false };
        running.set(id, state);
        try {
            const result = await handle(id, method, isObject(params) ? params : {});
            if (state.cancelled || result === HELD) return undefined;
            return { jsonrpc: '2.0', id, result };
        } catch (error) {
            if (state.cancelled) return undefined;
            if (error instanceof Refusal) {
                const body = { code: error.code, message: error.message };
                if (error.data !== undefined) body.data = error.data;
                return { jsonrpc: '2.0', id, error: body };
            }
            log(`${method} failed unexpectedly: ${error?.stack ?? error}`);
            return { jsonrpc: '2.0', id, error: { code: INTERNAL_ERROR, message: 'Internal error' } };
        } finally {
            running.delete(id);
        }
    }

    function notified(method, params) {
        // The only notification that changes anything is a cancellation.
        if (method !== 'notifications/cancelled' || !isObject(params)) return;
        const state = running.get(params.requestId);
        if (state) state.cancelled = true;
        subscriptions.delete(params.requestId);
    }

    // --- answering -----------------------------------------------------------

    function handle(id, method, params) {
        if (method === 'initialize') return initialize(params);
        const version = isObject(params._meta) ? params._meta[VERSION_KEY] : undefined;
        return version === undefined ? handleWithoutVersion(method, params) : handleWithVersion(id, method, params, version);
    }

    /** The opening of 2025-11-25 and earlier. */
    function initialize(params) {
        const asked = params.protocolVersion;
        return {
            protocolVersion: HANDSHAKE_VERSIONS.includes(asked) ? asked : HANDSHAKE_VERSIONS[0],
            capabilities,
            serverInfo,
            instructions
        };
    }

    /** A request of 2025-11-25 or earlier. */
    function handleWithoutVersion(method, params) {
        switch (method) {
            case 'ping':
                return {};
            case 'tools/list':
                return { tools: listed };
            case 'tools/call':
                return call(params);
            case 'server/discover':
            case 'subscriptions/listen':
                throw new Refusal(INVALID_PARAMS, `${method} needs the protocol version in params._meta["${VERSION_KEY}"]`);
            default:
                throw new Refusal(METHOD_NOT_FOUND, 'Method not found');
        }
    }

    /** A request of 2026-07-28, which is answered on its own, with nothing remembered. */
    async function handleWithVersion(id, method, params, version) {
        if (version !== MODERN_VERSION) {
            throw new Refusal(UNSUPPORTED_VERSION, 'Unsupported protocol version', {
                supported: [MODERN_VERSION],
                requested: version
            });
        }
        // The tools depend on how the server was started, so nothing here may
        // be kept by the client for later or shared between users.
        const fresh = { ttlMs: 0, cacheScope: 'private' };
        switch (method) {
            case 'server/discover':
                return {
                    supportedVersions: [MODERN_VERSION],
                    capabilities,
                    instructions,
                    resultType: 'complete',
                    ...fresh,
                    _meta: stamp
                };
            case 'tools/list':
                return { tools: listed, resultType: 'complete', ...fresh, _meta: stamp };
            case 'tools/call':
                return { ...(await call(params)), resultType: 'complete', _meta: stamp };
            case 'subscriptions/listen':
                // The list of tools never changes while the server runs, so no
                // kind of notification is taken on. The request stays open
                // until the client cancels it or closes the input.
                subscriptions.add(id);
                write({
                    jsonrpc: '2.0',
                    method: 'notifications/subscriptions/acknowledged',
                    params: { notifications: {}, _meta: { [SUBSCRIPTION_KEY]: id } }
                });
                return HELD;
            default:
                throw new Refusal(METHOD_NOT_FOUND, 'Method not found');
        }
    }

    async function call(params) {
        const tool = typeof params.name === 'string' ? byName.get(params.name) : undefined;
        if (!tool) {
            throw new Refusal(
                INVALID_PARAMS,
                typeof params.name === 'string' ? `Tool ${params.name} not found` : 'tools/call needs the name of a tool'
            );
        }
        // A problem with the arguments, or one the tool reports, goes back as
        // a result, so that the assistant reads it and can try again.
        const checked = checkArguments(tool.inputSchema, params.arguments);
        if (!checked.ok) return failed(`Invalid arguments for the tool "${tool.name}": ${checked.problem}`);
        try {
            return await tool.run(checked.value);
        } catch (error) {
            log(`the tool ${tool.name} failed unexpectedly: ${error?.stack ?? error}`);
            return failed('This tool ran into an unexpected problem inside the MCP server. The log of the server has the details.');
        }
    }

    // --- running until the input closes -----------------------------------------

    const lines = createInterface({ input, crlfDelay: Infinity });
    lines.on('line', line => {
        const work = readLine(line)
            .catch(error => log(`a line could not be handled: ${error?.stack ?? error}`))
            .finally(() => unfinished.delete(work));
        unfinished.add(work);
    });

    const closed = new Promise(resolve => {
        lines.on('close', async () => {
            // A client stops the server by closing its input. Whatever is
            // still being worked on is answered first.
            while (unfinished.size > 0) await Promise.all(unfinished);
            for (const id of subscriptions) {
                write({ jsonrpc: '2.0', id, result: { resultType: 'complete', _meta: { [SUBSCRIPTION_KEY]: id } } });
            }
            subscriptions.clear();
            resolve();
        });
    });

    return { closed };
}
