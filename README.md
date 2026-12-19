# Remotion Studio for Vicuna

An MCP plugin that lets Vicuna Work agents make videos with [Remotion](https://www.remotion.dev): the video is React code, the agent edits it, and you watch a live studio (timeline, scrubbing, editable props) in the Browser tab before exporting.

## Install

1. Vicuna **0.1.3** or newer.
2. Settings → Plugins → paste `vicuna-app/vicuna-plugin-remotion` (or install it from Explore).
3. Approve the bundled binary, then enable **Remotion Studio** in a Work session's MCP list.

Nothing else to install: the plugin is a single binary with the Bun runtime built in. It installs each project's packages and runs Remotion itself, so you don't need Node.js, npm or git. Downloads happen on first use: about a minute for a new project's packages, and about 100 MB of headless Chrome before the first render (shared by all projects after that).

## Tools

| Tool | What it does |
|---|---|
| `studio_status` | Whether the studio is running, for which project, on which port |
| `studio_start` / `studio_stop` | Start/switch/stop the studio. It runs detached, so it survives the session that started it |
| `studio_open` / `studio_restart` | Start the last-used project (creating `my-video` if there are none) / restart the running one |
| `new_project` | Write the pinned starter template into `~/remotion-videos/<name>` and install its packages |
| `list_projects` | Projects and their rendered files |
| `still` | Render one frame to PNG (for the agent to check its work) |
| `render` / `render_status` | Export `out/<name>.mp4` in the background |

The server also sends the workflow as MCP instructions, so every new session already knows where projects live, how scenes are structured and how to share the preview. No re-briefing.

## Buttons

On Vicuna versions with plugin MCP actions, the plugin card gets **Start & open**, **Start**, **Restart**, **Switch project**, **Stop** and **Status** buttons. Start & open starts the studio and opens it in the Browser tab, no chat needed. Until then agents still get every tool.

## Panel

Side panel **Remotion Studio** (side panel `+`, or the plugin's chip in Settings → Plugins) shows whether the studio is running, which project and URL, and has:

- **Project**: choose an existing project. While running, switching automatically restarts the studio in the selected project directory, keeping the same URL. While stopped, the selection is used by **Start**.
- **Start** / **Stop**: enabled according to the studio's state. Start opens the selected project, or creates `my-video` when no projects exist.
- **Open in browser**: opens `http://localhost:3123/Main` in your own browser. Enabled only when you use Vicuna on the host itself, since the studio listens on the host's loopback.
- **Open in Vicuna's browser**: opens the studio in the Browser tab, which runs on the host and is streamed to you, so it works from another device too.

- **Theme** and **Tint**: the same settings as Settings → Plugins → Configure. A change applies live to a running studio; **Reset** returns the tint to the default.

The panel polls the `status` action every 5 s while visible. It needs a Vicuna build whose panel bridge has the `action` and `settings.*` methods; older builds show "Unavailable" with the reason.

## Notes

- Scenes are the inline `defaultProps` in `src/Root.tsx`. Edit them in the studio's right panel and press **Save** to write them back to code.
- Change the folder with `REMOTION_PROJECTS_DIR` and the port with `REMOTION_STUDIO_PORT` (default 3123).
- If a Tailscale share already occupies the studio port, stop that share before starting or switching projects, then share it again afterward. Remotion binds all interfaces, so an existing share on the same port can prevent its restart.
- The studio port is **unauthenticated**. Vicuna agents share it only on your tailnet via `share_port`.
- Remotion is free for individuals and small companies; larger companies need a [company license](https://www.remotion.dev/license).

## Build

```sh
BUN=/path/to/bun ./scripts/build.sh   # dist/*.gz for all five platforms
```

`scripts/gen-template.mjs` turns `template/` into `template.json`, which is embedded in the binary. Release binaries are built with Bun 1.4.5; the script fails if any asset is over Vicuna's 64 MiB download cap. `npx -y github:vicuna-app/vicuna-plugin-remotion` still runs the same server on your own Node.

### Releasing

Bump `version` in both `vicuna-plugin.json` and `package.json`, merge to `main`, then run **Actions → Release → Run workflow** (optionally with release notes). It builds the five binaries with Bun 1.4.5 and publishes `v<version>` with the binaries, manifest, icon and panel files, which is what Explore installs. Pushing a `v*` tag does the same. It refuses to run if the versions disagree or the release already exists.

MIT licensed.
