//! The Files page: what's in the export folders, and moving, renaming and deleting there. The page
//! names the folders it's watching (`roots`) with every change, and nothing outside them is touched.
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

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

/// Below one of the watched folders, and not such a folder itself.
fn inside<'a>(roots: &[String], path: &'a str) -> Result<&'a Path, String> {
  let p = Path::new(path);
  let plain = p.is_absolute() && !p.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir));
  let below = |root: &String| !root.is_empty() && p != Path::new(root) && p.starts_with(root);
  if plain && roots.iter().any(below) && !roots.iter().any(|r| p == Path::new(r)) { Ok(p) } else { Err("That isn’t in your export folders.".into()) }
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
pub fn move_path(roots: Vec<String>, from: String, to: String) -> Result<(), String> {
  let (a, b) = (inside(&roots, &from)?, inside(&roots, &to)?);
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
  match fs::rename(a, b) {
    Err(e) if e.kind() == std::io::ErrorKind::CrossesDevices => to_other_disk(a, b),
    done => done.map_err(said),
  }
}

/// A move between two folders on different disks: copied under a hidden name first, and only when all of
/// it is there does it get its name and does the first one go.
fn to_other_disk(from: &Path, to: &Path) -> Result<(), String> {
  let name = to.file_name().and_then(|n| n.to_str()).unwrap_or("file");
  let part = to.with_file_name(format!(".pocket-{}-{name}", std::process::id()));
  let moved = copy_all(from, &part).and_then(|()| {
    if to.symlink_metadata().is_ok() {
      return Err(std::io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(&part, to)
  });
  if let Err(e) = moved {
    let _ = remove_all(&part);
    return Err(said(e));
  }
  // It's in both places when this doesn't work: said, and nothing is lost.
  remove_all(from).map_err(|e| format!("It was copied, but the first one couldn’t be removed. {}", said(e)))
}

fn remove_all(path: &Path) -> std::io::Result<()> {
  if path.symlink_metadata()?.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) }
}

fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
  let meta = from.symlink_metadata()?;
  if meta.is_dir() {
    fs::create_dir(to)?;
    for entry in fs::read_dir(from)? {
      let entry = entry?;
      copy_all(&entry.path(), &to.join(entry.file_name()))?;
    }
    return Ok(());
  }
  if !meta.is_file() {
    return Err(std::io::Error::other("There’s a link in it, which only your computer can move to another disk."));
  }
  if fs::copy(from, to)? != meta.len() {
    return Err(std::io::Error::other("Not all of it was copied."));
  }
  // The date says which export a file is.
  fs::File::options().write(true).open(to)?.set_modified(meta.modified()?)
}

/// A song Pocket put here keeps the date it was exported on, so any computer recognizes the file.
#[tauri::command(async)]
pub fn set_file_date(roots: Vec<String>, path: String, ms: u64) -> Result<(), String> {
  let file = fs::File::options().write(true).open(inside(&roots, &path)?).map_err(said)?;
  file.set_modified(UNIX_EPOCH + Duration::from_millis(ms)).map_err(said)
}

#[tauri::command(async)]
pub fn make_folder(roots: Vec<String>, path: String) -> Result<(), String> {
  fs::create_dir(inside(&roots, &path)?).map_err(said)
}

