//! cargo run --release --example bench
use liquid_glass_core::{bake, Params};
use std::time::Instant;
fn main() {
    let p = Params { bezel: 50.0, ..Params::default() };
    for (w, h, r) in [(60.0, 60.0, 30.0), (560.0, 58.0, 29.0), (300.0, 190.0, 34.0), (1200.0, 800.0, 40.0)] {
        let _ = bake(w, h, r, &p);
        let n = if w > 1000.0 { 10 } else { 50 };
        let t = Instant::now();
        let mut s = 0u64;
        for _ in 0..n { s += bake(w, h, r, &p).spec[3] as u64; }
        println!("{:>5}x{:<4} {:>8.3} ms  ({})", w, h, t.elapsed().as_secs_f64() * 1000.0 / n as f64, s % 7);
    }
}
