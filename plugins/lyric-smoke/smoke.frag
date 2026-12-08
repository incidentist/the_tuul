uniform float u_count;
uniform float u_duration; // in seconds
uniform float u_rise;     // in script units
uniform float u_swirl;    // in script units
uniform float u_tint;
uniform vec3 u_color;

// Each leaving line has a box to read it from,
// and its progress, a seed, and the share of the exit that the sweep takes.
uniform vec4 u_box0, u_box1, u_box2, u_box3, u_box4, u_box5;
uniform vec4 u_box6, u_box7, u_box8, u_box9, u_box10, u_box11;
uniform vec3 u_life0, u_life1, u_life2, u_life3, u_life4, u_life5;
uniform vec3 u_life6, u_life7, u_life8, u_life9, u_life10, u_life11;

const int STEPS = 10;
const int TAPS = 20;
const float GOLDEN_ANGLE = 2.39996323;

// How much later some parts start to evaporate, as a share of the exit.
const float RAGGED = 0.15;

// The blur when the smoke is gone, in script units.
const float SPREAD = 9.0;

// Blurring makes thin letters faint, so the smoke gets denser as it spreads.
const float DENSITY = 2.6;

float random(vec2 p) {
  uvec2 q = uvec2(ivec2(p) + 32768);
  uint h = q.x * 0x9E3779B1u ^ q.y * 0x85EBCA77u;
  h = (h ^ (h >> 15)) * 0x2C1B3C6Du;
  h = (h ^ (h >> 12)) * 0x297A2D39u;
  return float((h ^ (h >> 15)) >> 8) / 16777216.0;
}

float valueNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = p - cell;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(random(cell), random(cell + vec2(1.0, 0.0)), f.x),
    mix(random(cell + vec2(0.0, 1.0)), random(cell + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float cloud(vec2 p) {
  return 0.6 * valueNoise(p) + 0.4 * valueNoise(p * 2.3 + 17.0);
}

// A flow without sources or sinks, so that the smoke swirls but never gathers.
vec2 flow(vec2 p) {
  const float E = 0.2;
  float right = cloud(p + vec2(E, 0.0));
  float left = cloud(p - vec2(E, 0.0));
  float below = cloud(p + vec2(0.0, E));
  float above = cloud(p - vec2(0.0, E));
  return vec2(below - above, left - right) / (2.0 * E);
}

// When the evaporation of a place starts, as a share of the exit.
float delayAt(vec2 p, vec4 box, float sweep, float seed) {
  float along = clamp((p.x - box.x) / max(box.z - box.x, 1.0), 0.0, 1.0);
  return sweep * along + RAGGED * cloud(p * 0.12 + seed);
}

vec4 leavingAt(vec2 p, vec4 box) {
  if (any(lessThan(p, box.xy)) || any(greaterThanEqual(p, box.zw))) return vec4(0.0);
  return textureLod(u_leaving, vec2(p.x, u_canvas.y - p.y) / u_canvas, 0.0);
}

vec4 smoke(vec2 p, vec4 box, vec3 state) {
  float progress = state.x;
  float seed = state.y;
  float sweep = state.z;
  vec2 reach = vec2(2.5 * u_swirl + SPREAD);
  if (any(lessThan(p, box.xy - reach - vec2(0.0, 1.5 * u_rise)))) return vec4(0.0);
  if (any(greaterThan(p, box.zw + reach))) return vec4(0.0);

  // The share of the exit that each place takes to evaporate.
  float life = 1.0 - sweep - RAGGED;

  // Follows the smoke back to where it started.
  vec2 from = p;
  float interval = progress / float(STEPS);
  for (int i = 0; i < STEPS; i++) {
    float time = progress - (float(i) + 0.5) * interval;
    float going = smoothstep(0.0, 0.35, (time - delayAt(from, box, sweep, seed)) / life);
    vec2 drift = vec2(seed, seed + 0.5 * time * u_duration);
    vec2 swirl = flow(from * 0.022 + drift) + 0.6 * flow(from * 0.055 + 1.7 * drift);
    float lift = u_rise * (0.7 + 0.8 * cloud(from * 0.03 + 2.0 * seed));
    from -= (u_swirl * swirl - vec2(0.0, lift)) * going * interval / life;
  }

  float gone = clamp((progress - delayAt(from, box, sweep, seed)) / life, 0.0, 1.0);
  if (gone >= 1.0) return vec4(0.0);
  if (gone <= 0.0) return leavingAt(from, box);

  float radius = SPREAD * gone;
  float angle = 6.2832 * random(gl_FragCoord.xy);
  vec4 picture = vec4(0.0);
  for (int i = 0; i < TAPS; i++) {
    float away = radius * sqrt((float(i) + 0.5) / float(TAPS));
    picture += leavingAt(from + away * vec2(cos(angle), sin(angle)), box);
    angle += GOLDEN_ANGLE;
  }
  picture /= float(TAPS);

  float spread = smoothstep(0.0, 0.6, gone);
  float wisps = mix(1.0, smoothstep(0.15, 0.75, cloud(from * 0.06 + 1.3 * seed)), spread);
  float strength = wisps * (1.0 - gone * sqrt(gone)) * mix(1.0, DENSITY, spread);
  vec4 tinted = vec4(mix(picture.rgb, u_color * picture.a, u_tint * spread), picture.a);
  return tinted * min(strength, 1.0 / max(picture.a, 0.001));
}

void main() {
  fragColor = texture(u_input, v_uv);
  if (u_count < 0.5) return;

  vec4 boxes[12] = vec4[12](
    u_box0, u_box1, u_box2, u_box3, u_box4, u_box5,
    u_box6, u_box7, u_box8, u_box9, u_box10, u_box11
  );
  vec3 lives[12] = vec3[12](
    u_life0, u_life1, u_life2, u_life3, u_life4, u_life5,
    u_life6, u_life7, u_life8, u_life9, u_life10, u_life11
  );
  vec2 p = scriptPosition();
  vec4 all = vec4(0.0);
  for (int i = 0; i < int(u_count); i++) {
    vec4 one = smoke(p, boxes[i], lives[i]);
    all = one + all * (1.0 - one.a);
  }
  // The smoke is under the lyrics, so that they stay readable.
  fragColor += all * (1.0 - fragColor.a);
}
