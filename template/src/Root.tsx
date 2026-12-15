import { Composition } from "remotion";
import { Main, schema } from "./Main";

const FPS = 30;

export const Root = () => (
  <Composition
    id="Main"
    component={Main}
    fps={FPS}
    width={1280}
    height={720}
    schema={schema}
    defaultProps={{
      "scenes": [
        {
          "id": "intro",
          "title": "Hello from Remotion",
          "subtitle": "Edited as code, previewed live",
          "color": "#1e3a8a",
          "seconds": 3
        },
        {
          "id": "idea",
          "title": "Scenes live in code",
          "subtitle": "Reorder, retime, recolor",
          "color": "#7c2d12",
          "seconds": 3
        },
        {
          "id": "review",
          "title": "Scrub before export",
          "subtitle": "Tell the AI: frame 150 is wrong",
          "color": "#14532d",
          "seconds": 3
        },
        {
          "id": "outro",
          "title": "Export when it looks right",
          "subtitle": "npm run render",
          "color": "#4c1d95",
          "seconds": 3
        }
      ]
    }}
    calculateMetadata={({ props }) => ({
      durationInFrames: Math.max(1, props.scenes.reduce((s, x) => s + Math.round(x.seconds * FPS), 0)),
    })}
  />
);
