# Auvra MCP

Control [Auvra](https://auvra.jetstreamlabs.app), the virtual audio device app
for macOS, from an AI assistant. Say "switch to my podcast scene", "mute Zoom
in the stream mix" or "is my microphone coming through?" and the assistant
does it in Auvra.

This repository is a local [MCP](https://modelcontextprotocol.io) server and a
Claude plugin in one. It works with the free and the full edition of Auvra.

## What it can do

| Tool | What it does |
| --- | --- |
| `get_status` | Lists your virtual devices, their sources (volume, mute, on or off), your scenes and what is recording |
| `get_levels` | Reads the meters for about a second and reports the peak of every device and source |
| `switch_scene` | Applies a saved scene |
| `set_device_enabled` | Turns a virtual device on or off |
| `set_source_volume` | Sets the volume of one source, from -60 to 12 dB |
| `set_source_muted` | Mutes or unmutes one source |
| `start_recording`, `stop_recording` | Starts and stops recording a device. Off until you turn it on, see below |

Creating devices, adding sources, effects, rules and saving scenes stay in
the Auvra window.

## What you need

- A Mac with Auvra 1.0 or later, opened at least once. Its installer puts the
  `auvra` command line tool in `/usr/local/bin`, which is what this server
  talks to.
- Node.js 20 or later. Claude Desktop brings its own.

Tested with Claude Code 2.1 on macOS 27 and Auvra 1.0. Claude Desktop, Gemini
CLI, Codex, Cursor and other MCP clients start the same server; we have not
run every one of them ourselves yet, so tell us if yours has trouble.

## Install

### Claude Code

```sh
claude plugin marketplace add jo9900/auvra-mcp-server
claude plugin install auvra@jetstream-labs
```

The plugin adds the tools and a skill that tells Claude how to use them.

There is also a plugin without a server, [auvra-audio](auvra-audio/): a skill
that has Claude run Auvra's command line tool directly.

### Gemini CLI

```sh
gemini extensions install https://github.com/jo9900/auvra-mcp-server
```

The extension adds the tools and the same skill. The recording tools are not
offered in Gemini CLI.

### Claude Desktop

Download [auvra-mcp-1.0.0.mcpb](https://auvra.jetstreamlabs.app/download/auvra-mcp-1.0.0.mcpb).
In Claude Desktop, open Settings, then Extensions, then Advanced settings,
choose Install Extension and pick the file.

### Codex, Cursor and other MCP clients

Any client that can start a local MCP server can run it with this command:

```sh
npx -y --package=https://auvra.jetstreamlabs.app/download/auvra-mcp-1.0.0.tgz auvra-mcp
```

In a client that keeps its servers in JSON:

```json
{
  "mcpServers": {
    "auvra": {
      "command": "npx",
      "args": ["-y", "--package=https://auvra.jetstreamlabs.app/download/auvra-mcp-1.0.0.tgz", "auvra-mcp"]
    }
  }
}
```

In Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.auvra]
command = "npx"
args = ["-y", "--package=https://auvra.jetstreamlabs.app/download/auvra-mcp-1.0.0.tgz", "auvra-mcp"]
```

If you would rather not download at start, clone this repository and use
`node /path/to/auvra-mcp-server/server/index.mjs` as the command instead.

## Recording is off until you turn it on

A recording captures what your microphones pick up and what your apps play,
which can include other people in a call. So the two recording tools are not
offered unless you ask for them:

- Claude Code and Claude Desktop: turn on "Let Claude start and stop
  recordings" in the settings of the plugin or extension.
- Gemini CLI: not available.
- Other clients: add `--allow-recording` to the arguments.

Recordings are made by Auvra and saved in the folder set in Auvra's settings,
on your Mac.

## What it runs, reads and sends

- It runs one program, the `auvra` command line tool, and only these of its
  commands: `status`, `levels`, `scene`, `device`, `volume`, `mute` and
  `record`. It never goes through a shell, and what the assistant types is
  never passed along as it is: names are looked up in what Auvra reports and
  only the ids found there are used.
- It opens no network connection, collects nothing and writes no files.
- The assistant gets the names of your devices, sources and scenes, their
  volumes and mute states, level readings, and the folder recordings go to. It
  does not get audio. Your AI client sends what a tool returns to its model
  provider, as it does with the rest of a conversation.
- An assistant that reads a web page or a document can be talked into calling
  tools by what it reads. With recording off, the most that can happen is a
  scene switch, a mute, a volume change or a device turned off, all of which
  you can put back in Auvra. Keep recording off unless you need it, and let
  your client ask before it runs a tool.

The server is about a thousand lines of plain JavaScript in `server/`, with no
dependencies. It speaks MCP over standard input and output, protocol versions
2024-11-05 to 2026-07-28.

## Help

Write to support@jetstreamlabs.app, or see
https://auvra.jetstreamlabs.app/mcp/.

## License

MIT. Auvra itself is a separate, commercial app.
