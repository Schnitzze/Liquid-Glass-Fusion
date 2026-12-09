use liquid_glass_core::{bake, Params};

fn px(b: &liquid_glass_core::Bake, x: usize, y: usize) -> usize { (y * b.w as usize + x) * 4 }

#[test]
fn centre_is_clear_and_rim_bends_inward() {
    let b = bake(300.0, 190.0, 34.0, &Params::default());
    let c = px(&b, 150, 95);
    assert_eq!((b.disp[c], b.disp[c + 1]), (128, 128), "flat centre must not displace");
    assert_eq!(b.spec[c + 3], 0, "no specular in the centre");
    let left = px(&b, 1, 95);
    assert!(b.disp[left] != 128, "left rim must displace");
    let right = px(&b, 298, 95);
    // opposite rims displace in opposite directions around 128
    assert!((b.disp[left] as i32 - 128).signum() == -(b.disp[right] as i32 - 128).signum());
}

#[test]
fn light_side_rim_is_brighter() {
    // lightAngle -135° = light from top-left: top-left rim must out-shine bottom-right
    let b = bake(200.0, 120.0, 30.0, &Params::default());
    let tl = b.spec[px(&b, 40, 1) + 3];
    let br = b.spec[px(&b, 160, 118) + 3];
    assert!(tl > br, "tl={tl} br={br}");
}

#[test]
fn symmetric_shapes_give_symmetric_displacement() {
    let b = bake(120.0, 120.0, 60.0, &Params::default());
    let l = b.disp[px(&b, 2, 60)] as i32 - 128;
    let r = b.disp[px(&b, 117, 60)] as i32 - 128;
    assert!((l + r).abs() <= 1, "l={l} r={r}");
}

#[test]
fn no_nan_and_sizes_clamped() {
    let b = bake(0.2, 0.2, 5.0, &Params { ior: 0.5, bezel: 0.0, ..Params::default() });
    assert_eq!((b.w, b.h), (2, 2));
    assert!(b.scale.is_finite());
}
