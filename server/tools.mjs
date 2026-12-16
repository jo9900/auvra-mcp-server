// The tools: a handful of things an assistant can do with Auvra, each of them
// one or two runs of the `auvra` command line tool.
//
// What an assistant passes in is never handed to that tool as it is. A name is
// looked up in what Auvra reports, and only the id found there is passed on; a
// volume is a checked number; on and off are fixed words. The command that
// replaces the whole setup (`auvra apply`) is not offered at all, and starting
// and stopping recordings only when the person asked for it.

import { AuvraError } from './cli.mjs';
import {
    VOLUME_MAX,
    VOLUME_MIN,
    clampVolume,
    describeDevice,
    describeLevels,
    describeState,
    findDevice,
    findScene,
    findSource,
    recordingFolder
} from './model.mjs';

/** How often and how far apart the meters are read for one answer. */
const LEVEL_SNAPSHOTS = 5;
const LEVEL_INTERVAL_MS = 250;

const name = description => ({ type: 'string', minLength: 1, maxLength: 200, description });
const deviceName = name('Name of the virtual device, as get_status lists it.');
const sourceName = name('Name of the source inside that device, as get_status lists it.');
/** An input schema in which every option is required. */
const options = properties => ({
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false
});

const readOnly = { readOnlyHint: true, openWorldHint: false };
const change = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** What the server tells an assistant about itself before any tool is called. */
export function instructions(allowRecording) {
    return (
        'Controls Auvra, a virtual audio device app, on this Mac. Call get_status first: it lists the ' +
        'devices, their sources and the scenes by name, and the other tools take those names. Volumes are ' +
        `in decibels, from ${VOLUME_MIN} (silent) to ${VOLUME_MAX}, where 0 leaves the level unchanged. ` +
        (allowRecording
            ? 'Recordings capture what people say and play, so start one only when the person asks for it.'
            : 'Starting and stopping recordings is turned off; the person can turn it on in the settings of ' +
              'this server (the option --allow-recording).')
    );
}

/**
 * @param {{
 *   cli: ReturnType<typeof import('./cli.mjs').createCli>,
 *   allowRecording: boolean,
 *   sleep?: (milliseconds: number) => Promise<void>
 * }} options
 */
