// Обгортка LibRaw для WebAssembly (однопотокова): відкриття з пам'яті, проявлення в лінійний XYZ 16 біт.
#include "libraw/libraw.h"
#include <emscripten.h>
#include <stdint.h>
#include <string.h>

static LibRaw *lr = nullptr;
static libraw_processed_image_t *img = nullptr;
static char info[1024];

extern "C" {
EMSCRIPTEN_KEEPALIVE void lr_close() {
  if (img) { LibRaw::dcraw_clear_mem(img); img = nullptr; }
  if (lr) { delete lr; lr = nullptr; }
}
EMSCRIPTEN_KEEPALIVE int lr_open(uint8_t *buf, int len) {
  lr_close();
  lr = new LibRaw();
  int r = lr->open_buffer(buf, (size_t)len);
  if (r != LIBRAW_SUCCESS) return r;
  return lr->unpack();
}
/** half: 1 — половинний розмір (швидко, для проксі). Вихід: XYZ (D65), лінійний, 16 біт, баланс білого камери. */
EMSCRIPTEN_KEEPALIVE int lr_process(int half) {
  if (!lr) return -1;
  libraw_output_params_t &p = lr->imgdata.params;
  p.half_size = half; p.use_camera_wb = 1; p.use_camera_matrix = 1; p.output_color = 5; p.output_bps = 16;
  p.gamm[0] = 1.0; p.gamm[1] = 1.0; p.no_auto_bright = 1; p.highlight = 0; p.user_qual = 3; p.user_flip = -1;
  int r = lr->dcraw_process();
  if (r != LIBRAW_SUCCESS) return r;
  int err = 0;
  img = lr->dcraw_make_mem_image(&err);
  return img ? 0 : (err ? err : -2);
}
EMSCRIPTEN_KEEPALIVE int lr_width() { return img ? img->width : 0; }
EMSCRIPTEN_KEEPALIVE int lr_height() { return img ? img->height : 0; }
EMSCRIPTEN_KEEPALIVE int lr_colors() { return img ? img->colors : 0; }
EMSCRIPTEN_KEEPALIVE int lr_bits() { return img ? img->bits : 0; }
EMSCRIPTEN_KEEPALIVE uint8_t *lr_data() { return img ? img->data : nullptr; }
/** Відомості про знімок (JSON). */
EMSCRIPTEN_KEEPALIVE const char *lr_info() {
  if (!lr) return "{}";
  libraw_data_t &d = lr->imgdata;
  float be = d.color.dng_levels.baseline_exposure;
  snprintf(info, sizeof(info),
    "{\"make\":\"%s\",\"model\":\"%s\",\"iso\":%g,\"shutter\":%g,\"aperture\":%g,\"focal\":%g,\"timestamp\":%lld,\"flip\":%d,\"rawW\":%d,\"rawH\":%d,\"baseline\":%g,\"maximum\":%u,\"black\":%u,\"cam_mul\":[%g,%g,%g],\"pre_mul\":[%g,%g,%g],\"filters\":%u}",
    d.idata.make, d.idata.model, d.other.iso_speed, d.other.shutter, d.other.aperture, d.other.focal_len,
    (long long)d.other.timestamp, d.sizes.flip, d.sizes.width, d.sizes.height, be > -10 && be < 10 ? be : 0.0, d.color.maximum, d.color.black, d.color.cam_mul[0], d.color.cam_mul[1], d.color.cam_mul[2], d.color.pre_mul[0], d.color.pre_mul[1], d.color.pre_mul[2], d.idata.filters);
  return info;
}
EMSCRIPTEN_KEEPALIVE const char *lr_strerror(int e) { return libraw_strerror(e); }
}
