# Remotion Studio for Vicuna

An MCP plugin that lets Vicuna Work agents make videos with [Remotion](https://www.remotion.dev): the video is React code, the agent edits it, and you watch a live studio (timeline, scrubbing, editable props) in the Browser tab before exporting.

## Install

1. Have **Node.js 20+** and **git** on your PATH.
2. Vicuna → Settings → Plugins → paste `vicuna-app/vicuna-plugin-remotion` (or install it from Explore).
3. Approve the launch command (`npx -y github:vicuna-app/vicuna-plugin-remotion#v1.0.0`), then enable **Remotion Studio** in a Work session's MCP list.

## Tools

| Tool | What it does |
|---|---|
| `studio_status` | Whether the studio is running, for which project, on which port |
| `studio_start` / `studio_stop` | Start/switch/stop the studio. It runs detached, so it survives the session that started it |
| `studio_open` / `studio_restart` | Start the last-used project (creating `my-video` if there are none) / restart the running one |
| `new_project` | Copy the pinned starter template into `~/remotion-videos/<name>` and `npm ci` |
| `list_projects` | Projects and their rendered files |
| `still` | Render one frame to PNG (for the agent to check its work) |
| `render` / `render_status` | Export `out/<name>.mp4` in the background |

The server also sends the workflow as MCP instructions, so every new session already knows where projects live, how scenes are structured and how to share the preview. No re-briefing.

## Buttons

On Vicuna versions with plugin MCP actions, the plugin card gets **Start & open**, **Restart** and **Stop** buttons. Start & open starts the studio and opens it in the Browser tab, no chat needed. The buttons need a Vicuna release with plugin MCP actions; plugin v1.0.x has no buttons and works on current Vicuna, where agents still get every tool.

## Notes

- Scenes are the inline `defaultProps` in `src/Root.tsx`. Edit them in the studio's right panel and press **Save** to write them back to code.
- Change the folder with `REMOTION_PROJECTS_DIR` and the port with `REMOTION_STUDIO_PORT` (default 3123).
- The studio port is **unauthenticated**. Vicuna agents share it only on your tailnet via `share_port`.
- Remotion is free for individuals and small companies; larger companies need a [company license](https://www.remotion.dev/license).

MIT licensed.