/// To the Trash (the Recycle Bin), so it can be put back from there.
#[tauri::command(async)]
pub fn move_to_trash(roots: Vec<String>, paths: Vec<String>) -> Result<(), String> {
  for p in &paths {
    inside(&roots, p)?;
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
pub fn reveal(roots: Vec<String>, path: String) -> Result<(), String> {
  if !roots.contains(&path) {
    inside(&roots, &path)?;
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
  let started = std::process::Command::new("xdg-open").arg(Path::new(&path).parent().unwrap_or(Path::new("/"))).spawn();
  started.map(|mut child| {
    std::thread::spawn(move || child.wait());
  }).map_err(said)
}

/// A link the owner wrote down, in their browser. Only web pages: never a file or another app.
#[tauri::command(async)]
pub fn open_link(link: String) -> Result<(), String> {
  if !is_web_page(&link) {
    return Err("That isn’t a link to a web page.".into());
  }
  #[cfg(target_os = "macos")]
  let started = std::process::Command::new("/usr/bin/open").arg(&link).spawn();
  #[cfg(windows)]
  let started = std::process::Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", &link]).spawn();
  #[cfg(not(any(windows, target_os = "macos")))]
  let started = std::process::Command::new("xdg-open").arg(&link).spawn();
  started.map(|mut child| {
    std::thread::spawn(move || child.wait());
  }).map_err(said)
}

fn is_web_page(link: &str) -> bool {
  let rest = link.strip_prefix("https://").or_else(|| link.strip_prefix("http://"));
  rest.is_some_and(|r| r.starts_with(|c: char| c.is_ascii_alphanumeric())) && !link.contains(|c: char| c.is_whitespace() || c.is_control() || c == '"')
}

/// Whether two files are the same inside: exports of the same length are often the same size too.
#[tauri::command(async)]
pub fn same_files(roots: Vec<String>, a: String, b: String) -> Result<bool, String> {
  let open = |p: &str| -> Result<fs::File, String> { fs::File::open(inside(&roots, p)?).map_err(said) };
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
  fn links() {
    assert!(is_web_page("https://www.youtube.com/watch?v=BnzwjL4X5b8&t=3"));
    for no in ["file:///etc/passwd", "/Applications/Calculator.app", "-a Calculator", "https://", "https://a b", "javascript:1", "https://x\"y"] {
      assert!(!is_web_page(no), "{no}");
    }
  }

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
    let rs = vec![r.clone()];
    let p = |name: &str| root.join(name).to_str().unwrap().to_string();

    let scan = scan_folder(r.clone()).unwrap();
    let mut files: Vec<_> = scan.files.iter().map(|f| f.path[r.len() + 1..].replace('\\', "/")).collect();
    files.sort();
    assert_eq!(files, ["For Jared/Old/b.wav", "For Jared/a.wav", "Song.logicx", "a.wav"]);
    assert_eq!(scan.folders.len(), 2);
    assert!(scan_folder(p("nowhere")).is_err());

    // Never over something, never out of the folder, never into itself.
    assert!(move_path(rs.clone(), p("a.wav"), p("For Jared/a.wav")).is_err());
    assert_eq!(fs::read_to_string(root.join("For Jared/a.wav")).unwrap(), "two");
    assert!(move_path(rs.clone(), p("a.wav"), p("../a.wav")).is_err());
    assert!(move_path(rs.clone(), p("a.wav"), "/tmp/a.wav".into()).is_err());
    assert!(move_path(rs.clone(), r.clone(), p("x")).is_err());
    assert!(move_path(rs.clone(), p("For Jared"), p("For Jared/Old/x")).is_err());
    assert!(move_to_trash(rs.clone(), vec![r.clone()]).is_err());

    assert!(same_files(rs.clone(), p("a.wav"), p("For Jared/Old/b.wav")).unwrap());
    assert!(!same_files(rs.clone(), p("a.wav"), p("For Jared/a.wav")).unwrap());

    make_folder(rs.clone(), p("New")).unwrap();
    assert!(make_folder(rs.clone(), p("New")).is_err());
    move_path(rs.clone(), p("a.wav"), p("New/a.wav")).unwrap();
    move_path(rs.clone(), p("New/a.wav"), p("New/A.wav")).unwrap();
    move_path(rs.clone(), p("New"), p("For Jared/New")).unwrap();
    assert_eq!(fs::read_to_string(root.join("For Jared/New/A.wav")).unwrap(), "one");

    // Between two watched folders, but not over or out of either.
    let other = std::env::temp_dir().join(format!("pocket-files-b-{}", std::process::id()));
    let _ = fs::remove_dir_all(&other);
    fs::create_dir_all(&other).unwrap();
    let both = vec![r.clone(), other.to_str().unwrap().to_string()];
    let o = |name: &str| other.join(name).to_str().unwrap().to_string();
    assert!(move_path(rs.clone(), p("For Jared/a.wav"), o("a.wav")).is_err());
    move_path(both.clone(), p("For Jared/a.wav"), o("a.wav")).unwrap();
    assert!(move_path(both.clone(), other.to_str().unwrap().into(), p("other")).is_err());

    // As it goes to another disk.
    set_file_date(both.clone(), p("For Jared/Old/b.wav"), 1_700_000_000_123).unwrap();
    to_other_disk(&root.join("For Jared"), &other.join("Jared")).unwrap();
    assert!(!root.join("For Jared").exists());
    assert_eq!(fs::read_to_string(other.join("Jared/New/A.wav")).unwrap(), "one");
    assert_eq!(ms(&fs::metadata(other.join("Jared/Old/b.wav")).unwrap()), 1_700_000_000_123);
    assert!(to_other_disk(&other.join("a.wav"), &other.join("Jared")).is_err());
    assert!(other.join("a.wav").exists());
    assert_eq!(scan_folder(o("")).unwrap().files.len(), 3);
    assert_eq!(fs::read_dir(&other).unwrap().count(), 2);
    fs::remove_dir_all(&other).unwrap();
    fs::remove_dir_all(&root).unwrap();
  }
}
