//! Locating the game files.
//!
//! Layout of a retail installation:
//!   <World of Warcraft>/_retail_/WTF/Account/<ACCOUNT>/SavedVariables/Brocante.lua
//!   <World of Warcraft>/_retail_/Interface/AddOns/Brocante_Data/Data.lua

use std::path::{Path, PathBuf};

pub const RETAIL: &str = "_retail_";

/// The `_retail_` folder from what the player picked: the `World of Warcraft` folder,
/// `_retail_` itself, or a folder inside it.
pub fn retail_dir(picked: &Path) -> Option<PathBuf> {
    for dir in picked.ancestors() {
        if dir.file_name().is_some_and(|n| n.eq_ignore_ascii_case(RETAIL)) && is_retail(dir) {
            return Some(dir.to_path_buf());
        }
        let child = dir.join(RETAIL);
        if is_retail(&child) {
            return Some(child);
        }
    }
    None
}

fn is_retail(dir: &Path) -> bool {
    dir.join("Interface").is_dir() || dir.join("WTF").is_dir()
}

/// A WoW account folder holding Brocante's saved variables.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountFiles {
    /// Folder name under WTF/Account, e.g. "DANETCHERRY". Sent to the server as `source`.
    pub name: String,
    pub saved_variables: PathBuf,
}

/// Every account folder with a Brocante.lua file.
pub fn accounts(retail: &Path) -> Vec<AccountFiles> {
    let mut found = Vec::new();
    let Ok(entries) = std::fs::read_dir(retail.join("WTF").join("Account")) else { return found };
    for entry in entries.flatten() {
        let path = entry.path().join("SavedVariables").join("Brocante.lua");
        if path.is_file() {
            found.push(AccountFiles { name: entry.file_name().to_string_lossy().into_owned(), saved_variables: path });
        }
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

pub fn data_addon_dir(retail: &Path) -> PathBuf {
    retail.join("Interface").join("AddOns").join("Brocante_Data")
}

pub fn addon_installed(retail: &Path) -> bool {
    retail.join("Interface").join("AddOns").join("Brocante").join("Brocante.toc").is_file()
}

/// Usual install locations, to try when the registry does not tell.
pub fn candidate_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![
        PathBuf::from(r"C:\Program Files (x86)\World of Warcraft"),
        PathBuf::from(r"C:\Program Files\World of Warcraft"),
        PathBuf::from("/Applications/World of Warcraft"),
    ];
    for drive in b'C'..=b'Z' {
        let d = drive as char;
        dirs.push(PathBuf::from(format!(r"{d}:\World of Warcraft")));
        dirs.push(PathBuf::from(format!(r"{d}:\Games\World of Warcraft")));
        dirs.push(PathBuf::from(format!(r"{d}:\Jeux\World of Warcraft")));
        dirs.push(PathBuf::from(format!(r"{d}:\Battle.net\World of Warcraft")));
    }
    dirs
}

/// First candidate that contains a retail installation.
pub fn detect(candidates: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    candidates.into_iter().find_map(|c| if c.is_dir() { retail_dir(&c) } else { None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_retail_and_accounts() {
        let tmp = tempfile::tempdir().unwrap();
        let wow = tmp.path().join("World of Warcraft");
        let sv = wow.join("_retail_/WTF/Account/DANETCHERRY/SavedVariables");
        std::fs::create_dir_all(&sv).unwrap();
        std::fs::create_dir_all(wow.join("_retail_/WTF/Account/OTHER/SavedVariables")).unwrap();
        std::fs::create_dir_all(wow.join("_retail_/Interface/AddOns/Brocante")).unwrap();
        std::fs::write(sv.join("Brocante.lua"), "BrocanteDB = {}").unwrap();

        let retail = wow.join("_retail_");
        assert_eq!(retail_dir(&wow), Some(retail.clone()));
        assert_eq!(retail_dir(&retail), Some(retail.clone()));
        assert_eq!(retail_dir(&retail.join("Interface/AddOns")), Some(retail.clone()));
        assert_eq!(retail_dir(tmp.path()), None);
        assert_eq!(detect([tmp.path().join("nope"), wow.clone()]), Some(retail.clone()));

        let found = accounts(&retail);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "DANETCHERRY");
    }
}
