//! Installing and updating the addon from the copy embedded in the app.
//!
//! The app carries the files of both addons (`Brocante` and `Brocante_Data`) and installs
//! them in `Interface/AddOns`, so the player only has one thing to install. The app and
//! the addon share one version number, the one in the `.toc` files.
//!
//! `Brocante` is replaced as a whole: the new files are written to a temporary folder next
//! to it, then the folders are swapped by renaming, so the game never sees a half-copied
//! addon. In `Brocante_Data`, only the `.toc` is updated: `Data.lua` belongs to the
//! synchronization and is written only when missing.

use std::cmp::Ordering;
use std::path::{Path, PathBuf};

/// One embedded file, its path relative to `Interface/AddOns` with `/` separators,
/// e.g. `Brocante/Locales/frFR.lua`.
#[derive(Debug, Clone, Copy)]
pub struct EmbeddedFile {
    pub path: &'static str,
    pub bytes: &'static [u8],
}

pub const MAIN: &str = "Brocante";
pub const DATA: &str = "Brocante_Data";
const DATA_FILE: &str = "Data.lua";
const NEW_SUFFIX: &str = ".brocante-new";
const OLD_SUFFIX: &str = ".brocante-old";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The installed addon already has the app's version.
    UpToDate,
    /// The addon was missing and has been installed.
    Installed,
    /// An older version (or one without a version number) has been replaced.
    Updated { from: Option<String> },
    /// A newer version is installed (e.g. by hand): left as it is.
    NewerInstalled { installed: String },
}

#[derive(Debug, thiserror::Error)]
#[error("{path}: {source}")]
pub struct InstallError {
    pub path: String,
    #[source]
    pub source: std::io::Error,
}

fn io_err(path: &Path) -> impl FnOnce(std::io::Error) -> InstallError + '_ {
    move |source| InstallError { path: path.display().to_string(), source }
}

pub fn addons_dir(retail: &Path) -> PathBuf {
    retail.join("Interface").join("AddOns")
}

/// The `## Version:` line of a `.toc` file, if it holds a real version number.
pub fn toc_version(toc: &str) -> Option<String> {
    toc.lines().find_map(|line| {
        let rest = line.trim_start_matches('\u{feff}').strip_prefix("##")?.trim_start();
        let (key, value) = rest.split_once(':')?;
        if !key.trim().eq_ignore_ascii_case("version") {
            return None;
        }
        let value = value.trim();
        value.chars().next().filter(char::is_ascii_digit).map(|_| value.to_string())
    })
}

/// Version of an installed addon, read from `<AddOns>/<name>/<name>.toc`.
pub fn installed_version(addons: &Path, name: &str) -> Option<String> {
    let text = std::fs::read(addons.join(name).join(format!("{name}.toc"))).ok()?;
    toc_version(&String::from_utf8_lossy(&text))
}

