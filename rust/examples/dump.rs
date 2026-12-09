//! Dumps baked maps as raw RGBA files: dump <w> <h> <r> <out-prefix> [20 params...]
use liquid_glass_core::{bake, Params};
use std::fs;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (w, h, r): (f64, f64, f64) = (a[1].parse().unwrap(), a[2].parse().unwrap(), a[3].parse().unwrap());
    let vals: Vec<f32> = a[5..].iter().map(|s| s.parse().unwrap()).collect();
    let p = Params::from_slice(&vals);
    let b = bake(w, h, r, &p);
    fs::write(format!("{}.disp", a[4]), &b.disp).unwrap();
    fs::write(format!("{}.spec", a[4]), &b.spec).unwrap();
    fs::write(format!("{}.shade", a[4]), &b.shade).unwrap();
    println!("{} {} {}", b.w, b.h, b.scale);
}
