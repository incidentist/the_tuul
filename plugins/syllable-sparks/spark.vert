in vec3 a_place; // start position, start time
in vec2 a_seed;
out vec2 v_corner;
flat out float v_age;

void main() {
  float life = 0.45 + 0.55 * a_seed.x;
  float age = u_time - a_place.z;
  v_age = age / life;
  v_corner = quadCorner();
  if (age < 0.0 || age > life) {
    // Outside the clip volume, so that nothing is drawn.
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float angle = 6.2832 * a_seed.y;
  vec2 speed = vec2(cos(angle), sin(angle) - 0.8) * (14.0 + 26.0 * a_seed.x);
  vec2 p = a_place.xy + speed * age + vec2(0.0, 45.0) * age * age;
  float radius = 2.2 * (1.0 - v_age);
  gl_Position = scriptToClip(p + v_corner * radius);
}