export function createTools({ cli, allowRecording, sleep = wait }) {
    /** Runs a tool body and turns what it returns, or a failure of Auvra, into a result. */
    const answer = body => async input => {
        try {
            const result = await body(input);
            const text = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
            return { content: [{ type: 'text', text }] };
        } catch (error) {
            if (!(error instanceof AuvraError)) throw error;
            return { content: [{ type: 'text', text: error.message }], isError: true };
        }
    };

    const recordings = async () => (await cli.levels()).recordings ?? {};

    /** One device as it is now, after a change. */
    async function currentDevice(deviceID) {
        const [state, levels] = await Promise.all([cli.state(), cli.levels()]);
        const device = (state.setup.devices ?? []).find(candidate => candidate.id === deviceID);
        return device ? describeDevice(device, levels.recordings ?? {}) : null;
    }

    const tools = [
        {
            name: 'get_status',
            title: 'Get Auvra status',
            description:
                'Lists the virtual audio devices with their sources (volume, mute, on or off), the saved scenes ' +
                'and which one is active, which devices are recording, and where recordings are saved. Call this ' +
                'first to learn the names the other tools take.',
            inputSchema: options({}),
            annotations: readOnly,
            run: answer(async () => {
                const [state, levels] = await Promise.all([cli.state(), cli.levels()]);
                return describeState(state, levels, { allowRecording });
            })
        },
        {
            name: 'get_levels',
            title: 'Measure audio levels',
            description:
                'Reads the level meters for about a second and reports the peak of every enabled device and ' +
                'each of its sources in dBFS. Use it to check whether a microphone or an app is actually ' +
                'sending sound, or whether something is too loud.',
            inputSchema: options({}),
            annotations: readOnly,
            run: answer(async () => {
                const state = await cli.state();
                const snapshots = [];
                for (let index = 0; index < LEVEL_SNAPSHOTS; index += 1) {
                    if (index > 0) await sleep(LEVEL_INTERVAL_MS);
                    snapshots.push(await cli.levels());
                }
                return describeLevels(state, snapshots);
            })
        },
        {
            name: 'switch_scene',
            title: 'Switch scene',
            description:
                'Applies a saved scene: every device the scene saved goes back to the sources, wiring, volumes, ' +
                'effects and monitors it had when the scene was saved. Changes made to those devices since then ' +
                'and not saved to a scene are replaced.',
            inputSchema: options({ scene: name('Name of the scene, as get_status lists it.') }),
            annotations: { ...change, destructiveHint: true },
            run: answer(async ({ scene }) => {
                const target = findScene(await cli.state(), scene);
                await cli.applyScene(target.id);
                const [state, levels] = await Promise.all([cli.state(), cli.levels()]);
                return {
                    done: `Switched to the scene "${target.name}".`,
                    devices: describeState(state, levels, { allowRecording }).devices
                };
            })
        },
        {
            name: 'set_device_enabled',
            title: 'Turn a device on or off',
            description:
                'Turns a virtual audio device on or off. A device that is off disappears from the list of audio ' +
                'devices on this Mac, so apps that were using it lose it until it is turned on again.',
            inputSchema: options({
                device: deviceName,
                enabled: { type: 'boolean', description: 'true turns the device on, false turns it off.' }
            }),
            annotations: change,
            run: answer(async ({ device, enabled }) => {
                const target = findDevice(await cli.state(), device);
                await cli.setDeviceEnabled(target.id, enabled);
                return {
                    done: `Turned "${target.name}" ${enabled ? 'on' : 'off'}.`,
                    device: await currentDevice(target.id)
                };
            })
        },
        {
            name: 'set_source_volume',
            title: 'Set the volume of a source',
            description:
                `Sets the volume of one source inside a device, in decibels from ${VOLUME_MIN} (silent) to ` +
                `${VOLUME_MAX}. 0 leaves the source at its own level, negative values make it quieter.`,
            inputSchema: options({
                device: deviceName,
                source: sourceName,
                decibels: {
                    type: 'number',
                    minimum: VOLUME_MIN,
                    maximum: VOLUME_MAX,
                    description: 'The new volume in decibels.'
                }
            }),
            annotations: change,
            run: answer(async ({ device, source, decibels }) => {
                const targetDevice = findDevice(await cli.state(), device);
                const targetSource = findSource(targetDevice, source);
                const volume = clampVolume(decibels);
                await cli.setVolume(targetDevice.id, targetSource.id, volume);
                return {
                    done: `Set "${targetSource.name}" in "${targetDevice.name}" to ${volume} dB.`,
                    device: await currentDevice(targetDevice.id)
                };
            })
        },
        {
            name: 'set_source_muted',
            title: 'Mute or unmute a source',
            description: 'Mutes or unmutes one source inside a device. The source keeps its volume setting.',
            inputSchema: options({
                device: deviceName,
                source: sourceName,
                muted: { type: 'boolean', description: 'true mutes the source, false unmutes it.' }
            }),
            annotations: change,
            run: answer(async ({ device, source, muted }) => {
                const targetDevice = findDevice(await cli.state(), device);
                const targetSource = findSource(targetDevice, source);
                await cli.setMuted(targetDevice.id, targetSource.id, muted);
                return {
                    done: `${muted ? 'Muted' : 'Unmuted'} "${targetSource.name}" in "${targetDevice.name}".`,
                    device: await currentDevice(targetDevice.id)
                };
            })
        }
    ];
    if (!allowRecording) return tools;

    return [
        ...tools,
        {
            name: 'start_recording',
            title: 'Start recording a device',
            description:
                'Starts recording everything a device mixes to an audio file on this Mac, which can include ' +
                'microphones and what other apps play. Start one only when the person asked for a recording. ' +
                'The device has to be on. Nothing happens if the device is already recording.',
            inputSchema: options({ device: deviceName }),
            annotations: change,
            run: answer(async ({ device }) => {
                const state = await cli.state();
                const target = findDevice(state, device);
                const already = (await recordings())[target.id] !== undefined;
                if (!already) await cli.startRecording(target.id);
                return {
                    done: already ? `"${target.name}" was already recording.` : `Started recording "${target.name}".`,
                    savingTo: recordingFolder(state.setup),
                    format: state.setup.recording?.format ?? 'wav'
                };
            })
        },
        {
            name: 'stop_recording',
            title: 'Stop recording a device',
            description:
                'Stops the recording of a device and finishes its audio file. Nothing happens if the device ' +
                'is not recording.',
            inputSchema: options({ device: deviceName }),
            annotations: change,
            run: answer(async ({ device }) => {
                const state = await cli.state();
                const target = findDevice(state, device);
                const seconds = (await recordings())[target.id];
                if (seconds === undefined) return { done: `"${target.name}" was not recording.` };
                await cli.stopRecording(target.id);
                return {
                    done: `Stopped recording "${target.name}" after about ${Math.round(seconds)} seconds.`,
                    savedIn: recordingFolder(state.setup)
                };
            })
        }
    ];
}

function wait(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
}
