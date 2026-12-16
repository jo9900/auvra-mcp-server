// Runs the `auvra` command line tool that the Auvra installer puts in
// /usr/local/bin. Every call hands execFile an argument array, so nothing is
// ever interpreted by a shell, and the arguments are fixed words, numbers the
// caller has clamped, and ids read from Auvra's own state.

import { execFile } from 'node:child_process';

export const DEFAULT_CLI_PATH = '/usr/local/bin/auvra';
export const DOWNLOAD_URL = 'https://auvra.jetstreamlabs.app';

// The command line tool itself gives up on the agent after 8 seconds.
const TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 500;

/** A failure worth telling the person about in plain words. */
export class AuvraError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AuvraError';
    }
}

/**
 * @param {string} path Where the `auvra` command line tool is.
 * @param {{ platform?: string }} [options]
 */
export function createCli(path = DEFAULT_CLI_PATH, { platform = process.platform } = {}) {
    /** @param {string[]} args */
    function run(args) {
        return new Promise((resolve, reject) => {
            execFile(
                path,
                args,
                { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, shell: false },
                (error, stdout, stderr) => {
                    if (!error) return resolve(stdout);
                    reject(describeFailure(error, stderr, path, platform));
                }
            );
        });
    }

    /** @param {string[]} args */
    async function readJSON(args) {
        const output = await run(args);
        try {
            return JSON.parse(output);
        } catch {
            throw new AuvraError(
                'Auvra answered with something this server could not read. Updating Auvra and this server may fix it.'
            );
        }
    }

    return {
        path,
        /** Everything: the setup, permissions and whether the driver is installed. */
        state: () => readJSON(['status']),
        /** Meter readings and how long each device has been recording. */
        levels: () => readJSON(['levels']),
        /** @param {string} sceneID */
        applyScene: sceneID => run(['scene', sceneID]),
        /** @param {string} deviceID @param {boolean} enabled */
        setDeviceEnabled: (deviceID, enabled) => run(['device', deviceID, enabled ? 'on' : 'off']),
        /** @param {string} deviceID @param {string} sourceID @param {number} decibels */
        setVolume: (deviceID, sourceID, decibels) => run(['volume', deviceID, sourceID, String(decibels)]),
        /** @param {string} deviceID @param {string} sourceID @param {boolean} muted */
        setMuted: (deviceID, sourceID, muted) => run(['mute', deviceID, sourceID, muted ? 'on' : 'off']),
        /** @param {string} deviceID */
        startRecording: deviceID => run(['record', 'start', deviceID]),
        /** @param {string} deviceID */
        stopRecording: deviceID => run(['record', 'stop', deviceID])
    };
}

/**
 * @param {import('node:child_process').ExecFileException} error
 * @param {string} stderr
 * @param {string} path
 * @param {string} platform
 */
function describeFailure(error, stderr, path, platform) {
    if (error.code === 'ENOENT' || error.code === 'EACCES') {
        if (platform !== 'darwin') {
            return new AuvraError(`Auvra runs on macOS only, and this computer is not a Mac. Auvra: ${DOWNLOAD_URL}`);
        }
        return new AuvraError(
            `Auvra's command line tool was not found at ${path}. Install Auvra from ${DOWNLOAD_URL} and open it once.`
        );
    }
    if (error.killed || error.code === 'ETIMEDOUT') {
        return new AuvraError('Auvra did not answer in time. Open Auvra and try again.');
    }
    // The tool explains itself on standard error: an unknown name, an agent
    // that is not running, a device that is not running.
    const said = String(stderr ?? '').trim();
    if (said) return new AuvraError(said.slice(0, MAX_MESSAGE_LENGTH));
    return new AuvraError(`Auvra's command line tool failed (${error.code ?? 'unknown error'}).`);
}
