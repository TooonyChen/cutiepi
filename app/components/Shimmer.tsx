// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The original clips a moving CSS gradient to the glyphs (background-clip:
// text). NSH has no text clipping, so a ShaderEffect recolours the rendered
// text with the same band: ink-3 / ink / ink-3 at 35 / 50 / 65% of a 200%-wide
// gradient whose position runs from 150% to -50%.

import { ShaderEffect, Text, reduceMotion, shadersAvailable, token } from "nsh";

const SWEEP = /* wgsl */ `
struct Uniforms { dim: vec4f, bright: vec4f, period: f32 }

fn shade(uv: vec2f) -> vec4f {
  let c = sample_content(uv);
  let t = fract(nsh.time / uniforms.period);
  let center = -0.5 + 2.0 * t;
  let k = clamp(1.0 - abs(uv.x - center) / 0.3, 0.0, 1.0);
  let tint = mix(uniforms.dim, uniforms.bright, k);
  return vec4f(tint.rgb, c.a * tint.a);
}`;

export type ShimmerProps = {
  children: string;
  /** Text classes (size, weight); the colour comes from the sweep. */
  class?: string;
  /** One sweep, in milliseconds (1800 in the atom, 1400 in the loaders). */
  duration?: number;
  /** Classes of the box around the text; it must hug the text, as the
   * original inline-block does, so the band crosses the glyphs at its speed. */
  boxClass?: string;
};

/** Shimmering label: signals the agent is processing. */
export function Shimmer(props: ShimmerProps) {
  const animated = () => shadersAvailable() && !reduceMotion();
  return (
    <If
      when={animated()}
      else={<Text class={`text-ink-3 ${props.boxClass ?? "self-start"} ${props.class ?? ""}`}>{props.children}</Text>}
    >
      <ShaderEffect
        source={SWEEP}
        uniforms={{ dim: token("ink-3"), bright: token("ink"), period: (props.duration ?? 1800) / 1000 }}
        class={props.boxClass ?? "self-start"}
        accessibilityLabel={props.children}
      >
        {/* A little room on the right: the effect clips at its box, and the
            last glyph's overhang would be cut. */}
        <Text class={`pr-[2px] text-ink ${props.class ?? ""}`}>{props.children}</Text>
      </ShaderEffect>
    </If>
  );
}
