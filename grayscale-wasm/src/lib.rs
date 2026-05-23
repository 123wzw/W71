#[inline]
fn srgb_to_linear(c: u8) -> f32 {
    let c = c as f32 / 255.0;
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

#[inline]
fn linear_to_srgb(c: f32) -> u8 {
    let c = c.max(0.0).min(1.0);
    let srgb = if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    };
    (srgb * 255.0 + 0.5).floor() as u8
}

#[no_mangle]
pub extern "C" fn grayscale(data_ptr: *mut u8, len: usize) {
    if data_ptr.is_null() || len == 0 {
        return;
    }
    let data = unsafe { std::slice::from_raw_parts_mut(data_ptr, len) };
    let mut i = 0;
    while i + 3 < len {
        let r_linear = srgb_to_linear(data[i]);
        let g_linear = srgb_to_linear(data[i + 1]);
        let b_linear = srgb_to_linear(data[i + 2]);
        let gray_linear = 0.299 * r_linear + 0.587 * g_linear + 0.114 * b_linear;
        let gray_srgb = linear_to_srgb(gray_linear);
        data[i] = gray_srgb;
        data[i + 1] = gray_srgb;
        data[i + 2] = gray_srgb;
        i += 4;
    }
}
