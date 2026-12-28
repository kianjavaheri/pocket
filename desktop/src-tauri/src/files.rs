//! The Files page: what's in the export folder, and moving, renaming and deleting there. The page
//! names the folder it's showing (`root`) with every change, and nothing outside it is touched.
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Beyond this the folder is something else (a whole drive?): the page says it isn't all there.
const MOST: usize = 20_000;
/// Folders that the computer shows as one file.
const PACKAGES: [&str; 12] = ["app", "logicx", "band", "bundle", "component", "vst", "vst3", "aaxplugin", "photoslibrary", "ptxp", "pkg", "sparsebundle"];

#[derive(serde::Serialize)]
pub struct Entry {
  path: String,
  size: u64,
  /// ms, the same as the page's own look at a file gives.
  mtime: u64,
}

#[derive(serde::Serialize, Default)]
pub struct Scan {
  files: Vec<Entry>,
  folders: Vec<Entry>,
  /// Not everything: too much, or a folder Pocket may not read.
  capped: bool,
}

fn ms(meta: &fs::Metadata) -> u64 {
  meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

fn hidden(name: &str, _meta: &fs::Metadata) -> bool {
  #[cfg(windows)]
  {
    use std::os::windows::fs::MetadataExt;
    if _meta.file_attributes() & 0x2 != 0 {
      return true;
    }
  }
  name.starts_with('.') || name == "Icon\r" || name.eq_ignore_ascii_case("desktop.ini") || name.eq_ignore_ascii_case("thumbs.db")
}

/// Everything in the folder and the folders inside it, except what the computer hides. Links aren't followed.
#[tauri::command(async)]
pub fn scan_folder(root: String) -> Result<Scan, String> {
  let mut out = Scan::default();
  let mut next = vec![PathBuf::from(&root)];
  while let Some(dir) = next.pop() {
    let list = match fs::read_dir(&dir) {
      Ok(list) => list,
      // A folder that went away meanwhile, or that Pocket may not look into; the whole one missing is an error.
      Err(e) if next.is_empty() && dir == Path::new(&root) => return Err(e.to_string()),
      Err(e) => {
        out.capped |= e.kind() != std::io::ErrorKind::NotFound;
        continue;
      }
    };
    for entry in list.flatten() {
      let Ok(meta) = entry.metadata() else { continue };
      let path = entry.path();
      let (Some(text), Some(name)) = (path.to_str(), path.file_name().and_then(|n| n.to_str())) else { continue };
      if meta.file_type().is_symlink() || hidden(name, &meta) {
        continue;
      }
      if out.files.len() + out.folders.len() >= MOST {
        out.capped = true;
        return Ok(out);
      }
      let package = path.extension().and_then(|e| e.to_str()).is_some_and(|e| PACKAGES.contains(&e.to_lowercase().as_str()));
      let entry = Entry { path: text.to_string(), size: if meta.is_file() { meta.len() } else { 0 }, mtime: ms(&meta) };
      if meta.is_dir() && !package {
        out.folders.push(entry);
        next.push(path);
      } else {
        out.files.push(entry);
      }
    }
  }
  Ok(out)
}

/// Below the folder on the page, and not the folder itself.
fn inside<'a>(root: &str, path: &'a str) -> Result<&'a Path, String> {
  let p = Path::new(path);
  let plain = p.is_absolute() && !p.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir));
  if plain && !root.is_empty() && p != Path::new(root) && p.starts_with(root) { Ok(p) } else { Err("That isn’t in your export folder.".into()) }
}

fn said(e: std::io::Error) -> String {
  match e.kind() {
    std::io::ErrorKind::NotFound => "It isn’t there any more.".into(),
    std::io::ErrorKind::AlreadyExists => "There’s already something with that name there.".into(),
    std::io::ErrorKind::PermissionDenied => "Your computer didn’t allow that. Is the file open in another app?".into(),
    _ => e.to_string(),
  }
}

/// Move or rename. Never replaces anything.
#[tauri::command(async)]
pub fn move_path(root: String, from: String, to: String) -> Result<(), String> {
  let (a, b) = (inside(&root, &from)?, inside(&root, &to)?);
  if a == b {
    return Ok(());
  }
  if b.starts_with(a) {
    return Err("A folder can’t go inside itself.".into());
  }
  // "beat.wav" to "Beat.wav" finds itself there, on a disk that doesn't tell the two apart.
  let same = a.parent() == b.parent() && from.to_lowercase() == to.to_lowercase();
  if b.symlink_metadata().is_ok() && !same {
    return Err("There’s already something with that name there.".into());
  }
  fs::rename(a, b).map_err(said)
}

#[tauri::command(async)]
pub fn make_folder(root: String, path: String) -> Result<(), String> {
  fs::create_dir(inside(&root, &path)?).map_err(said)
}