/// Compares versions such as `0.1.0`, `0.1.0-beta2` or `1.2` (semantic versioning:
/// a pre-release comes before the release).
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    fn split(v: &str) -> (Vec<u64>, Option<&str>) {
        let v = v.split('+').next().unwrap_or(v);
        let (core, pre) = match v.split_once('-') {
            Some((c, p)) => (c, Some(p)),
            None => (v, None),
        };
        (core.split('.').map(|n| n.parse().unwrap_or(0)).collect(), pre)
    }
    fn cmp_pre(a: &str, b: &str) -> Ordering {
        let (mut x, mut y) = (a.split('.'), b.split('.'));
        loop {
            match (x.next(), y.next()) {
                (None, None) => return Ordering::Equal,
                (None, Some(_)) => return Ordering::Less,
                (Some(_), None) => return Ordering::Greater,
                (Some(p), Some(q)) => {
                    let o = match (p.parse::<u64>(), q.parse::<u64>()) {
                        (Ok(m), Ok(n)) => m.cmp(&n),
                        (Ok(_), Err(_)) => Ordering::Less,
                        (Err(_), Ok(_)) => Ordering::Greater,
                        (Err(_), Err(_)) => cmp_pre_word(p, q),
                    };
                    if o != Ordering::Equal {
                        return o;
                    }
                }
            }
        }
    }
    // "beta2" vs "beta10": compare the letters, then the trailing number.
    fn cmp_pre_word(p: &str, q: &str) -> Ordering {
        let cut = |s: &str| {
            let i = s.find(|c: char| c.is_ascii_digit()).unwrap_or(s.len());
            (s[..i].to_string(), s[i..].parse::<u64>().ok())
        };
        cut(p).cmp(&cut(q))
    }
    let (ca, pa) = split(a);
    let (cb, pb) = split(b);
    let len = ca.len().max(cb.len());
    for i in 0..len {
        let o = ca.get(i).unwrap_or(&0).cmp(cb.get(i).unwrap_or(&0));
        if o != Ordering::Equal {
            return o;
        }
    }
    match (pa, pb) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(p), Some(q)) => cmp_pre(p, q),
    }
}

fn files_of<'a>(files: &'a [EmbeddedFile], addon: &'a str) -> impl Iterator<Item = (&'a str, &'static [u8])> + 'a {
    files.iter().filter_map(move |f| {
        let rest = f.path.strip_prefix(addon)?.strip_prefix('/')?;
        Some((rest, f.bytes))
    })
}

fn rel_path(base: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(base.to_path_buf(), |p, part| p.join(part))
}

fn remove_dir(path: &Path) -> Result<(), InstallError> {
    match std::fs::remove_dir_all(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(io_err(path)(e)),
        _ => Ok(()),
    }
}

/// Removes what an interrupted installation may have left.
fn clean_leftovers(addons: &Path) {
    for name in [MAIN, DATA] {
        let _ = std::fs::remove_dir_all(addons.join(format!("{name}{NEW_SUFFIX}")));
        let _ = std::fs::remove_dir_all(addons.join(format!("{name}{OLD_SUFFIX}")));
    }
}

/// Writes every file of `addon` to a temporary folder, then swaps it with the installed one.
fn replace_folder(addons: &Path, addon: &str, files: &[EmbeddedFile]) -> Result<(), InstallError> {
    let target = addons.join(addon);
    let fresh = addons.join(format!("{addon}{NEW_SUFFIX}"));
    let old = addons.join(format!("{addon}{OLD_SUFFIX}"));
    remove_dir(&fresh)?;
    for (rel, bytes) in files_of(files, addon) {
        let path = rel_path(&fresh, rel);
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(io_err(dir))?;
        }
        std::fs::write(&path, bytes).map_err(io_err(&path))?;
    }
    if target.exists() {
        remove_dir(&old)?;
        std::fs::rename(&target, &old).map_err(io_err(&target))?;
        if let Err(e) = std::fs::rename(&fresh, &target) {
            // Put the previous version back rather than leave no addon at all.
            let _ = std::fs::rename(&old, &target);
            return Err(io_err(&target)(e));
        }
        // Not fatal: a leftover is removed at the next check.
        let _ = std::fs::remove_dir_all(&old);
    } else {
        std::fs::rename(&fresh, &target).map_err(io_err(&target))?;
    }
    Ok(())
}

/// Brocante_Data: every file but Data.lua is updated; Data.lua is only created if missing.
fn update_data_folder(addons: &Path, files: &[EmbeddedFile]) -> Result<(), InstallError> {
    let dir = addons.join(DATA);
    for (rel, bytes) in files_of(files, DATA) {
        let path = rel_path(&dir, rel);
        if rel == DATA_FILE && path.exists() {
            continue;
        }
        if std::fs::read(&path).is_ok_and(|current| current == bytes) {
            continue;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(io_err(parent))?;
        }
        // Write then rename, as for Data.lua.
        let tmp = path.with_extension("brocante-tmp");
        std::fs::write(&tmp, bytes).map_err(io_err(&tmp))?;
        std::fs::rename(&tmp, &path).map_err(io_err(&path))?;
    }
    Ok(())
}

