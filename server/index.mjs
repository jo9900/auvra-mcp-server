#!/usr/bin/env node
// Entry point: `auvra-mcp [--allow-recording]`, started by an MCP client and
// spoken to over standard input and output.

import process from 'node:process';

import { DEFAULT_CLI_PATH, createCli } from './cli.mjs';
import { serve } from './protocol.mjs';
import { createTools, instructions } from './tools.mjs';
import { VERSION } from './version.mjs';

const usage = `auvra-mcp ${VERSION}
MCP server for Auvra, the virtual audio device app for macOS.
An MCP client starts it and talks to it over standard input and output.

usage: auvra-mcp [--allow-recording]

  --allow-recording   also offer the tools that start and stop recordings
                      (same as AUVRA_MCP_ALLOW_RECORDING=true)
  --version           print the version
  --help              print this

AUVRA_CLI sets where the auvra command line tool is, if it is not at
${DEFAULT_CLI_PATH}.

https://auvra.jetstreamlabs.app/mcp/
`;

/** Whether a setting someone typed means yes. */
function isOn(text) {
    return ['1', 'true', 'yes', 'on'].includes(String(text ?? '').trim().toLowerCase());
}

const flags = process.argv.slice(2);
const known = ['--allow-recording', '--version', '--help'];
const unknown = flags.filter(flag => !known.includes(flag));

if (flags.includes('--help')) {
    process.stdout.write(usage);
} else if (flags.includes('--version')) {
    process.stdout.write(VERSION + '\n');
} else if (unknown.length > 0) {
    process.stderr.write(`auvra-mcp: unknown option ${unknown[0]}\n\n${usage}`);
    process.exitCode = 2;
} else {
    const allowRecording = flags.includes('--allow-recording') || isOn(process.env.AUVRA_MCP_ALLOW_RECORDING);
    const cli = createCli(process.env.AUVRA_CLI || DEFAULT_CLI_PATH);
    // Standard output carries the protocol, so anything for a person goes to
    // standard error, where MCP clients keep their server logs.
    const log = line => process.stderr.write(`auvra-mcp: ${line}\n`);
    log(`${VERSION}, using ${cli.path}, recording control ${allowRecording ? 'on' : 'off'}`);
    serve({
        input: process.stdin,
        output: process.stdout,
        log,
        serverInfo: { name: 'auvra', title: 'Auvra', version: VERSION, websiteUrl: 'https://auvra.jetstreamlabs.app' },
        instructions: instructions(allowRecording),
        tools: createTools({ cli, allowRecording })
    });
}
