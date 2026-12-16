// Reads the JSON the `auvra` command line tool prints: finds devices, sources
// and scenes by the names a person uses, and boils the state down to what an
// assistant needs. Internal ids, hardware identifiers, bundle identifiers and
// the home folder's name stay out of what is handed to the assistant.

import { homedir } from 'node:os';

import { AuvraError } from './cli.mjs';

export const VOLUME_MIN = -60;
export const VOLUME_MAX = 12;

/** Below this a meter reads as silence. */
const SILENCE_FLOOR_DB = -120;

/**
 * Finds one item by name, ignoring case and surrounding spaces, or failing
 * that by id, the way the command line tool does.
 *
 * @template {{ id: string, name: string }} Item
 * @param {Item[]} items
 * @param {string} text
 * @param {string} what "device", "scene" or "source", for the message.
 * @param {string} [where] Where the items live, for the message.
 * @returns {Item}
 */
export function find(items, text, what, where = '') {
    const wanted = text.trim().toLowerCase();
    const byName = items.filter(item => item.name.trim().toLowerCase() === wanted);
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) {
        const ids = byName.map(item => item.id).join(', ');
        throw new AuvraError(
            `${byName.length} ${what}s${where} are named "${text.trim()}". Rename one in Auvra, or use an id instead: ${ids}.`
        );
    }
    const byID = items.find(item => item.id.toLowerCase() === wanted);
    if (byID) return byID;
    const names = items.map(item => `"${item.name}"`).join(', ');
    throw new AuvraError(
        items.length === 0
            ? `There are no ${what}s${where}.`
            : `No ${what} named "${text.trim()}"${where}. The ${what}s${where} are: ${names}.`
    );
}

/** @param {any} state @param {string} text */
export function findDevice(state, text) {
    return find(state.setup.devices ?? [], text, 'device');
}

/** @param {any} device @param {string} text */
export function findSource(device, text) {
    return find(device.sources ?? [], text, 'source', ` in "${device.name}"`);
}

/** @param {any} state @param {string} text */
export function findScene(state, text) {
    return find(state.setup.scenes ?? [], text, 'scene');
}

/** Rounds a volume to a tenth of a decibel inside Auvra's range. */
export function clampVolume(decibels) {
    const clamped = Math.min(Math.max(decibels, VOLUME_MIN), VOLUME_MAX);
    return Math.round(clamped * 10) / 10;
}

/** What kind of thing a source is, in a word or two. */
function sourceType(kind) {
    if (kind && typeof kind === 'object') {
        if ('passThru' in kind) return 'pass-thru';
        if ('application' in kind) return 'app';
        if ('systemSounds' in kind) return 'system sounds';
        if ('hardwareInput' in kind) return 'hardware input';
    }
    return 'unknown';
}

/** Adds the id only where a name alone would not tell two items apart. */
function withIDWhereNeeded(items, describe) {
    const counts = new Map();
    for (const item of items) {
        const key = item.name.trim().toLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return items.map(item => {
        const described = describe(item);
        return counts.get(item.name.trim().toLowerCase()) > 1 ? { ...described, id: item.id } : described;
    });
}

function describeSource(source) {
    return {
        name: source.name,
        type: sourceType(source.kind),
        enabled: source.isEnabled,
        volumeDb: round1(source.volumeDecibels),
        muted: source.isMuted
    };
}

/**
 * @param {any} device
 * @param {Record<string, number>} recordings Seconds of recording so far, by device id.
 */
export function describeDevice(device, recordings = {}) {
    const seconds = recordings[device.id];
    return {
        name: device.name,
        enabled: device.isEnabled,
        recording: seconds === undefined ? false : { seconds: Math.round(seconds) },
        channels: device.channels,
        sampleRate: device.sampleRate,
        sources: withIDWhereNeeded(device.sources ?? [], describeSource),
        monitors: (device.monitors ?? []).map(monitor => ({
            name: monitor.name,
            enabled: monitor.isEnabled,
            volumeDb: round1(monitor.volumeDecibels),
            muted: monitor.isMuted
        }))
    };
}

/** Where recordings go, with the home folder written as "~". */
export function recordingFolder(setup, home = homedir()) {
    const path = setup.recording?.folderPath;
    if (!path) return '~/Music/Auvra';
    return home && (path === home || path.startsWith(home + '/')) ? '~' + path.slice(home.length) : path;
}

/**
 * The whole picture an assistant needs before it changes anything.
 *
 * @param {any} state What `auvra status` printed.
 * @param {any} levels What `auvra levels` printed.
 * @param {{ allowRecording: boolean }} options
 */
export function describeState(state, levels, { allowRecording }) {
    const setup = state.setup;
    const devices = setup.devices ?? [];
    const scenes = setup.scenes ?? [];
    // A scene only counts as active while the devices still are what it saved.
    const active = scenes.find(
        scene => scene.id === setup.activeSceneID && JSON.stringify(scene.devices) === JSON.stringify(devices)
    );
    return {
        devices: withIDWhereNeeded(devices, device => describeDevice(device, levels?.recordings ?? {})),
        scenes: withIDWhereNeeded(scenes, scene => ({ name: scene.name, active: scene.id === active?.id })),
        recordingSettings: {
            format: setup.recording?.format ?? 'wav',
            folder: recordingFolder(setup),
            separateFilePerSource: setup.recording?.splitsSources ?? false
        },
        recordingControl: allowRecording
            ? 'on'
            : 'off (the person can turn it on by starting this server with --allow-recording)',
        health: {
            driverInstalled: state.isDriverInstalled,
            microphoneAccess: state.microphoneAccess,
            hasCapturedAppAudio: state.hasCapturedAudio
        }
    };
}

/** A linear peak (1.0 is full scale) as decibels, or null for silence. */
function peakToDb(peak) {
    if (!(peak > 0)) return null;
    const decibels = 20 * Math.log10(peak);
    return decibels < SILENCE_FLOOR_DB ? null : round1(decibels);
}

/** The loudest reading of each channel across several snapshots. */
function loudest(readings) {
    const width = Math.max(0, ...readings.map(reading => reading?.length ?? 0));
    return Array.from({ length: width }, (_, channel) =>
        Math.max(0, ...readings.map(reading => reading?.[channel] ?? 0))
    );
}

/**
 * Peak levels per device and source over a few snapshots taken one after
 * another.
 *
 * @param {any} state
 * @param {any[]} snapshots What `auvra levels` printed, several times.
 */
export function describeLevels(state, snapshots) {
    const last = snapshots.at(-1) ?? {};
    const devices = (state.setup.devices ?? [])
        .filter(device => device.isEnabled)
        .map(device => ({
            device: device.name,
            outputPeakDb: loudest(snapshots.map(snapshot => snapshot.outputs?.[device.id])).map(peakToDb),
            sources: (device.sources ?? []).map(source => ({
                name: source.name,
                muted: source.isMuted,
                peakDb: loudest(snapshots.map(snapshot => snapshot.sources?.[device.id]?.[source.id])).map(peakToDb)
            })),
            ...(last.recordings?.[device.id] === undefined
                ? {}
                : { recordingSeconds: Math.round(last.recordings[device.id]) })
        }));
    return {
        note: 'Peak level of each channel in dBFS; 0 is full scale and null is silence. Disabled devices are left out.',
        processorUsagePercent: Math.round((last.processorUsage ?? 0) * 100),
        devices
    };
}

function round1(value) {
    return Math.round(Number(value) * 10) / 10;
}
