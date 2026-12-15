import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig, Img, staticFile } from "remotion";
import { z } from "zod";
import { zColor } from "@remotion/zod-types";

const sceneSchema = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string(),
  color: zColor(),
  seconds: z.number().min(0.5).max(30),
  image: z.string().optional(), // filename in /public
});
export const schema = z.object({ scenes: z.array(sceneSchema) });
type Scene = z.infer<typeof sceneSchema>;

const SceneView = ({ s, dur }: { s: Scene; dur: number }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 12 } });
  const fade = interpolate(frame, [0, 10, dur - 10, dur], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ backgroundColor: s.color, justifyContent: "center", alignItems: "center", fontFamily: "sans-serif", color: "white", opacity: fade }}>
      {s.image && <Img src={staticFile(s.image)} style={{ position: "absolute", width: "100%", height: "100%", objectFit: "cover", opacity: 0.4 }} />}
      <div style={{ fontSize: 80, fontWeight: 800, transform: `scale(${pop})`, textAlign: "center" }}>{s.title}</div>
      <div style={{ fontSize: 40, marginTop: 24, opacity: interpolate(frame, [15, 30], [0, 0.85], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>{s.subtitle}</div>
    </AbsoluteFill>
  );
};

export const Main = ({ scenes }: z.infer<typeof schema>) => {
  const { fps } = useVideoConfig();
  let from = 0;
  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {scenes.map((s) => {
        const dur = Math.round(s.seconds * fps);
        const el = (
          <Sequence key={s.id} name={s.id} from={from} durationInFrames={dur}>
            <SceneView s={s} dur={dur} />
          </Sequence>
        );
        from += dur;
        return el;
      })}
    </AbsoluteFill>
  );
};