/// Installs or updates both addons in `Interface/AddOns` from `files`, whose version is
/// `version`. Nothing is written when the installed main addon already has this version
/// (or a newer one) and the data addon is in place.
pub fn ensure_installed(retail: &Path, files: &[EmbeddedFile], version: &str) -> Result<Outcome, InstallError> {
    let addons = addons_dir(retail);
    std::fs::create_dir_all(&addons).map_err(io_err(&addons))?;
    clean_leftovers(&addons);

    let installed = installed_version(&addons, MAIN);
    let main_present = addons.join(MAIN).join(format!("{MAIN}.toc")).is_file();
    let outcome = match (&installed, main_present) {
        (_, false) => Outcome::Installed,
        (None, true) => Outcome::Updated { from: None },
        (Some(v), true) => match compare_versions(v, version) {
            Ordering::Less => Outcome::Updated { from: Some(v.clone()) },
            Ordering::Equal => Outcome::UpToDate,
            Ordering::Greater => Outcome::NewerInstalled { installed: v.clone() },
        },
    };
    if matches!(outcome, Outcome::Installed | Outcome::Updated { .. }) {
        replace_folder(&addons, MAIN, files)?;
    }
    // A newer main addon was installed by hand: its data addon is left alone too.
    if !matches!(outcome, Outcome::NewerInstalled { .. }) {
        let data_version = installed_version(&addons, DATA);
        if data_version.as_deref() != Some(version) || !addons.join(DATA).join(DATA_FILE).is_file() {
            update_data_folder(&addons, files)?;
        }
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOC_V1: &[u8] = b"## Interface: 120107\n## Title: Brocante\n## Version: 0.2.0\n\nCore.lua\nLocales\\frFR.lua\n";
    const FILES: &[EmbeddedFile] = &[
        EmbeddedFile { path: "Brocante/Brocante.toc", bytes: TOC_V1 },
        EmbeddedFile { path: "Brocante/Core.lua", bytes: b"-- core 0.2.0" },
        EmbeddedFile { path: "Brocante/Locales/frFR.lua", bytes: b"-- fr" },
        EmbeddedFile { path: "Brocante_Data/Brocante_Data.toc", bytes: b"## Title: Brocante (data)\n## Version: 0.2.0\n\nData.lua\n" },
        EmbeddedFile { path: "Brocante_Data/Data.lua", bytes: b"BrocanteData = { version = 1, orders = {} }" },
    ];

    fn retail() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let retail = tmp.path().join("_retail_");
        std::fs::create_dir_all(retail.join("Interface/AddOns")).unwrap();
        (tmp, retail)
    }

    fn read(path: PathBuf) -> String {
        std::fs::read_to_string(path).unwrap()
    }

    #[test]
    fn reads_toc_versions() {
        assert_eq!(toc_version("## Interface: 1\n## Version: 0.1.0-beta2\n"), Some("0.1.0-beta2".into()));
        assert_eq!(toc_version("\u{feff}## version : 1.2\r\n"), Some("1.2".into()));
        assert_eq!(toc_version("## Version: @project-version@\n"), None);
        assert_eq!(toc_version("## Title: x\n"), None);
    }

    #[test]
    fn compares_versions() {
        use Ordering::*;
        assert_eq!(compare_versions("0.1.0", "0.2.0"), Less);
        assert_eq!(compare_versions("0.10.0", "0.9.9"), Greater);
        assert_eq!(compare_versions("1.0", "1.0.0"), Equal);
        assert_eq!(compare_versions("0.1.0-beta1", "0.1.0"), Less);
        assert_eq!(compare_versions("0.1.0-beta2", "0.1.0-beta10"), Less);
        assert_eq!(compare_versions("0.1.0-beta.2", "0.1.0-beta.10"), Less);
        assert_eq!(compare_versions("0.1.0-alpha", "0.1.0-beta"), Less);
    }

    #[test]
    fn installs_when_missing_then_does_nothing() {
        let (_tmp, retail) = retail();
        assert_eq!(ensure_installed(&retail, FILES, "0.2.0").unwrap(), Outcome::Installed);
        let addons = addons_dir(&retail);
        assert_eq!(read(addons.join("Brocante/Locales/frFR.lua")), "-- fr");
        assert_eq!(installed_version(&addons, MAIN).as_deref(), Some("0.2.0"));
        assert_eq!(installed_version(&addons, DATA).as_deref(), Some("0.2.0"));
        assert!(addons.join("Brocante_Data/Data.lua").is_file());
        assert_eq!(ensure_installed(&retail, FILES, "0.2.0").unwrap(), Outcome::UpToDate);
        let names: Vec<_> = std::fs::read_dir(&addons).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names.len(), 2, "no temporary folder left: {names:?}");
    }

    #[test]
    fn updates_an_older_addon_and_keeps_data_lua() {
        let (_tmp, retail) = retail();
        let addons = addons_dir(&retail);
        std::fs::create_dir_all(addons.join("Brocante/Old")).unwrap();
        std::fs::write(addons.join("Brocante/Brocante.toc"), "## Version: 0.1.0\n").unwrap();
        std::fs::write(addons.join("Brocante/Removed.lua"), "-- gone in 0.2.0").unwrap();
        std::fs::create_dir_all(addons.join("Brocante_Data")).unwrap();
        std::fs::write(addons.join("Brocante_Data/Brocante_Data.toc"), "## Version: 0.1.0\n").unwrap();
        std::fs::write(addons.join("Brocante_Data/Data.lua"), "-- written by the app").unwrap();
        // Left by an installation that was interrupted.
        std::fs::create_dir_all(addons.join("Brocante.brocante-new")).unwrap();

        let outcome = ensure_installed(&retail, FILES, "0.2.0").unwrap();
        assert_eq!(outcome, Outcome::Updated { from: Some("0.1.0".into()) });
        assert!(!addons.join("Brocante/Removed.lua").exists());
        assert!(!addons.join("Brocante/Old").exists());
        assert!(!addons.join("Brocante.brocante-new").exists());
        assert_eq!(read(addons.join("Brocante/Core.lua")), "-- core 0.2.0");
        assert_eq!(installed_version(&addons, DATA).as_deref(), Some("0.2.0"));
        assert_eq!(read(addons.join("Brocante_Data/Data.lua")), "-- written by the app");
    }

    #[test]
    fn replaces_an_addon_without_version_number() {
        let (_tmp, retail) = retail();
        let addons = addons_dir(&retail);
        std::fs::create_dir_all(addons.join("Brocante")).unwrap();
        std::fs::write(addons.join("Brocante/Brocante.toc"), "## Version: @project-version@\n").unwrap();
        assert_eq!(ensure_installed(&retail, FILES, "0.2.0").unwrap(), Outcome::Updated { from: None });
    }

    #[test]
    fn leaves_a_newer_addon_alone() {
        let (_tmp, retail) = retail();
        let addons = addons_dir(&retail);
        std::fs::create_dir_all(addons.join("Brocante")).unwrap();
        std::fs::write(addons.join("Brocante/Brocante.toc"), "## Version: 0.3.0\n").unwrap();
        let outcome = ensure_installed(&retail, FILES, "0.2.0").unwrap();
        assert_eq!(outcome, Outcome::NewerInstalled { installed: "0.3.0".into() });
        assert_eq!(read(addons.join("Brocante/Brocante.toc")), "## Version: 0.3.0\n");
        assert!(!addons.join("Brocante_Data").exists());
    }
}
