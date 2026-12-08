uniform float u_zoom;
uniform float u_glow;
uniform float u_all; // 1 to follow all frequencies, 0 to follow one band
uniform float u_channel; // the channel of that band
uniform vec2 u_span; // the quiet and loud levels of what it follows

void main() {
  float level = u_all > 0.5 ? feature_level(u_time, 0) : feature_bands(u_time, int(u_channel));
  float pulse = clamp((level - u_span.x) / (u_span.y - u_span.x), 0.0, 1.0);
  float scale = 1.0 - 0.06 * u_zoom * pulse;
  vec4 picture = texture(u_input, (v_uv - 0.5) * scale + 0.5);
  float glow = u_glow * pulse * (1.0 - smoothstep(0.1, 0.9, distance(v_uv, vec2(0.5))));
  fragColor = vec4(picture.rgb + vec3(0.10, 0.06, 0.16) * glow, 1.0);
}
