uniform vec3 u_color;
in vec2 v_corner;
flat in float v_age;

void main() {
  float light = pow(max(0.0, 1.0 - length(v_corner)), 1.5) * (1.0 - v_age);
  // Light adds to what is behind it, so its alpha is 0.
  fragColor = vec4(u_color * light + vec3(light * light * 0.5), 0.0);
}
