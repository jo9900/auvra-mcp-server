# Auvra for Claude Code

Control [Auvra](https://auvra.jetstreamlabs.app), the virtual audio device app
for macOS, by asking Claude. Say "switch to my podcast scene", "mute Zoom in
the stream mix" or "is my microphone coming through?" and Claude does it in
Auvra.

This plugin is a skill: instructions that teach Claude to use `auvra`, the
command line tool Auvra's installer puts on your Mac. It has no server and no
code of its own. It works with the free and the full edition of Auvra.

## What Claude can do with it

- List your virtual devices, their sources and your scenes
- Switch to a saved scene
- Mute or unmute a source, and set its volume
- Turn a virtual device on or off
- Read the level meters, to tell whether a microphone or an app is sending sound
- Start and stop a recording, when you ask for one

Creating devices, adding sources, effects, rules and saving scenes stay in
the Auvra window.

## What you need

- A Mac with Auvra 1.0 or later, opened at least once. Get it at
  https://auvra.jetstreamlabs.app. It needs macOS 14.4 or later.
- Claude Code running on that Mac. The skill runs `auvra` in your terminal, so
  it does nothing in a session that runs somewhere else, such as claude.ai in
  a browser or a cloud session.

Tested with Claude Code 2.1 on macOS 27 and Auvra 1.0: listing the setup,
muting a source, setting a volume and reading the meters. Switching scenes,
turning devices on and off and recording use the same tool, but we have not
run those through the skill yet, so tell us if Claude gets one wrong.

## Install

In Claude Code, version 2.1.275 or later:

```text
/plugin install auvra-audio --marketplace jo9900/auvra-mcp-server
```

## What it runs, reads and sends

- Claude runs one program, `auvra`, with these commands: `status`, `levels`,
  `scene`, `device`, `volume`, `mute` and `record`. Claude Code asks you before
  it runs a command unless you have allowed it. The skill tells Claude never to
  run `auvra apply`, the command that replaces a whole setup.
- The plugin opens no network connection and installs nothing.
- Claude reads what `auvra status` and `auvra levels` print: the names and
  settings of your devices, sources and scenes, which apps and audio hardware
  your sources capture, level readings, and the folder recordings go to. It
  does not get audio. Claude Code sends what a command prints to its model
  provider, as it does with the rest of a conversation.
- A recording captures what your microphones pick up and what your apps play,
  which can include other people in a call. The skill tells Claude to start
  one only when you ask for it in the conversation. Recordings are made by
  Auvra and saved on your Mac.
- An assistant that reads a web page or a document can be talked into running
  commands by what it reads. Let Claude Code ask before it runs `auvra`, and
  what can change stays small: a scene, a mute, a volume, a device turned off,
  or a recording you did not ask for, all of which you can put back or stop in
  Auvra.

If you would rather give Claude a fixed set of tools than a terminal command,
or keep recording switched off altogether, use the
[Auvra MCP server](https://github.com/jo9900/auvra-mcp-server) instead.

## Help

Write to support@jetstreamlabs.app, or see
https://auvra.jetstreamlabs.app/mcp/.

## License

MIT. Auvra itself is a separate, commercial app.