/// To the Trash (the Recycle Bin), so it can be put back from there.
#[tauri::command(async)]
pub fn move_to_trash(root: String, paths: Vec<String>) -> Result<(), String> {
  for p in &paths {
    inside(&root, p)?;
  }
  #[allow(unused_mut)]
  let mut bin = trash::TrashContext::new();
  // The other way asks Finder to do it, which first needs permission to control Finder.
  #[cfg(target_os = "macos")]
  {
    use trash::macos::{DeleteMethod, TrashContextExtMacos};
    bin.set_delete_method(DeleteMethod::NsFileManager);
  }
  bin.delete_all(&paths).map_err(|e| match e {
    trash::Error::CouldNotAccess { .. } => "It isn’t there any more.".into(),
    e => e.to_string(),
  })
}

/// Shows it in Finder or Explorer.
#[tauri::command(async)]
pub fn reveal(root: String, path: String) -> Result<(), String> {
  if path != root {
    inside(&root, &path)?;
  }
  if !Path::new(&path).exists() {
    return Err("It isn’t there any more.".into());
  }
  #[cfg(target_os = "macos")]
  let started = std::process::Command::new("/usr/bin/open").arg("-R").arg(&path).spawn();
  #[cfg(windows)]
  let started = {
    use std::os::windows::process::CommandExt;
    // Explorer wants the quotes just here, not around the whole argument.
    std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{path}\"")).spawn()
  };
  #[cfg(not(any(windows, target_os = "macos")))]
  let started = std::process::Command::new("xdg-open").arg(Path::new(&path).parent().unwrap_or(Path::new(&root))).spawn();
  started.map(|mut child| {
    std::thread::spawn(move || child.wait());
  }).map_err(said)
}

/// Whether two files are the same inside: exports of the same length are often the same size too.
#[tauri::command(async)]
pub fn same_files(root: String, a: String, b: String) -> Result<bool, String> {
  let open = |p: &str| -> Result<fs::File, String> { fs::File::open(inside(&root, p)?).map_err(said) };
  let (mut a, mut b) = (open(&a)?, open(&b)?);
  if a.metadata().map_err(said)?.len() != b.metadata().map_err(said)?.len() {
    return Ok(false);
  }
  let (mut x, mut y) = (vec![0u8; 1 << 18], vec![0u8; 1 << 18]);
  loop {
    let n = a.read(&mut x).map_err(said)?;
    if n == 0 {
      return Ok(true);
    }
    if b.read_exact(&mut y[..n]).is_err() || x[..n] != y[..n] {
      return Ok(false);
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn files() {
    let root = std::env::temp_dir().join(format!("pocket-files-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("For Jared/Old")).unwrap();
    fs::create_dir_all(root.join("Song.logicx")).unwrap();
    for (name, body) in [("a.wav", "one"), ("For Jared/a.wav", "two"), ("For Jared/Old/b.wav", "one"), (".DS_Store", "x"), ("Song.logicx/in.wav", "x")] {
      fs::write(root.join(name), body).unwrap();
    }
    let r = root.to_str().unwrap().to_string();
    let p = |name: &str| root.join(name).to_str().unwrap().to_string();

    let scan = scan_folder(r.clone()).unwrap();
    let mut files: Vec<_> = scan.files.iter().map(|f| f.path[r.len() + 1..].replace('\\', "/")).collect();
    files.sort();
    assert_eq!(files, ["For Jared/Old/b.wav", "For Jared/a.wav", "Song.logicx", "a.wav"]);
    assert_eq!(scan.folders.len(), 2);
    assert!(scan_folder(p("nowhere")).is_err());

    // Never over something, never out of the folder, never into itself.
    assert!(move_path(r.clone(), p("a.wav"), p("For Jared/a.wav")).is_err());
    assert_eq!(fs::read_to_string(root.join("For Jared/a.wav")).unwrap(), "two");
    assert!(move_path(r.clone(), p("a.wav"), p("../a.wav")).is_err());
    assert!(move_path(r.clone(), p("a.wav"), "/tmp/a.wav".into()).is_err());
    assert!(move_path(r.clone(), r.clone(), p("x")).is_err());
    assert!(move_path(r.clone(), p("For Jared"), p("For Jared/Old/x")).is_err());
    assert!(move_to_trash(r.clone(), vec![r.clone()]).is_err());

    assert!(same_files(r.clone(), p("a.wav"), p("For Jared/Old/b.wav")).unwrap());
    assert!(!same_files(r.clone(), p("a.wav"), p("For Jared/a.wav")).unwrap());

    make_folder(r.clone(), p("New")).unwrap();
    assert!(make_folder(r.clone(), p("New")).is_err());
    move_path(r.clone(), p("a.wav"), p("New/a.wav")).unwrap();
    move_path(r.clone(), p("New/a.wav"), p("New/A.wav")).unwrap();
    move_path(r.clone(), p("New"), p("For Jared/New")).unwrap();
    assert_eq!(fs::read_to_string(root.join("For Jared/New/A.wav")).unwrap(), "one");
    fs::remove_dir_all(&root).unwrap();
  }
}
