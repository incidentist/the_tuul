uniform float u_light;
uniform float u_radius; // in script units

const int TAPS = 64;
const float GOLDEN_ANGLE = 2.39996323;
const float SPREAD = 3.0;

// The spiral's rotation is random, because a fixed one leaves copies of the outlines in the light.
float turn() {
  uvec2 p = uvec2(gl_FragCoord.xy);
  uint h = p.x * 0x9E3779B1u ^ p.y * 0x85EBCA77u;
  h = (h ^ (h >> 15)) * 0x2C1B3C6Du;
  h = (h ^ (h >> 12)) * 0x297A2D39u;
  return 6.2832 * float(h ^ (h >> 15)) / 4294967296.0;
}

void main() {
  vec4 text = texture(u_input, v_uv);
  vec3 light = vec3(0.0);
  float start = turn();
  for (int i = 0; i < TAPS; i++) {
    float share = (float(i) + 0.5) / float(TAPS);
    // Samples are closer together where the light is stronger, so that they weigh the same.
    float reach = sqrt(-log(1.0 - share * (1.0 - exp(-SPREAD))) / SPREAD);
    float angle = start + float(i) * GOLDEN_ANGLE;
    vec2 offset = reach * u_radius * vec2(cos(angle), sin(angle));
    light += texture(u_input, v_uv + offset / u_canvas).rgb;
  }
  // Light adds to what is behind it, so its alpha is 0.
  fragColor = text + vec4(u_light * light / float(TAPS) * (1.0 - text.a), 0.0);
}
