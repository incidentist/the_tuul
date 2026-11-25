uniform float u_frame; // the film frame
uniform float u_softness; // in script units
uniform float u_fade;
uniform vec2 u_shake; // in script units
uniform float u_brightness;
uniform float u_vignette;
uniform float u_grain;
uniform float u_dust;

// The x, top, bottom and strength of each scratch. A negative strength is a dark mark.
uniform vec4 u_scratch0, u_scratch1;

// Each vec4 has two points of the hair.
uniform float u_hairStrength;
uniform vec4 u_hairBox;
uniform vec4 u_hair0, u_hair1, u_hair2, u_hair3, u_hair4, u_hair5, u_hair6, u_hair7;

// What black and white become at the maximum fade.
const vec3 FADED_BLACK = vec3(0.14, 0.13, 0.115);
const vec3 FADED_WHITE = vec3(0.95, 0.92, 0.84);

// How much darker the corners are at the maximum vignette.
const float MAX_VIGNETTE = 0.6;

const int BLUR_TAPS = 16;
const float GOLDEN_ANGLE = 2.39996323;

// The size of the grain is two pixels in 1080p. The export's compression erases finer grain.
const float GRAIN_CELLS = 1.875; // in each script unit
const float MAX_GRAIN = 0.08;

const float DUST_CELL = 32.0; // in script units
const float MAX_DUST = 0.3;   // the share of cells with a speck
const float DARK_DUST = 0.3;  // the share of specks that are dark

const float HAIR_RADIUS = 0.3; // in script units

// Each kind of mark has its own layer, so that its random numbers differ from the others'.
float random(ivec2 p, int layer) {
  uvec2 q = uvec2(p + 32768);
  uint z = uint(u_frame) * 64u + uint(layer);
  uint h = q.x * 0x9E3779B1u ^ q.y * 0x85EBCA77u ^ z * 0xC2B2AE3Du;
  h = (h ^ (h >> 15)) * 0x2C1B3C6Du;
  h = (h ^ (h >> 12)) * 0x297A2D39u;
  return float((h ^ (h >> 15)) >> 8) / 16777216.0;
}

// Smooth noise along a line.
float wave(float x, int layer) {
  float cell = floor(x);
  float f = smoothstep(0.0, 1.0, x - cell);
  float a = random(ivec2(int(cell), 0), layer);
  float b = random(ivec2(int(cell) + 1, 0), layer);
  return mix(a, b, f);
}

vec3 blurred(vec2 uv) {
  if (u_softness == 0.0) return texture(u_input, uv).rgb;
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < BLUR_TAPS; i++) {
    float away = sqrt((float(i) + 0.5) / float(BLUR_TAPS));
    float angle = float(i) * GOLDEN_ANGLE;
    float weight = exp(-2.0 * away * away);
    vec2 offset = away * u_softness * vec2(cos(angle), sin(angle));
    sum += weight * texture(u_input, uv + offset / u_canvas).rgb;
    total += weight;
  }
  return sum / total;
}

vec3 mark(vec3 color, float strength) {
  return strength > 0.0 ? color + (1.0 - color) * strength : color * (1.0 + strength);
}

// The share of a pixel that is inside an edge, from the distance to that edge.
float coverage(float inside, float pixel) {
  return clamp(inside / pixel + 0.5, 0.0, 1.0);
}

float dust(vec2 p, float pixel) {
  vec2 cell = floor(p / DUST_CELL);
  ivec2 c = ivec2(cell);
  if (random(c, 0) >= u_dust * MAX_DUST) return 0.0;
  // A speck stays inside its cell.
  vec2 center = (cell + 0.1 + 0.8 * vec2(random(c, 1), random(c, 2))) * DUST_CELL;
  float angle = 6.2832 * random(c, 3);
  vec2 along = vec2(cos(angle), sin(angle));
  vec2 offset = p - center;
  float stretch = 1.0 + 0.8 * random(c, 4);
  float d = length(vec2(dot(offset, along) / stretch, dot(offset, vec2(-along.y, along.x))));
  float size = random(c, 5);
  float radius = 0.25 + 0.55 * size * size;
  float strength = coverage(radius - d, pixel) * (0.15 + 0.3 * random(c, 6));
  return random(c, 7) < DARK_DUST ? -strength : strength;
}

float scratch(vec2 p, vec4 place, int layer, float pixel) {
  if (place.w == 0.0 || abs(p.x - place.x) > 3.0) return 0.0;
  if (p.y < place.y || p.y > place.z) return 0.0;
  float bend = 1.4 * (wave(p.y * 0.3, layer) - 0.5) + 0.6 * (wave(p.y * 1.1, layer + 1) - 0.5);
  float whole = smoothstep(0.25, 0.55, wave(p.y * 0.09, layer + 2));
  float width = 0.1 + 0.25 * wave(p.y * 0.4, layer + 3);
  float light = 0.4 + 0.6 * wave(p.y * 0.7, layer + 4);
  return place.w * whole * light * coverage(width - abs(p.x - place.x - bend), pixel);
}

float hair(vec2 p, float pixel) {
  if (u_hairStrength == 0.0) return 0.0;
  float reach = HAIR_RADIUS + pixel;
  if (any(lessThan(p, u_hairBox.xy - reach))) return 0.0;
  if (any(greaterThan(p, u_hairBox.zw + reach))) return 0.0;
  vec4 pairs[8] = vec4[8](u_hair0, u_hair1, u_hair2, u_hair3, u_hair4, u_hair5, u_hair6, u_hair7);
  float d = 1e6;
  vec2 from = pairs[0].xy;
  for (int i = 1; i < 16; i++) {
    vec2 to = i % 2 == 0 ? pairs[i / 2].xy : pairs[i / 2].zw;
    vec2 line = to - from;
    float share = clamp(dot(p - from, line) / max(dot(line, line), 1e-6), 0.0, 1.0);
    d = min(d, distance(p, from + share * line));
    from = to;
  }
  return u_hairStrength * coverage(HAIR_RADIUS - d, pixel);
}

// Noise with a variance of 1 at every place, between and on the corners of the cells.
float grain(vec2 p) {
  vec2 at = p * GRAIN_CELLS - 0.5;
  vec2 cell = floor(at);
  vec2 f = at - cell;
  ivec2 c = ivec2(cell);
  vec4 weights = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  vec4 values = vec4(
    random(c, 40),
    random(c + ivec2(1, 0), 40),
    random(c + ivec2(0, 1), 40),
    random(c + ivec2(1, 1), 40)
  );
  return 3.4641 * dot(values - 0.5, weights) / length(weights);
}

void main() {
  vec2 p = scriptPosition();
  float pixel = u_canvas.y / u_resolution.y;

  vec3 color = blurred(v_uv + u_shake / u_canvas);
  color = mix(color, mix(FADED_BLACK, FADED_WHITE, color), u_fade);

  color = mark(color, scratch(p, u_scratch0, 10, pixel));
  color = mark(color, scratch(p, u_scratch1, 20, pixel));
  color = mark(color, hair(p, pixel));
  color = mark(color, dust(p, pixel));

  // The grain is weaker in black and white, as on film.
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float strength = u_grain * MAX_GRAIN * (0.4 + 2.4 * luma * (1.0 - luma));
  color += strength * grain(p);

  vec2 q = 2.0 * v_uv - 1.0;
  float corner = 0.5 * dot(q, q);
  color *= u_brightness * (1.0 - MAX_VIGNETTE * u_vignette * corner * corner);
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
