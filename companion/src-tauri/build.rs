//! Embeds the addon files in the app (see brocante_core::addon) and checks that the `.toc`
//! files carry the app's version: the app and the addon are released together.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};

fn collect(dir: &Path, prefix: &str, out: &mut Vec<(String, PathBuf)>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .flatten()
        .collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let rel = format!("{prefix}/{name}");
        if path.is_dir() {
            collect(&path, &rel, out);
        } else {
            out.push((rel, path));
        }
    }
}

fn toc_version(toc: &Path) -> Option<String> {
    let text = std::fs::read_to_string(toc).ok()?;
    text.lines().find_map(|l| l.strip_prefix("## Version:").map(|v| v.trim().to_string()))
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let repo = manifest.join("..").join("..");
    let version = std::env::var("CARGO_PKG_VERSION").unwrap();
    let addons = [("Brocante", repo.join("addon").join("Brocante")), ("Brocante_Data", repo.join("addon-data").join("Brocante_Data"))];

    let mut files = Vec::new();
    for (name, dir) in &addons {
        println!("cargo:rerun-if-changed={}", dir.display());
        let toc = dir.join(format!("{name}.toc"));
        let found = toc_version(&toc);
        if found.as_deref() != Some(version.as_str()) {
            panic!(
                "{} has version {:?}, the app has {version}: set the same version in companion/Cargo.toml and in both .toc files",
                toc.display(),
                found
            );
        }
        collect(dir, name, &mut files);
    }

    let mut code = String::from("pub static ADDON_FILES: &[brocante_core::addon::EmbeddedFile] = &[\n");
    for (rel, path) in &files {
        let abs = path.canonicalize().unwrap();
        println!("cargo:rerun-if-changed={}", abs.display());
        writeln!(code, "    brocante_core::addon::EmbeddedFile {{ path: {rel:?}, bytes: include_bytes!({:?}) }},", abs.display().to_string()).unwrap();
    }
    code.push_str("];\n");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("addon_files.rs");
    std::fs::write(out, code).unwrap();

    tauri_build::build()
}
