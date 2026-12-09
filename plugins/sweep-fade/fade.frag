uniform float u_count;        // the lines shown in u_input
uniform float u_leavingCount; // the lines after them, which are leaving in u_leaving
uniform float u_delay;        // in seconds
uniform float u_duration;     // in seconds

// Each line has the box around its ink,
// then its first syllable, its number of syllables,
// when its fade-out would start and how long that fade-out lasts,
// then the start and length of its cut.
uniform vec4 u_box0, u_box1, u_box2, u_box3, u_box4, u_box5, u_box6, u_box7;
uniform vec4 u_box8, u_box9, u_box10, u_box11, u_box12, u_box13, u_box14, u_box15;
uniform vec4 u_line0, u_line1, u_line2, u_line3, u_line4, u_line5, u_line6, u_line7;
uniform vec4 u_line8, u_line9, u_line10, u_line11, u_line12, u_line13, u_line14, u_line15;
uniform vec2 u_cut0, u_cut1, u_cut2, u_cut3, u_cut4, u_cut5, u_cut6, u_cut7;
uniform vec2 u_cut8, u_cut9, u_cut10, u_cut11, u_cut12, u_cut13, u_cut14, u_cut15;

const int MAX_LINES = 16;

// How far an outline or a shadow reaches from a syllable's ink, in script units.
const float REACH = 12.0;

vec4 boxes[MAX_LINES];
vec4 lines[MAX_LINES];
vec2 cuts[MAX_LINES];

float distanceToBox(vec2 p, vec4 box) {
  return length(max(max(box.xy - p, p - box.zw), 0.0));
}

/**
 * Get the syllable whose ink is nearest to p in the lines from `from` to `to`,
 * and set `line` to its line. It returns -1 when no syllable is within REACH.
 */
int nearestSyllable(vec2 p, int from, int to, out int line) {
  int nearest = -1;
  float best = REACH;
  line = 0;
  for (int l = from; l < to; l++) {
    if (distanceToBox(p, boxes[l]) >= best) continue;
    int first = int(lines[l].x);
    for (int i = first; i < first + int(lines[l].y); i++) {
      if (syllablePlace(i).w < 0.5) continue;
      float d = distanceToBox(p, syllableBox(i));
      if (d < best) {
        best = d;
        nearest = i;
        line = l;
      }
    }
  }
  return nearest;
}

/**
 * Get how much of the ink at p is gone, from 0 to 1.
 */
float goneAt(vec2 p, int syllable, int l, bool leaving) {
  vec4 box = syllableBox(syllable);
  vec4 times = syllableTimes(syllable);
  float exitStart = lines[l].z;
  float fadeOut = lines[l].w;
  // libass sweeps across the syllable's ink at a constant speed.
  float along = clamp((p.x - box.x) / max(box.z - box.x, 0.001), 0.0, 1.0);
  float sweptAt = mix(times.x, times.y, along);
  // The kinds below 1.5 are sung syllables and count-in marks.
  bool swept = times.z < 1.5 && sweptAt < exitStart;
  float gone = swept ? smoothstep(sweptAt + u_delay, sweptAt + u_delay + u_duration, u_time) : 0.0;
  if (!leaving) return gone;
  if (!swept) gone = fadeOut > 0.0 ? clamp((u_time - exitStart) / fadeOut, 0.0, 1.0) : 1.0;
  vec2 cut = cuts[l];
  float cutGone = cut.y > 0.0 ? clamp((u_time - cut.x) / cut.y, 0.0, 1.0) : step(cut.x, u_time);
  return max(gone, cutGone);
}

void main() {
  boxes = vec4[MAX_LINES](
    u_box0, u_box1, u_box2, u_box3, u_box4, u_box5, u_box6, u_box7,
    u_box8, u_box9, u_box10, u_box11, u_box12, u_box13, u_box14, u_box15
  );
  lines = vec4[MAX_LINES](
    u_line0, u_line1, u_line2, u_line3, u_line4, u_line5, u_line6, u_line7,
    u_line8, u_line9, u_line10, u_line11, u_line12, u_line13, u_line14, u_line15
  );
  cuts = vec2[MAX_LINES](
    u_cut0, u_cut1, u_cut2, u_cut3, u_cut4, u_cut5, u_cut6, u_cut7,
    u_cut8, u_cut9, u_cut10, u_cut11, u_cut12, u_cut13, u_cut14, u_cut15
  );
  vec2 p = scriptPosition();
  int shown = int(u_count);
  int line;

  vec4 text = texture(u_input, v_uv);
  int syllable = nearestSyllable(p, 0, shown, line);
  if (syllable >= 0) text *= 1.0 - goneAt(p, syllable, line, false);

  // Ink in u_leaving that is far from every leaving line belongs to a line that is gone.
  vec4 leaving = vec4(0.0);
  syllable = nearestSyllable(p, shown, shown + int(u_leavingCount), line);
  if (syllable >= 0) leaving = texture(u_leaving, v_uv) * (1.0 - goneAt(p, syllable, line, true));

  // The next line often appears at the same height while a line is leaving.
  fragColor = text + leaving * (1.0 - text.a);
}
